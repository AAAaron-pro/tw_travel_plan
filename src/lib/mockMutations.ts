import {
  mockPenghuTripPlan,
  mockTainanTripPlan,
} from '../../schema/mockTripData';
import {
  countTravelers,
  IdentityKeySchema,
  TripPlanResultSchema,
  type BudgetBreakdown,
  type CuratedSpot,
  type DayPlan,
  type DayStop,
  type IdentityCounts,
  type IdentityCostShare,
  type IdentityKey,
  type TransportLeg,
  type TripInput,
  type TripPlanResult,
} from '../../schema/trip';
import { isOffshoreDestination, ORIGIN_LABELS, REGION_LABELS } from '../constants/labels';
import type { TripMutationHandlers } from '../types/mutations';
import { REGIONAL_SPOT_POOL } from './curatedCatalog';

function addDaysIso(baseDate: string, offsetDays: number): {
  date: string;
  weekday: number;
  isHolidayOrWeekend: boolean;
} {
  const [y, m, d] = baseDate.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + offsetDays));
  const year = utc.getUTCFullYear();
  const month = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const day = String(utc.getUTCDate()).padStart(2, '0');
  const weekday = utc.getUTCDay();
  return {
    date: `${year}-${month}-${day}`,
    weekday,
    isHolidayOrWeekend: weekday === 0 || weekday === 6,
  };
}

export function buildSpotMapsUrl(spot: CuratedSpot): string {
  return `https://www.google.com/maps/search/?api=1&query=${spot.lat},${spot.lng}`;
}

export function buildDayRouteUrl(stops: DayStop[], fallbackSpot?: CuratedSpot): string {
  if (stops.length === 0) {
    const lat = fallbackSpot?.lat ?? 23.6978;
    const lng = fallbackSpot?.lng ?? 120.9605;
    return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
  }
  if (stops.length === 1) {
    const only = stops[0].spot;
    return `https://www.google.com/maps/dir/?api=1&origin=${only.lat},${only.lng}&destination=${only.lat},${only.lng}`;
  }
  const first = stops[0].spot;
  const last = stops[stops.length - 1].spot;
  const middle = stops.slice(1, -1);
  const waypointsParam =
    middle.length > 0
      ? `&waypoints=${middle.map((s) => `${s.spot.lat},${s.spot.lng}`).join('|')}`
      : '';
  return `https://www.google.com/maps/dir/?api=1&origin=${first.lat},${first.lng}&destination=${last.lat},${last.lng}${waypointsParam}`;
}

const IDENTITY_WEIGHTS: Record<
  IdentityKey,
  { transport: number; lodging: number; activity: number; discounts: string[] }
> = {
  adult: {
    transport: 1.0,
    lodging: 1.0,
    activity: 1.0,
    discounts: ['雙鐵早鳥／台灣好行套票均攤'],
  },
  collegeStudent: {
    transport: 0.75,
    lodging: 1.0,
    activity: 0.85,
    discounts: ['高鐵大學生優惠車次', '公立展館學生票'],
  },
  senior65Plus: {
    transport: 0.5,
    lodging: 1.0,
    activity: 0.6,
    discounts: ['國內海陸空敬老票 5 折', '公立館舍長輩優待'],
  },
  child3To12: {
    transport: 0.65,
    lodging: 0.75,
    activity: 0.7,
    discounts: ['國內機票兒童 75 折／船票鐵路半價'],
  },
  infantUnder3: {
    transport: 0.0,
    lodging: 0.0,
    activity: 0.0,
    discounts: ['未滿 3 歲不佔位免票'],
  },
  disabled: {
    transport: 0.5,
    lodging: 1.0,
    activity: 0.5,
    discounts: ['身心障礙證明大眾運輸愛心票 5 折', '景區無障礙免票或半價'],
  },
  disabledCompanion: {
    transport: 0.5,
    lodging: 1.0,
    activity: 0.5,
    discounts: ['必要陪伴者同行愛心陪伴票 5 折'],
  },
};

export function computeDeterministicBudget(
  input: TripInput,
  transportTwd: number,
  lodgingTwd: number,
  activityAndFoodTwd: number,
  extraSavingHint?: BudgetBreakdown['weekdayShiftSavingHint']
): BudgetBreakdown {
  const safeTransport = Math.max(0, Math.round(transportTwd));
  const safeLodging = Math.max(0, Math.round(lodgingTwd));
  const safeActivity = Math.max(0, Math.round(activityAndFoodTwd));
  const discountedTotalTwd = safeTransport + safeLodging + safeActivity;

  const activeKeys = IdentityKeySchema.options.filter((key) => input.group[key] > 0);
  const weightedTransportUnits = activeKeys.reduce(
    (sum, k) => sum + input.group[k] * IDENTITY_WEIGHTS[k].transport,
    0
  );
  const weightedLodgingUnits = activeKeys.reduce(
    (sum, k) => sum + input.group[k] * IDENTITY_WEIGHTS[k].lodging,
    0
  );
  const weightedActivityUnits = activeKeys.reduce(
    (sum, k) => sum + input.group[k] * IDENTITY_WEIGHTS[k].activity,
    0
  );

  // 原價估算（未套用敬老/學生/愛心/離島居民前）
  const totalHeadcount = Math.max(1, countTravelers(input.group));
  const adultTransportBase =
    weightedTransportUnits > 0
      ? Math.round((safeTransport / weightedTransportUnits) * totalHeadcount)
      : safeTransport;
  const residentBonus = input.group.offshoreResidentCount > 0 && isOffshoreDestination(input.destination)
    ? input.group.offshoreResidentCount * 420
    : 0;
  const rawOriginal = Math.max(
    discountedTotalTwd,
    adultTransportBase + safeLodging + Math.round(safeActivity * 1.08) + residentBonus
  );
  const savedTotalTwd = Math.max(0, rawOriginal - discountedTotalTwd);
  const originalTotalTwd = discountedTotalTwd + savedTotalTwd;

  const perIdentitySplit: IdentityCostShare[] = activeKeys.map((key) => {
    const count = input.group[key];
    const meta = IDENTITY_WEIGHTS[key];
    const transportPerPersonTwd =
      weightedTransportUnits > 0
        ? Math.floor((safeTransport * meta.transport) / weightedTransportUnits)
        : 0;
    const lodgingPerPersonTwd =
      weightedLodgingUnits > 0
        ? Math.floor((safeLodging * meta.lodging) / weightedLodgingUnits)
        : 0;
    const activityPerPersonTwd =
      weightedActivityUnits > 0
        ? Math.floor((safeActivity * meta.activity) / weightedActivityUnits)
        : 0;
    const totalPerPersonTwd =
      transportPerPersonTwd + lodgingPerPersonTwd + activityPerPersonTwd;

    const discounts = [...meta.discounts];
    if (input.group.offshoreResidentCount > 0 && isOffshoreDestination(input.destination) && key === 'adult') {
      discounts.push(`含 ${input.group.offshoreResidentCount} 位離島設籍居民票價優惠`);
    }
    if (input.passes.tpassRegion && input.passes.tpassRegion !== 'none') {
      discounts.push('TPASS 通勤月票區間轉乘折抵');
    }

    return {
      identity: key,
      count,
      transportPerPersonTwd,
      lodgingPerPersonTwd,
      activityPerPersonTwd,
      totalPerPersonTwd,
      appliedDiscounts: discounts,
    };
  });

  const splitSum = perIdentitySplit.reduce(
    (sum, item) => sum + item.count * item.totalPerPersonTwd,
    0
  );
  const roundingRemainderTwd = discountedTotalTwd - splitSum;
  const totalBudgetCap = input.budgetPerPersonTwd * totalHeadcount;

  return {
    originalTotalTwd,
    discountedTotalTwd,
    savedTotalTwd,
    transportTwd: safeTransport,
    lodgingTwd: safeLodging,
    activityAndFoodTwd: safeActivity,
    isOverBudget: discountedTotalTwd > totalBudgetCap,
    weekdayShiftSavingHint: extraSavingHint,
    perIdentitySplit,
    roundingRemainderTwd,
  };
}

function adjustExistingBudgetByDelta(
  plan: TripPlanResult,
  category: 'activity' | 'lodging',
  deltaTwd: number,
  clearWeekdayHint = false
): BudgetBreakdown {
  if (deltaTwd === 0 && !clearWeekdayHint) {
    return plan.budget;
  }
  const prev = plan.budget;
  const nextLodging =
    category === 'lodging' ? Math.max(0, prev.lodgingTwd + deltaTwd) : prev.lodgingTwd;
  const nextActivity =
    category === 'activity'
      ? Math.max(0, prev.activityAndFoodTwd + deltaTwd)
      : prev.activityAndFoodTwd;
  const actualDelta =
    nextLodging + nextActivity + prev.transportTwd - prev.discountedTotalTwd;
  const discountedTotalTwd = prev.discountedTotalTwd + actualDelta;

  const originalTotalTwd =
    category === 'lodging' && actualDelta < 0
      ? Math.max(discountedTotalTwd, prev.originalTotalTwd)
      : Math.max(discountedTotalTwd, prev.originalTotalTwd + actualDelta);
  const savedTotalTwd = Math.max(0, originalTotalTwd - discountedTotalTwd);

  const payingHeads = Math.max(
    1,
    prev.perIdentitySplit.reduce(
      (sum, item) => sum + (item.identity === 'infantUnder3' ? 0 : item.count),
      0
    )
  );
  const perHeadDelta = Math.trunc(actualDelta / payingHeads);

  const perIdentitySplit = prev.perIdentitySplit.map((share) => {
    if (share.identity === 'infantUnder3' || perHeadDelta === 0) {
      return share;
    }
    const nextLodgingShare =
      category === 'lodging'
        ? Math.max(0, share.lodgingPerPersonTwd + perHeadDelta)
        : share.lodgingPerPersonTwd;
    const nextActivityShare =
      category === 'activity'
        ? Math.max(0, share.activityPerPersonTwd + perHeadDelta)
        : share.activityPerPersonTwd;
    const totalPerPersonTwd =
      share.transportPerPersonTwd + nextLodgingShare + nextActivityShare;
    return {
      ...share,
      lodgingPerPersonTwd: nextLodgingShare,
      activityPerPersonTwd: nextActivityShare,
      totalPerPersonTwd,
    };
  });

  const splitSum = perIdentitySplit.reduce(
    (sum, item) => sum + item.count * item.totalPerPersonTwd,
    0
  );
  const roundingRemainderTwd = discountedTotalTwd - splitSum;
  const totalHeadcount = Math.max(1, countTravelers(plan.input.group));

  return {
    ...prev,
    originalTotalTwd,
    discountedTotalTwd,
    savedTotalTwd,
    lodgingTwd: nextLodging,
    activityAndFoodTwd: nextActivity,
    isOverBudget: discountedTotalTwd > plan.input.budgetPerPersonTwd * totalHeadcount,
    weekdayShiftSavingHint: clearWeekdayHint ? undefined : prev.weekdayShiftSavingHint,
    perIdentitySplit,
    roundingRemainderTwd,
  };
}

function isSameInputAsMock(a: TripInput, b: TripInput): boolean {
  return (
    a.origin === b.origin &&
    a.destination === b.destination &&
    a.startDate === b.startDate &&
    a.days === b.days &&
    a.lodgingTier === b.lodgingTier &&
    JSON.stringify(a.group) === JSON.stringify(b.group)
  );
}

function buildGeneratedDays(input: TripInput): DayPlan[] {
  const pool = REGIONAL_SPOT_POOL[input.destination] ?? REGIONAL_SPOT_POOL.other_tw;
  const indoorBackups = pool.filter((s) => s.isIndoor);
  const outdoorOrGeneral = pool;
  const stopsPerDay = input.pace === 'relaxed' ? 2 : input.pace === 'balanced' ? 2 : 3;
  const headcount = Math.max(1, countTravelers(input.group));
  const offshore = isOffshoreDestination(input.destination);
  const originName = ORIGIN_LABELS[input.origin];
  const destName = REGION_LABELS[input.destination];

  const days: DayPlan[] = [];
  let cursor = 0;

  for (let i = 0; i < input.days; i += 1) {
    const dayIndex = i + 1;
    const cal = addDaysIso(input.startDate, i);
    const openSpots = outdoorOrGeneral.filter(
      (s) => !s.closedDays.includes(cal.weekday)
    );
    const sourceList = openSpots.length > 0 ? openSpots : outdoorOrGeneral;

    const chosenStops: DayStop[] = [];
    const slotTimes: Array<[string, string]> = [
      ['10:00', '11:45'],
      ['14:00', '15:50'],
      ['17:30', '19:00'],
    ];

    for (let sIdx = 0; sIdx < Math.min(stopsPerDay, sourceList.length); sIdx += 1) {
      const spot = sourceList[(cursor + sIdx) % sourceList.length];
      const candidateBackup = indoorBackups.find(
        (b) => b.id !== spot.id && !b.closedDays.includes(cal.weekday)
      );
      const [startTime, endTime] = slotTimes[sIdx] ?? ['15:00', '16:30'];
      const useRainFirst = Boolean(input.avoidRainOutdoor && !spot.isIndoor && candidateBackup && i === 1);
      const activeSpot = useRainFirst && candidateBackup ? candidateBackup : spot;
      const pairedBackup = useRainFirst && candidateBackup ? spot : (!spot.isIndoor ? candidateBackup : undefined);

      chosenStops.push({
        stopId: `${input.destination}-day${dayIndex}-stop${sIdx + 1}`,
        spot: activeSpot,
        startTime,
        endTime,
        isUsingBackup: useRainFirst ? true : pairedBackup ? false : undefined,
        backupSpot: pairedBackup,
        googleMapsUrl: buildSpotMapsUrl(activeSpot),
      });
    }
    cursor += stopsPerDay;

    const legs: TransportLeg[] = [];
    const primaryMode = input.preferredTransport[0] ?? (offshore ? 'domestic_air' : 'hsr');

    if (dayIndex === 1) {
      if (offshore) {
        const useFerry =
          input.preferredTransport.includes('ferry') &&
          (input.destination === 'xiaoliuqiu' ||
            input.destination === 'green_island' ||
            input.destination === 'orchid_island' ||
            !input.preferredTransport.includes('domestic_air'));
        legs.push({
          mode: useFerry ? 'ferry' : 'domestic_air',
          from: useFerry ? `${originName}轉乘碼頭` : `${originName}出發機場`,
          to: `${destName}${useFerry ? '遊客碼頭' : '航空站'}`,
          departureTime: '08:50',
          arrivalTime: useFerry ? '09:35' : '09:45',
          estimatedMinutes: useFerry ? 45 : 55,
          source: useFerry ? 'ferry_fallback' : 'tdx_static',
          sourceUrl: useFerry ? 'https://www.motcmpb.gov.tw/' : undefined,
          groupTotalFareTwd: (useFerry ? 420 : 1450) * headcount,
          discountNotes: ['已依同行身分套用敬老／兒童／學生／居民折扣'],
          seaRisk: useFerry
            ? {
                level: 'amber',
                waveHeightM: 1.6,
                warning: '外海陣風較明顯，出發前請點船班官網確認最新開航資訊。',
              }
            : undefined,
        });
      } else {
        legs.push({
          mode: primaryMode,
          from: `${originName}主要車站`,
          to: `${destName}車站／轉運站`,
          departureTime: '08:30',
          arrivalTime: '09:45',
          estimatedMinutes: 75,
          source: 'tdx_static',
          groupTotalFareTwd: 580 * headcount,
          discountNotes: ['已套用同團混搭優惠票種試算'],
        });
      }
    } else {
      const localMode =
        input.preferredTransport.find((m) =>
          ['taiwan_tourist_shuttle', 'rental_car', 'scooter', 'youbike'].includes(m)
        ) ?? primaryMode;
      legs.push({
        mode: localMode,
        from: `${destName}市區旅宿`,
        to: chosenStops[0]?.spot.name ?? `${destName}風景線`,
        departureTime: '09:20',
        arrivalTime: '09:50',
        estimatedMinutes: 30,
        source: localMode === 'taiwan_tourist_shuttle' ? 'tdx_static' : 'distance_estimate',
        groupTotalFareTwd: 160 * headcount,
        discountNotes: ['在地接駁均攤估算'],
      });
    }

    if (dayIndex === input.days && input.days > 1) {
      legs.push({
        mode: offshore && !input.preferredTransport.includes('domestic_air') ? 'ferry' : primaryMode,
        from: `${destName}返程站點`,
        to: `${originName}溫暖的家`,
        departureTime: '17:10',
        arrivalTime: '18:15',
        estimatedMinutes: 65,
        source: 'tdx_static',
        groupTotalFareTwd: (offshore ? 1380 : 580) * headcount,
        discountNotes: offshore ? ['離島回程機票免徵 5% 營業稅'] : ['回程離峰優惠估算'],
      });
    }

    const dayHasSeaRisk = offshore && (dayIndex === 2 || (input.days === 1 && dayIndex === 1));

    days.push({
      dayIndex,
      date: cal.date,
      weekday: cal.weekday,
      isHolidayOrWeekend: cal.isHolidayOrWeekend,
      seaRisk: dayHasSeaRisk
        ? {
            level: 'amber',
            waveHeightM: 1.7,
            warning: `${destName}外海預估浪高約 1.7 公尺（黃燈），若風浪增強可一鍵切換室內雨備。`,
          }
        : undefined,
      legs,
      stops: chosenStops,
      googleMapsRouteUrl: buildDayRouteUrl(chosenStops, sourceList[0]),
    });
  }

  return days;
}

export const defaultMockMutations: TripMutationHandlers = {
  generatePlan(input: TripInput, options?: { modeUsed?: 'ai_assisted' | 'rule_only' }): TripPlanResult {
    if (isSameInputAsMock(input, mockPenghuTripPlan.input)) {
      return structuredClone(mockPenghuTripPlan);
    }
    if (isSameInputAsMock(input, mockTainanTripPlan.input)) {
      return structuredClone(mockTainanTripPlan);
    }

    const days = buildGeneratedDays(input);
    const headcount = Math.max(1, countTravelers(input.group));
    const nights = input.lodgingTier === 'none' ? 0 : Math.max(1, input.days - 1);
    const rooms =
      input.lodgingTier === 'none'
        ? 0
        : (input.roomCount ?? Math.max(1, Math.ceil(headcount / 2)));

    const roomNightRate =
      input.lodgingTier === 'budget'
        ? 1400
        : input.lodgingTier === 'standard'
          ? 2800
          : input.lodgingTier === 'premium'
            ? 5400
            : 0;

    const weekendNights = days
      .slice(0, Math.max(0, days.length - 1))
      .filter((d) => d.isHolidayOrWeekend).length;
    const weekendSurge = rooms * weekendNights * Math.round(roomNightRate * 0.25);
    const lodgingTwd = rooms * nights * roomNightRate + weekendSurge;

    const transportTwd = days.reduce(
      (sum, d) => sum + d.legs.reduce((lSum, l) => lSum + l.groupTotalFareTwd, 0),
      0
    );
    const activityAndFoodTwd = days.reduce(
      (sum, d) =>
        sum +
        d.stops.reduce((sSum, s) => sSum + (s.spot.estimatedCostTwd + 220) * headcount, 0),
      0
    );

    const nextMondayOffset = days[0]?.weekday === 6 ? 2 : days[0]?.weekday === 0 ? 1 : 0;
    const weekdayHint =
      weekendSurge > 0 && nextMondayOffset > 0
        ? {
            suggestedStartDate: addDaysIso(input.startDate, nextMondayOffset).date,
            estimatedSaveTwd: weekendSurge,
            reason: `週末入住旅宿有旺日加價，若改為平日（${addDaysIso(input.startDate, nextMondayOffset).date}）出發，預估可省下 NT$ ${weekendSurge.toLocaleString('zh-TW')}。`,
          }
        : undefined;

    const budget = computeDeterministicBudget(
      input,
      transportTwd,
      lodgingTwd,
      activityAndFoodTwd,
      weekdayHint
    );

    const reviewWarnings: TripPlanResult['reviewWarnings'] = [];
    const seaRiskDay = days.find((d) => d.seaRisk && d.seaRisk.level !== 'green');
    if (seaRiskDay) {
      reviewWarnings.push({
        severity: seaRiskDay.seaRisk?.level === 'red' ? 'red' : 'amber',
        code: 'SEA_RISK',
        dayIndex: seaRiskDay.dayIndex,
        message: `第 ${seaRiskDay.dayIndex} 天海域風浪預警（黃燈），已備妥室內雨備景點，隨時可一鍵切換。`,
      });
    }
    if (weekdayHint) {
      reviewWarnings.push({
        severity: 'info',
        code: 'HOLIDAY_SURGE',
        dayIndex: 1,
        message: weekdayHint.reason,
      });
    }
    if (budget.isOverBudget) {
      reviewWarnings.push({
        severity: 'amber',
        code: 'OVER_BUDGET',
        message: `目前全團總花費 NT$ ${budget.discountedTotalTwd.toLocaleString('zh-TW')} 略高於設定預算，可調降住宿等級或刪減付費體驗。`,
      });
    }

    const modeUsed = options?.modeUsed ?? 'rule_only';
    const destLabel = REGION_LABELS[input.destination];
    const aiSummary =
      modeUsed === 'ai_assisted'
        ? `${ORIGIN_LABELS[input.origin]}出發玩${destLabel} ${input.days} 天共 ${headcount} 人，套用身分優惠後總計 NT$ ${budget.discountedTotalTwd.toLocaleString('zh-TW')}（省 NT$ ${budget.savedTotalTwd.toLocaleString('zh-TW')}）。`.slice(
            0,
            150
          )
        : undefined;

    const candidate: TripPlanResult = {
      input,
      days,
      budget,
      reviewWarnings,
      aiSummary,
      modeUsed,
      generatedAt: new Date().toISOString(),
    };

    return TripPlanResultSchema.parse(candidate);
  },

  replaceStop(plan: TripPlanResult, dayIndex: number, stopId: string): TripPlanResult {
    const targetDay = plan.days.find((d) => d.dayIndex === dayIndex);
    if (!targetDay) return plan;
    const stopIndex = targetDay.stops.findIndex((s) => s.stopId === stopId);
    if (stopIndex < 0) return plan;

    const currentStop = targetDay.stops[stopIndex];
    const pool = REGIONAL_SPOT_POOL[plan.input.destination] ?? REGIONAL_SPOT_POOL.other_tw;
    const usedIds = new Set(targetDay.stops.map((s) => s.spot.id));

    const candidates = pool.filter(
      (spot) =>
        spot.id !== currentStop.spot.id &&
        !usedIds.has(spot.id) &&
        !spot.closedDays.includes(targetDay.weekday)
    );
    const fallbackCandidates = pool.filter(
      (spot) => spot.id !== currentStop.spot.id && !spot.closedDays.includes(targetDay.weekday)
    );
    const nextSpot = candidates[0] ?? fallbackCandidates[0];
    if (!nextSpot) return plan;

    const indoorBackup = pool.find(
      (s) => s.isIndoor && s.id !== nextSpot.id && !s.closedDays.includes(targetDay.weekday)
    );

    const headcount = Math.max(1, countTravelers(plan.input.group));
    const costDelta = (nextSpot.estimatedCostTwd - currentStop.spot.estimatedCostTwd) * headcount;

    const updatedStops = targetDay.stops.map((item, idx) =>
      idx === stopIndex
        ? {
            ...item,
            spot: nextSpot,
            isUsingBackup: nextSpot.isIndoor ? undefined : false,
            backupSpot: nextSpot.isIndoor ? undefined : (item.backupSpot ?? indoorBackup),
            googleMapsUrl: buildSpotMapsUrl(nextSpot),
          }
        : item
    );

    const updatedDays = plan.days.map((d) =>
      d.dayIndex === dayIndex
        ? {
            ...d,
            stops: updatedStops,
            googleMapsRouteUrl: buildDayRouteUrl(updatedStops, nextSpot),
          }
        : d
    );

    return TripPlanResultSchema.parse({
      ...plan,
      days: updatedDays,
      budget: adjustExistingBudgetByDelta(plan, 'activity', costDelta),
    });
  },

  moveStop(
    plan: TripPlanResult,
    dayIndex: number,
    stopId: string,
    direction: 'up' | 'down'
  ): TripPlanResult {
    const targetDay = plan.days.find((d) => d.dayIndex === dayIndex);
    if (!targetDay) return plan;
    const idx = targetDay.stops.findIndex((s) => s.stopId === stopId);
    if (idx < 0) return plan;

    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= targetDay.stops.length) return plan;

    const nextStops = [...targetDay.stops];
    const firstSlot = {
      startTime: nextStops[idx].startTime,
      endTime: nextStops[idx].endTime,
    };
    const secondSlot = {
      startTime: nextStops[swapIdx].startTime,
      endTime: nextStops[swapIdx].endTime,
    };

    // 交換景點順序並保留原本的時段格，讓時間軸維持由早到晚順暢排列
    nextStops[idx] = {
      ...targetDay.stops[swapIdx],
      startTime: firstSlot.startTime,
      endTime: firstSlot.endTime,
    };
    nextStops[swapIdx] = {
      ...targetDay.stops[idx],
      startTime: secondSlot.startTime,
      endTime: secondSlot.endTime,
    };

    const updatedDays = plan.days.map((d) =>
      d.dayIndex === dayIndex
        ? {
            ...d,
            stops: nextStops,
            googleMapsRouteUrl: buildDayRouteUrl(nextStops),
          }
        : d
    );

    return TripPlanResultSchema.parse({
      ...plan,
      days: updatedDays,
    });
  },

  removeStop(plan: TripPlanResult, dayIndex: number, stopId: string): TripPlanResult {
    const targetDay = plan.days.find((d) => d.dayIndex === dayIndex);
    if (!targetDay) return plan;
    const removed = targetDay.stops.find((s) => s.stopId === stopId);
    if (!removed) return plan;

    const headcount = Math.max(1, countTravelers(plan.input.group));
    const costDelta = -removed.spot.estimatedCostTwd * headcount;
    const remainingStops = targetDay.stops.filter((s) => s.stopId !== stopId);

    const updatedDays = plan.days.map((d) =>
      d.dayIndex === dayIndex
        ? {
            ...d,
            stops: remainingStops,
            googleMapsRouteUrl: buildDayRouteUrl(remainingStops, removed.spot),
          }
        : d
    );

    return TripPlanResultSchema.parse({
      ...plan,
      days: updatedDays,
      budget: adjustExistingBudgetByDelta(plan, 'activity', costDelta),
    });
  },

  toggleStopRainBackup(plan: TripPlanResult, dayIndex: number, stopId: string): TripPlanResult {
    const targetDay = plan.days.find((d) => d.dayIndex === dayIndex);
    if (!targetDay) return plan;
    const targetStop = targetDay.stops.find((s) => s.stopId === stopId);
    if (!targetStop || !targetStop.backupSpot) return plan;

    const nextSpot = targetStop.backupSpot;
    const previousSpot = targetStop.spot;
    const headcount = Math.max(1, countTravelers(plan.input.group));
    const costDelta = (nextSpot.estimatedCostTwd - previousSpot.estimatedCostTwd) * headcount;

    const updatedStops = targetDay.stops.map((s) =>
      s.stopId === stopId
        ? {
            ...s,
            spot: nextSpot,
            backupSpot: previousSpot,
            isUsingBackup: !s.isUsingBackup,
            googleMapsUrl: buildSpotMapsUrl(nextSpot),
          }
        : s
    );

    const updatedDays = plan.days.map((d) =>
      d.dayIndex === dayIndex
        ? {
            ...d,
            stops: updatedStops,
            googleMapsRouteUrl: buildDayRouteUrl(updatedStops, nextSpot),
          }
        : d
    );

    return TripPlanResultSchema.parse({
      ...plan,
      days: updatedDays,
      budget: adjustExistingBudgetByDelta(plan, 'activity', costDelta),
    });
  },

  toggleDayRainBackup(
    plan: TripPlanResult,
    dayIndex: number,
    enableBackup: boolean
  ): TripPlanResult {
    const targetDay = plan.days.find((d) => d.dayIndex === dayIndex);
    if (!targetDay) return plan;

    let totalCostDelta = 0;
    const headcount = Math.max(1, countTravelers(plan.input.group));

    const updatedStops = targetDay.stops.map((s) => {
      if (!s.backupSpot) return s;
      const currentlyBackup = Boolean(s.isUsingBackup);
      if (currentlyBackup === enableBackup) return s;

      const nextSpot = s.backupSpot;
      const prevSpot = s.spot;
      totalCostDelta += (nextSpot.estimatedCostTwd - prevSpot.estimatedCostTwd) * headcount;
      return {
        ...s,
        spot: nextSpot,
        backupSpot: prevSpot,
        isUsingBackup: enableBackup,
        googleMapsUrl: buildSpotMapsUrl(nextSpot),
      };
    });

    const updatedDays = plan.days.map((d) =>
      d.dayIndex === dayIndex
        ? {
            ...d,
            stops: updatedStops,
            googleMapsRouteUrl: buildDayRouteUrl(updatedStops),
          }
        : d
    );

    return TripPlanResultSchema.parse({
      ...plan,
      days: updatedDays,
      budget: adjustExistingBudgetByDelta(plan, 'activity', totalCostDelta),
    });
  },

  applyWeekdayShift(plan: TripPlanResult, suggestedStartDate: string): TripPlanResult {
    const saveTwd = plan.budget.weekdayShiftSavingHint?.estimatedSaveTwd ?? 0;
    const shiftedDays = plan.days.map((d, idx) => {
      const cal = addDaysIso(suggestedStartDate, idx);
      // 若移到新星期遇到某館舍公休，自動若有室內備案不休館則維持安全
      const safeStops = d.stops.map((stop) => {
        if (
          stop.spot.closedDays.includes(cal.weekday) &&
          stop.backupSpot &&
          !stop.backupSpot.closedDays.includes(cal.weekday)
        ) {
          return {
            ...stop,
            spot: stop.backupSpot,
            backupSpot: stop.spot,
            isUsingBackup: !stop.isUsingBackup,
            googleMapsUrl: buildSpotMapsUrl(stop.backupSpot),
          };
        }
        return stop;
      });
      return {
        ...d,
        date: cal.date,
        weekday: cal.weekday,
        isHolidayOrWeekend: cal.isHolidayOrWeekend,
        stops: safeStops,
      };
    });

    return TripPlanResultSchema.parse({
      ...plan,
      input: {
        ...plan.input,
        startDate: suggestedStartDate,
      },
      days: shiftedDays,
      budget: adjustExistingBudgetByDelta(plan, 'lodging', -saveTwd, true),
      reviewWarnings: plan.reviewWarnings.filter((w) => w.code !== 'HOLIDAY_SURGE'),
    });
  },
};

export function sanitizeGroupCounts(next: IdentityCounts): IdentityCounts {
  const disabled = Math.max(0, Math.trunc(next.disabled));
  const disabledCompanion = Math.min(disabled, Math.max(0, Math.trunc(next.disabledCompanion)));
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
