import {
  TripPlanResultSchema,
  type CuratedSpot,
  type TripInput,
  type TripPlanResult,
} from '../schema/trip';
import { buildDayPlans, type SeaRiskInput } from './planner';
import { calculateBudgetAndSplits, type HolidayMap } from './pricing';
import { reviewTripPlan } from './reviewer';

export * from './pricing';
export * from './planner';
export * from './mutations';
export * from './reviewer';
export * from './exporters';

export function generateCompleteTripPlan(
  input: TripInput,
  spots: CuratedSpot[],
  holidays?: HolidayMap,
  seaCondition?: SeaRiskInput,
  advanceDays = 7,
  preferFreeSideSpots = false,
): TripPlanResult {
  const days = buildDayPlans(input, spots, seaCondition, holidays, { advanceDays, preferFreeSideSpots });
  const budget = calculateBudgetAndSplits(input, holidays, advanceDays);
  const draft: TripPlanResult = {
    input,
    days,
    budget,
    reviewWarnings: [],
    modeUsed: 'rule_only',
    generatedAt: new Date().toISOString(),
  };
  const reviewWarnings = reviewTripPlan(draft);

  return TripPlanResultSchema.parse({
    ...draft,
    reviewWarnings,
  });
}
