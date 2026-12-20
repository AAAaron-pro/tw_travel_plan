import { CURATED_SPOTS } from '../../data/curated';
import {
  calculateBudgetAndSplits,
  generateCompleteTripPlan,
  recalculateDaySchedule,
  reorderDayStops,
  replaceStopWithNearbyBackup,
  reviewTripPlan,
  toggleRainBackup,
} from '../../engine';
import {
  countTravelers,
  TripPlanResultSchema,
  type IdentityCounts,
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

const LOCAL_WEEKDAY_LABELS = ['日', '一', '二', '三', '四', '五', '六'] as const;

/**
 * 依瀏覽器本地時區計算出發至回程日期摘要（不使用 toISOString 避免跨日誤差）
 */
export function formatTripDateRangeSummary(
  startDate: string,
  days: number
): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startDate);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const start = new Date(year, month - 1, day);
  if (
    start.getFullYear() !== year ||
    start.getMonth() !== month - 1 ||
    start.getDate() !== day
  ) {
    return null;
  }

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
 * 將無效或早於今天的日期校正為今天（YYYY-MM-DD，本地時區）
 */
export function clampDateToTodayOrLater(
  dateStr: string | null | undefined,
  today = getLocalTodayDateString()
): string {
  if (!dateStr || !isValidLocalDateString(dateStr) || dateStr < today) {
    return today;
  }
  return dateStr;
}

/**
 * 載入範例行程時，若範例原本的出發日已早於今天，依本地時區平移至今天起算
 */
export function normalizeTemplateDates(
  template: TripPlanResult,
  today = getLocalTodayDateString()
): TripPlanResult {
  const cloned = structuredClone(template);
  if (
    isValidLocalDateString(cloned.input.startDate) &&
    cloned.input.startDate >= today
  ) {
    return cloned;
  }

  const [ty, tm, td] = today.split('-').map(Number);
  cloned.input.startDate = today;
  cloned.days = cloned.days.map((day) => {
    const dt = new Date(ty, tm - 1, td + (day.dayIndex - 1));
    const wd = dt.getDay();
    return {
      ...day,
      date: getLocalTodayDateString(dt),
      weekday: wd,
      isHolidayOrWeekend: wd === 0 || wd === 6,
    };
  });

  if (
    cloned.budget.weekdayShiftSavingHint &&
    cloned.budget.weekdayShiftSavingHint.suggestedStartDate < today
  ) {
    const next = new Date(ty, tm - 1, td + 1);
    while (next.getDay() === 0 || next.getDay() === 5 || next.getDay() === 6) {
      next.setDate(next.getDate() + 1);
    }
    cloned.budget.weekdayShiftSavingHint = {
      ...cloned.budget.weekdayShiftSavingHint,
      suggestedStartDate: getLocalTodayDateString(next),
    };
  }

  return cloned;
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

function generatePlanSync(
  input: TripInput,
  options?: { modeUsed?: 'ai_assisted' | 'rule_only' }
): TripPlanResult {
  const advanceDays = computeAdvanceDays(input.startDate);
  const result = generateCompleteTripPlan(
    input,
    CURATED_SPOTS,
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
  generatePlan: generatePlanSync,

  replaceStop(plan: TripPlanResult, dayIndex: number, stopId: string): TripPlanResult {
    const targetDay = plan.days.find((d) => d.dayIndex === dayIndex);
    const currentStop = targetDay?.stops.find((s) => s.stopId === stopId);
    if (!currentStop) return plan;

    // 先排除原本的景點編號，避免引擎在候選池中選回原景點
    const candidates = CURATED_SPOTS.filter((s) => s.id !== currentStop.spot.id);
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
    const days = plan.days.map((d) => {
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
        legs: scheduled.legs,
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
    const days = plan.days.map((d) => {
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
        legs: scheduled.legs,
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
