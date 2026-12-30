import {
  TripPlanResultSchema,
  type CuratedSpot,
  type TripInput,
  type TripPlanResult,
} from '../schema/trip';
import { buildDayPlans, addLocalFares, type SeaRiskInput } from './planner';
import { calculateBudgetAndSplits, type HolidayMap } from './pricing';
import { reviewTripPlan } from './reviewer';

export * from './pricing';
export * from './planner';
export * from './mutations';
export * from './stay';
export * from './today';
export * from './settle';
export * from './reviewer';
export * from './openHours';
export * from './legOptions';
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
  const budget = addLocalFares(calculateBudgetAndSplits(input, holidays, advanceDays), input, days);
  const draft: TripPlanResult = {
    input,
    days,
    budget,
    reviewWarnings: [],
    modeUsed: 'rule_only',
    generatedAt: new Date().toISOString(),
  };
  const reviewWarnings = reviewTripPlan(draft);
  const scheduledIds = new Set(days.flatMap((d) => d.stops.map((s) => s.spot.id)));
  for (const ref of input.mustVisit ?? []) {
    const spotId = ref.kind === 'external' ? ref.spot.id : ref.spotId;
    if (scheduledIds.has(spotId)) continue;
    const name =
      ref.kind === 'external' ? ref.spot.name : spots.find((s) => s.id === spotId)?.name;
    reviewWarnings.push({
      severity: 'amber',
      code: 'TIGHT_TRANSFER',
      message: `一定要去的${name ? `「${name}」` : '景點有 1 個'}這次排不進去，可以多排一天，或按「編輯行程」自己加`,
    });
  }

  return TripPlanResultSchema.parse({
    ...draft,
    reviewWarnings,
  });
}
