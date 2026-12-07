import type {
  CuratedSpot,
  SeaRiskLevel,
  TripInput,
  TripPlanResult,
} from '../schema/trip';
import defaultHolidays from '../data/static/holidays.json';
import { CURATED_SPOTS } from '../data/curated';
import { buildDayPlans } from './planner';
import { calculateBudgetAndSplits, type HolidayItem } from './pricing';
import { reviewTripPlan } from './reviewer';

export * from './dateUtils';
export * from './pricing';
export * from './planner';
export * from './mutations';
export * from './reviewer';
export * from './exporters';

export function generateCompleteTripPlan(
  input: TripInput,
  availableSpots: CuratedSpot[] = CURATED_SPOTS,
  holidays: HolidayItem[] = defaultHolidays,
  seaForecast?: { level: SeaRiskLevel; waveHeightM?: number; warning?: string },
  daysInAdvance = 14
): TripPlanResult {
  // 1. 建立每日排程（含門到門緩衝與步調控制）
  const days = buildDayPlans(input, availableSpots, seaForecast, holidays);

  // 2. 計算交通與住宿費用及 AA 每人分帳
  const budget = calculateBudgetAndSplits(input, holidays, daysInAdvance, days);

  // 3. 組合初步結果
  const draft: TripPlanResult = {
    input,
    days,
    budget,
    reviewWarnings: [],
    modeUsed: 'rule_only',
    generatedAt: new Date().toISOString(),
  };

  // 4. 品質抓錯檢查
  const reviewWarnings = reviewTripPlan(draft);

  return {
    ...draft,
    reviewWarnings,
  };
}
