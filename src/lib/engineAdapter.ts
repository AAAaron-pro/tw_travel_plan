import { CURATED_SPOTS, loadSpotsByRegion } from '../../data/curated';
import holidayData from '../../data/holidays.json';
import {
  addBreakfast,
  carryStopsOver,
  distanceKm,
  generateCompleteTripPlan,
  insertDayStop,
  islandKey,
  mealWaitsFor,
  mergePreservingRoundtripLegs,
  openHoursText,
  MORNING_MOVE_NOTE,
  pickBreakfast,
  setStay,
  STAY_BACK_NOTE,
  STAY_OUT_NOTE,
  recalculateDaySchedule,
  shiftHhMm,
  addLocalFares,
  tripActivityCosts,
  localFaresTwd,
  withLocalFares,
  removeDayStop,
  reorderDayStops,
  replaceStopWithNearbyBackup,
  reviewTripPlan,
  spotPopularityScore,
  toggleRainBackup,
  type BreakfastPick,
  type HolidayMap,
  type StayPlace,
} from '../../engine';
import { proposeBudgetTradeoffs } from '../../engine/budgetBalancer';
import {
  buildClarificationQuestions,
  type SpotTagCandidate,
  type UnresolvedSpotCostInput,
} from '../../engine/clarifier';
import {
  countTravelers,
  regionOfDay,
  tripSegments,
  TripPlanResultSchema,
  type BudgetTradeoffOption,
  type BudgetTradeoffProposal,
  type ClarificationOption,
  type ClarificationQuestion,
  type CuratedSpot,
  type DayPlan,
  type IdentityCounts,
  type RegionCode,
  type SpotTag,
  type TripInput,
  type TripPlanResult,
} from '../../schema/trip';
import { SPOT_TAG_LABELS } from '../constants/labels';
import type { AddStopCandidate, TripDraftInput, TripMutationHandlers } from '../types/mutations';
import { exhibitionsOn } from './exhibitions';
import { resizeSegments, toRoutePatch } from './tripRoute';

// shortcut: 國定假日只有到 2027 年，每年政府公布新日曆後要補 data/holidays.json
const HOLIDAYS: HolidayMap = holidayData.holidayDateMap;

/**
 * 計算出發日期距離今天的天數，供高鐵早鳥窗判斷使用
 */
export function computeAdvanceDays(startDate: string, now = new Date()): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return 0;
  const [y, m, d] = startDate.split('-').map(Number);
  const targetUtc = Date.UTC(y, m - 1, d);
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.round((targetUtc - todayUtc) / 86_400_000));
}

/**
 * 使用瀏覽器本地時區組成今日 YYYY-MM-DD（避免 toISOString 產生 UTC 時差偏移）
 */
export function getLocalTodayDateString(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

const LOCAL_WEEKDAY_LABELS = ['日', '一', '二', '三', '四', '五', '六'] as const;

/**
 * 檢查字串是否為有效的本地 YYYY-MM-DD 日期（不使用 toISOString 避免跨日誤差）
 */
function isValidLocalDateString(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(year, month - 1, day);
  return (
    dt.getFullYear() === year &&
    dt.getMonth() === month - 1 &&
    dt.getDate() === day
  );
}

/**
 * 依瀏覽器本地時區計算出發至回程日期摘要（不使用 toISOString 避免跨日誤差）
 */
export function formatTripDateRangeSummary(
  startDate: string,
  days: number
): string | null {
  if (!isValidLocalDateString(startDate)) return null;
  const [year, month, day] = startDate.split('-').map(Number);
  const start = new Date(year, month - 1, day);
  const fmt = (dt: Date) => {
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const dd = String(dt.getDate()).padStart(2, '0');
    const wd = LOCAL_WEEKDAY_LABELS[dt.getDay()];
    return `${mm}/${dd} (週${wd})`;
  };

  const safeDays = Math.max(1, Math.trunc(days));
  if (safeDays === 1) {
    return `${fmt(start)} 當日來回`;
  }

  const end = new Date(year, month - 1, day + (safeDays - 1));
  return `${fmt(start)} ～ ${fmt(end)} 回程 · ${safeDays} 天 ${safeDays - 1} 夜`;
}

/**
 * 判斷出發日期是否早於本地今天
 */
export function isPastLocalDate(
  dateStr: string,
  today = getLocalTodayDateString()
): boolean {
  if (!isValidLocalDateString(dateStr)) return false;
  return dateStr < today;
}

/**
 * 產生從今天往後推算的預設出發日（YYYY-MM-DD），避免打開表單就跳過期提醒
 */
export function getDefaultFutureStartDate(daysAhead = 7, now = new Date()): string {
  const target = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + Math.max(0, Math.trunc(daysAhead))
  );
  const year = target.getFullYear();
  const month = String(target.getMonth() + 1).padStart(2, '0');
  const day = String(target.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * 純表單人數欄位防呆：確保必要陪伴者不超過身障旅客，離島居民不超過總人數
 */
export function sanitizeGroupCounts(next: IdentityCounts): IdentityCounts {
  const disabled = Math.max(0, Math.trunc(next.disabled));
  const disabledCompanion = Math.min(
    disabled,
    Math.max(0, Math.trunc(next.disabledCompanion))
  );
  const cleaned: IdentityCounts = {
    adult: Math.max(0, Math.trunc(next.adult)),
    collegeStudent: Math.max(0, Math.trunc(next.collegeStudent)),
    senior65Plus: Math.max(0, Math.trunc(next.senior65Plus)),
    child3To12: Math.max(0, Math.trunc(next.child3To12)),
    infantUnder3: Math.max(0, Math.trunc(next.infantUnder3)),
    disabled,
    disabledCompanion,
    offshoreResidentCount: 0,
  };
  const maxTotal = countTravelers(cleaned);
  cleaned.offshoreResidentCount = Math.min(
    maxTotal,
    Math.max(0, Math.trunc(next.offshoreResidentCount))
  );
  return cleaned;
}

// 目的地的分區景點載入後放這裡（含內建 CURATED_SPOTS）；沒載到就沿用內建景點
const spotPools = new Map<RegionCode, CuratedSpot[]>();
const poolFor = (region: RegionCode): CuratedSpot[] => spotPools.get(region) ?? CURATED_SPOTS;

/** 這趟會去的縣市的景點全部合在一起 */
const poolForTrip = (input: TripInput): CuratedSpot[] => {
  const pools = tripSegments(input).map((s) => poolFor(s.region));
  if (pools.length === 1) return pools[0];
  return [...new Map(pools.flat().map((s) => [s.id, s])).values()];
};

export async function ensureTripSpots(input: TripInput): Promise<void> {
  await Promise.all(tripSegments(input).map((s) => ensureRegionSpots(s.region)));
}

/** 拿掉一個縣市後，那裡的必去地點也一起拿掉 */
export function withoutRegionMustVisit(
  mustVisit: TripInput['mustVisit'],
  removed: RegionCode
): TripInput['mustVisit'] {
  const ids = new Set(poolFor(removed).filter((s) => s.region === removed).map((s) => s.id));
  const kept = mustVisit?.filter((ref) =>
    ref.kind === 'external' ? ref.spot.region !== removed : !ids.has(ref.spotId)
  );
  return kept?.length ? kept : undefined;
}

export async function ensureRegionSpots(region: RegionCode): Promise<CuratedSpot[]> {
  if (!spotPools.has(region)) {
    try {
      // 同編號以分區資料為準：它多了 popularity 等欄位，用內建那筆會讓手工精選掉到估計分數
      const regional = await loadSpotsByRegion(region);
      const known = new Set(regional.map((s) => s.id));
      spotPools.set(region, [...regional, ...CURATED_SPOTS.filter((s) => !known.has(s.id))]);
    } catch {
      // 離線或分檔載入失敗：不快取失敗結果，這次先用內建景點，不擋行程產生
    }
  }
  return poolFor(region);
}

const normalizeKeyword = (text: string) =>
  text.replace(/\s+/g, '').replaceAll('臺', '台').toLowerCase();

// 這次使用中按過「換順路點」換掉的景點，避免在兩個點之間來回換
const swappedOutIds = new Set<string>();

// 查過的展覽，加進行程時用編號找回來
const knownExhibitions = new Map<string, CuratedSpot>();

/** 先找名稱、鄉鎮或玩法含關鍵字的；都沒有才接受中間隔著字的，例如「士林夜市」對到「士林觀光夜市」 */
function filterByKeyword(spots: CuratedSpot[], query: string): CuratedSpot[] {
  const exact = spots.filter((s) =>
    [s.name, s.area ?? '', s.style ?? '', ...(s.tags ?? []).map((t) => SPOT_TAG_LABELS[t])].some((text) => normalizeKeyword(text).includes(query))
  );
  if (exact.length > 0 || query.length < 3) return exact;
  return spots.filter((s) => {
    let matched = 0;
    for (const char of normalizeKeyword(s.name)) if (char === query[matched]) matched++;
    return matched === query.length;
  });
}

/** 填條件時找「一定要去的地方」：沒打關鍵字就列最熱門的 */
export async function searchRegionSpots(
  region: RegionCode,
  keyword: string
): Promise<CuratedSpot[]> {
  const query = normalizeKeyword(keyword);
  const spots = (await ensureRegionSpots(region)).filter(
    (s) => s.region === region && s.category !== 'lodging'
  );
  return (query ? filterByKeyword(spots, query) : spots.filter((s) => s.category !== 'food' && !s.isActivity))
    .sort((a, b) => spotPopularityScore(b) - spotPopularityScore(a))
    .slice(0, query ? 20 : 8);
}

/** 當天排太晚、趕不上回程或太晚到家時的提醒；沒問題回傳 null */
export function describeLateDay(day: DayPlan): string | null {
  const lastStop = day.stops.at(-1);
  if (!lastStop) return null;
  const [firstStop, firstLeg] = [day.stops[0], day.legs[0]];
  // 趕車要加上車站到景點的時間
  const shuttleOf = (leg?: DayPlan['legs'][number]) =>
    Number(leg?.discountNotes.join().match(/接駁約 (\d+) 分鐘/)?.[1] ?? 0);
  if (
    firstLeg?.train &&
    firstLeg.to === firstStop.spot.name &&
    shiftHhMm(firstLeg.arrivalTime, shuttleOf(firstLeg), '00:00') > firstStop.startTime
  ) {
    return `最早的車 ${firstLeg.arrivalTime} 才到${firstLeg.train.toStation}站，趕不上第一站，建議換一個離車站近的點。`;
  }
  const isMorningMove = [MORNING_MOVE_NOTE, STAY_OUT_NOTE].some((n) => firstLeg?.discountNotes[0]?.startsWith(n));
  if (isMorningMove && !firstStop.stopId.includes('-breakfast-') && (firstLeg.departureTime ?? '') < '07:00') {
    return `第一站離前一晚的地方很遠，${firstLeg.departureTime} 就要出發，建議換一個近一點的第一站。`;
  }
  const lastLeg = day.legs.at(-1);
  if (lastLeg?.from === lastStop.spot.name && !lastLeg.discountNotes.includes(STAY_BACK_NOTE)) {
    if (lastLeg.departureTime && lastLeg.departureTime < shiftHhMm(lastStop.endTime, lastLeg.train ? shuttleOf(lastLeg) : 0, lastStop.endTime)) {
      return `最後一站玩到 ${lastStop.endTime}，會趕不上 ${lastLeg.departureTime} 的回程，建議刪掉一站。`;
    }
    if (lastLeg.arrivalTime && lastLeg.arrivalTime > '23:00') {
      return '這樣回到家會超過 23:00，建議刪掉一站。';
    }
  }
  return lastStop.endTime > '21:30'
    ? `當天會排到 ${lastStop.endTime}，有點晚，建議刪掉一站。`
    : null;
}

/** 只改日期、人數、預算、住宿時，原本排好的景點可以沿用 */
export function canKeepStops(next: TripDraftInput, previous: TripInput): boolean {
  const key = (i: TripDraftInput) =>
    JSON.stringify([
      i.origin,
      i.destination,
      i.route ?? [],
      i.days,
      i.preferredTransport,
      i.pace,
      Boolean(i.avoidRainOutdoor),
      i.preferredTags ?? [],
      i.mustVisit ?? [],
      i.foodBalance,
      i.mealTimes,
    ]);
  return key(next) === key(previous);
}

/** 沿用舊行程的景點與順序，日期、票價與分帳用新試算的 */
export function keepPlanStops(fresh: TripPlanResult, previous: TripPlanResult): TripPlanResult {
  return TripPlanResultSchema.parse(
    carryStopsOver(fresh, previous, poolForTrip(fresh.input))
  );
}

function generatePlanSync(
  input: TripInput,
  options?: { modeUsed?: 'ai_assisted' | 'rule_only' }
): TripPlanResult {
  const advanceDays = computeAdvanceDays(input.startDate);
  const result = generateCompleteTripPlan(
    input,
    poolForTrip(input),
    HOLIDAYS,
    undefined,
    advanceDays
  );
  const modeUsed = options?.modeUsed ?? result.modeUsed;
  return TripPlanResultSchema.parse({
    ...result,
    modeUsed,
  });
}

/**
 * 所有票價、身分優惠、AA 分帳、排程時間與審查警示皆委派給 engine/ 確定性計算
 */
export const engineMutations = {
  async generatePlan(
    input: TripInput,
    options?: { modeUsed?: 'ai_assisted' | 'rule_only' }
  ): Promise<TripPlanResult> {
    await ensureTripSpots(input);
    return generatePlanSync(input, options);
  },

  replaceStop(plan: TripPlanResult, dayIndex: number, stopId: string): TripPlanResult {
    const targetDay = plan.days.find((d) => d.dayIndex === dayIndex);
    const currentStop = targetDay?.stops.find((s) => s.stopId === stopId);
    if (!currentStop) return plan;

    // 排除整趟行程已排的景點與雨備，避免換回原點或換成畫面上已有的點
    const inPlan = new Set(
      plan.days.flatMap((d) => d.stops.flatMap((s) => [s.spot.id, s.backupSpot?.id]))
    );
    const candidates = poolForTrip(plan.input).filter((s) => !inPlan.has(s.id));
    const swap = () =>
      replaceStopWithNearbyBackup(
        plan,
        dayIndex,
        stopId,
        candidates.filter((s) => !swappedOutIds.has(s.id))
      );
    let updated = swap();
    if (updated === plan && swappedOutIds.size > 0) {
      // 附近都換過一輪了，從頭再輪
      swappedOutIds.clear();
      updated = swap();
    }
    if (updated === plan) return plan;
    swappedOutIds.add(currentStop.spot.id);
    return TripPlanResultSchema.parse(updated);
  },

  moveStop(
    plan: TripPlanResult,
    dayIndex: number,
    stopId: string,
    direction: 'up' | 'down'
  ): TripPlanResult {
    const targetDay = plan.days.find((d) => d.dayIndex === dayIndex);
    if (!targetDay) return plan;
    const fromIndex = targetDay.stops.findIndex((s) => s.stopId === stopId);
    if (fromIndex < 0) return plan;
    const toIndex = direction === 'up' ? fromIndex - 1 : fromIndex + 1;
    if (toIndex < 0 || toIndex >= targetDay.stops.length) return plan;

    const updated = reorderDayStops(plan, dayIndex, fromIndex, toIndex);
    return TripPlanResultSchema.parse(updated);
  },

  removeStop(plan: TripPlanResult, dayIndex: number, stopId: string): TripPlanResult {
    const updated = removeDayStop(plan, dayIndex, stopId);
    return updated === plan ? plan : TripPlanResultSchema.parse(updated);
  },

  /** 沒打關鍵字時推薦當天附近的熱門景點；有打就連當天的展覽一起找 */
  async findSpotsToAdd(
    plan: TripPlanResult,
    dayIndex: number,
    keyword: string
  ): Promise<AddStopCandidate[]> {
    const day = plan.days.find((d) => d.dayIndex === dayIndex);
    if (!day) return [];
    const destination = regionOfDay(plan.input, dayIndex);
    const pool = await ensureRegionSpots(destination);
    const inPlan = new Set(
      plan.days.flatMap((d) => d.stops.flatMap((s) => [s.spot.id, s.backupSpot?.id]))
    );
    const query = normalizeKeyword(keyword);
    const exhibitions = query ? await exhibitionsOn(day.date, destination, pool) : [];
    for (const spot of exhibitions) knownExhibitions.set(spot.id, spot);
    // 每遠 1 公里扣 2 分熱門度，和「換順路點」的算法一致
    const score = (c: AddStopCandidate) =>
      spotPopularityScore(c.spot) - 2 * (c.nearestKm ?? 0);

    const addable = [...pool, ...exhibitions].filter(
      (s) =>
        s.region === destination &&
        s.category !== 'lodging' &&
        !inPlan.has(s.id) &&
        // 同一天不跨島，中間的船班排不出來
        (day.stops.length === 0 || day.stops.some((d) => islandKey(d.spot) === islandKey(s))) &&
        (query !== '' || (!s.isActivity && !s.closedDays.includes(day.weekday)))
    );
    return (query ? filterByKeyword(addable, query) : addable)
      .map((spot) => ({
        spot,
        ...(day.stops.length > 0
          ? { nearestKm: Math.min(...day.stops.map((d) => distanceKm(d.spot, spot))) }
          : {}),
        isClosed: spot.closedDays.includes(day.weekday),
        hours: openHoursText(spot, day.weekday),
      }))
      .sort((a, b) => score(b) - score(a))
      .slice(0, query ? 20 : 10);
  },

  addStop(plan: TripPlanResult, dayIndex: number, spotId: string): TripPlanResult {
    const pool = poolForTrip(plan.input);
    const spot = pool.find((s) => s.id === spotId) ?? knownExhibitions.get(spotId);
    if (!spot) return plan;
    const updated = insertDayStop(plan, dayIndex, spot, pool);
    return updated === plan ? plan : TripPlanResultSchema.parse(updated);
  },

  setStay(plan: TripPlanResult, nights: number[], place: StayPlace | null): TripPlanResult {
    return TripPlanResultSchema.parse(setStay(plan, nights, place));
  },

  async findBreakfast(plan: TripPlanResult, dayIndex: number): Promise<BreakfastPick[]> {
    return pickBreakfast(plan, dayIndex, await ensureRegionSpots(regionOfDay(plan.input, dayIndex)));
  },

  addBreakfast(plan: TripPlanResult, dayIndex: number, spot: CuratedSpot): TripPlanResult {
    const updated = addBreakfast(plan, dayIndex, spot);
    return updated === plan ? plan : TripPlanResultSchema.parse(updated);
  },

  toggleStopRainBackup(
    plan: TripPlanResult,
    dayIndex: number,
    stopId: string
  ): TripPlanResult {
    const targetDay = plan.days.find((d) => d.dayIndex === dayIndex);
    const targetStop = targetDay?.stops.find((s) => s.stopId === stopId);
    if (!targetDay || !targetStop?.backupSpot) return plan;

    const startTime = targetDay.stops[0]?.startTime ?? '09:00';
    const edited = plan.days.map((d, dayIdx) => {
      if (d.dayIndex !== dayIndex) return d;
      const swappedStops = d.stops.map((s) => {
        if (s.stopId !== stopId || !s.backupSpot) return s;
        return {
          ...s,
          spot: s.backupSpot,
          backupSpot: s.spot,
          isUsingBackup: !s.isUsingBackup,
        };
      });
      const scheduled = recalculateDaySchedule(
        swappedStops,
        plan.input.preferredTransport,
        startTime,
        d.seaRisk,
        mealWaitsFor(plan.input, d.skipMealWaits),
        d.weekday
      );
      return {
        ...d,
        stops: scheduled.stops,
        legs: mergePreservingRoundtripLegs(
          d,
          dayIdx,
          plan.days.length,
          scheduled.stops,
          scheduled.legs
        ),
        googleMapsRouteUrl: scheduled.googleMapsRouteUrl,
      };
    });
    const days = withLocalFares(edited, plan.input);

    // 沿用排行程當時的票價，只補當地車資差額；重算會把早鳥價換成今天的價格
    const budget = addLocalFares(plan.budget, plan.input, days, plan.days);
    const reviewWarnings = reviewTripPlan({ ...plan, days, budget });

    return TripPlanResultSchema.parse({
      ...plan,
      days,
      budget,
      reviewWarnings,
    });
  },

  toggleDayRainBackup(
    plan: TripPlanResult,
    dayIndex: number,
    enableBackup: boolean
  ): TripPlanResult {
    const updated = toggleRainBackup(plan, dayIndex, enableBackup);
    return TripPlanResultSchema.parse(updated);
  },

  applyWeekdayShift(
    plan: TripPlanResult,
    suggestedStartDate: string
  ): TripPlanResult {
    return generatePlanSync(
      {
        ...plan.input,
        startDate: suggestedStartDate,
      },
      { modeUsed: plan.modeUsed }
    );
  },

  getClarificationQuestions(
    partialInput: Partial<TripInput>,
    options?: {
      unresolvedSpots?: UnresolvedSpotCostInput[];
      fallbackSpots?: CuratedSpot[];
      round?: number;
      baseDateStr?: string;
    }
  ): ClarificationQuestion[] {
    const topTagCandidates = partialInput.destination
      ? getRegionSpotTagCandidates(partialInput.destination, options?.fallbackSpots)
      : [];
    return buildClarificationQuestions(
      partialInput,
      options?.unresolvedSpots ?? [],
      topTagCandidates,
      options?.round ?? 1,
      options?.baseDateStr ?? getLocalTodayDateString()
    );
  },

  proposeBudgetTradeoffs(
    input: TripInput,
    mustVisitSpots?: CuratedSpot[],
    days: TripPlanResult['days'] = []
  ): BudgetTradeoffProposal {
    const scheduledIds = new Set(days.flatMap((d) => d.stops.map((s) => s.spot.id)));
    return proposeBudgetTradeoffs(
      input,
      mustVisitSpots ??
        resolveMustVisitSpotsForInput({
          ...input,
          mustVisit: input.mustVisit?.filter(
            (ref) => ref.kind === 'external' && (days.length === 0 || scheduledIds.has(ref.spot.id))
          ),
        }),
      HOLIDAYS,
      computeAdvanceDays(input.startDate),
      localFaresTwd(days),
      days.length > 0 ? tripActivityCosts(days, input.group) : undefined
    );
  },

  async applyBudgetTradeoff(
    plan: TripPlanResult,
    option: BudgetTradeoffOption
  ): Promise<TripPlanResult> {
    const baseInput = structuredClone(plan.input);
    const patchedInput: TripInput = {
      ...baseInput,
      ...(option.patch.lodgingTier !== undefined
        ? { lodgingTier: option.patch.lodgingTier }
        : {}),
      ...(option.patch.preferredTransport !== undefined
        ? { preferredTransport: option.patch.preferredTransport }
        : {}),
      ...(option.patch.startDate !== undefined
        ? { startDate: option.patch.startDate }
        : {}),
    };

    await ensureTripSpots(patchedInput);
    const spots = poolForTrip(patchedInput);
    const advanceDays = computeAdvanceDays(patchedInput.startDate);
    const result = generateCompleteTripPlan(
      patchedInput,
      spots,
      HOLIDAYS,
      undefined,
      advanceDays,
      option.patch.preferFreeSideSpots
    );

    return TripPlanResultSchema.parse({ ...result, modeUsed: plan.modeUsed });
  },
} satisfies TripMutationHandlers;

/**
 * 統計目的地景點池最常見的分類標籤，供規則版反問選項卡產生偏好題目
 */
export function getRegionSpotTagCandidates(
  region: RegionCode,
  fallbackSpots: CuratedSpot[] = []
): SpotTagCandidate[] {
  const counts = new Map<SpotTag, number>();
  const addTags = (spots: CuratedSpot[]) => {
    for (const spot of spots) {
      if (spot.region !== region || !spot.tags) continue;
      for (const tag of spot.tags) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
  };
  addTags(poolFor(region));
  if (counts.size < 2 && fallbackSpots.length > 0) {
    addTags(fallbackSpots);
  }
  return Array.from(counts.entries())
    .map(([tag, count]) => ({
      tag,
      label: SPOT_TAG_LABELS[tag] ?? tag,
      count,
    }))
    .sort((a, b) => b.count - a.count);
}

/**
 * 解析規劃條件中的必去景點清單，提供預算取捨引擎鎖定計算
 */
export function resolveMustVisitSpotsForInput(input: TripInput): CuratedSpot[] {
  if (!input.mustVisit || input.mustVisit.length === 0) return [];
  const poolById = new Map<string, CuratedSpot>();
  const regions = new Set(tripSegments(input).map((s) => s.region));
  for (const spot of poolForTrip(input)) {
    if (regions.has(spot.region) && !poolById.has(spot.id)) {
      poolById.set(spot.id, spot);
    }
  }
  const resolved: CuratedSpot[] = [];
  for (const ref of input.mustVisit) {
    if (ref.kind === 'external') {
      resolved.push(ref.spot);
    } else {
      const found = poolById.get(ref.spotId);
      if (found) resolved.push(found);
    }
  }
  return resolved;
}

/**
 * 將使用者於反問選項卡點選的答案寫回規劃條件（純函式，不直接改動原物件）
 */
export function applyClarificationAnswersToInput(
  input: TripInput,
  selectedOptions: ClarificationOption[]
): TripInput {
  const next = structuredClone(input);
  const collectedTags = new Set<SpotTag>(next.preferredTags ?? []);
  let hasTagOption = false;

  for (const opt of selectedOptions) {
    switch (opt.fieldKey) {
      case 'origin':
        next.origin = opt.value;
        break;
      case 'destination':
        next.destination = opt.value;
        next.route = undefined;
        break;
      case 'startDate':
        next.startDate = opt.value;
        break;
      case 'days':
        Object.assign(next, toRoutePatch(resizeSegments(tripSegments(next), opt.value)));
        break;
      case 'group':
        next.group = sanitizeGroupCounts(opt.value);
        break;
      case 'budgetPerPersonTwd':
        next.budgetPerPersonTwd = opt.value;
        break;
      case 'lodgingTier':
        next.lodgingTier = opt.value;
        break;
      case 'preferredTransport':
        next.preferredTransport = opt.value;
        break;
      case 'pace':
        next.pace = opt.value;
        break;
      case 'preferredTags':
        hasTagOption = true;
        for (const tag of opt.value) {
          collectedTags.add(tag);
        }
        break;
      case 'spotCost': {
        if (next.mustVisit) {
          next.mustVisit = next.mustVisit.map((ref) => {
            if (ref.kind === 'external' && ref.spot.id === opt.value.spotId) {
              return {
                kind: 'external' as const,
                spot: {
                  ...ref.spot,
                  estimatedCostTwd: opt.value.estimatedCostTwd,
                  priceSource: 'user_input' as const,
                },
              };
            }
            return ref;
          });
        }
        break;
      }
      default:
        break;
    }
  }

  if (hasTagOption && collectedTags.size > 0) {
    next.preferredTags = Array.from(collectedTags);
  }

  return next;
}
