import { CURATED_SPOTS, loadSpotsByRegion } from '../../data/curated';
import {
  calculateBudgetAndSplits,
  generateCompleteTripPlan,
  mergePreservingRoundtripLegs,
  recalculateDaySchedule,
  reorderDayStops,
  replaceStopWithNearbyBackup,
  reviewTripPlan,
  toggleRainBackup,
} from '../../engine';
import {
  countTravelers,
  TripPlanResultSchema,
  type CuratedSpot,
  type IdentityCounts,
  type RegionCode,
  type TripInput,
  type TripPlanResult,
} from '../../schema/trip';
import type { TripMutationHandlers } from '../types/mutations';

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

function generatePlanSync(
  input: TripInput,
  options?: { modeUsed?: 'ai_assisted' | 'rule_only' }
): TripPlanResult {
  const advanceDays = computeAdvanceDays(input.startDate);
  const result = generateCompleteTripPlan(
    input,
    poolFor(input.destination),
    undefined,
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
    await ensureRegionSpots(input.destination);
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
    const candidates = poolFor(plan.input.destination).filter((s) => !inPlan.has(s.id));
    const updated = replaceStopWithNearbyBackup(
      plan,
      dayIndex,
      stopId,
      candidates
    );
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
    const targetDay = plan.days.find((d) => d.dayIndex === dayIndex);
    if (!targetDay) return plan;
    const remainingStops = targetDay.stops.filter((s) => s.stopId !== stopId);
    if (remainingStops.length === targetDay.stops.length) return plan;

    const startTime = targetDay.stops[0]?.startTime ?? '09:00';
    const days = plan.days.map((d, dayIdx) => {
      if (d.dayIndex !== dayIndex) return d;
      const scheduled = recalculateDaySchedule(
        remainingStops,
        plan.input.preferredTransport,
        startTime,
        d.seaRisk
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

    const budget = calculateBudgetAndSplits(
      plan.input,
      undefined,
      computeAdvanceDays(plan.input.startDate)
    );
    const reviewWarnings = reviewTripPlan({ ...plan, days, budget });

    return TripPlanResultSchema.parse({
      ...plan,
      days,
      budget,
      reviewWarnings,
    });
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
    const days = plan.days.map((d, dayIdx) => {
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
        d.seaRisk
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

    const budget = calculateBudgetAndSplits(
      plan.input,
      undefined,
      computeAdvanceDays(plan.input.startDate)
    );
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
} satisfies TripMutationHandlers;
