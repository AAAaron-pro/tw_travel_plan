import { type CuratedSpot, type TripPlanResult } from '../schema/trip';
import { recalculateDaySchedule } from './planner';
import { calculateBudgetAndSplits, type HolidayMap } from './pricing';
import { reviewTripPlan } from './reviewer';

function mergePreservingRoundtripLegs(
  day: TripPlanResult['days'][number],
  dayIdx: number,
  totalDays: number,
  nextLegs: TripPlanResult['days'][number]['legs'],
): TripPlanResult['days'][number]['legs'] {
  const firstStopName = day.stops[0]?.spot.name;
  const lastStopName = day.stops[day.stops.length - 1]?.spot.name;
  const firstLeg = day.legs[0];
  const lastLeg = day.legs[day.legs.length - 1];

  const stopNames = new Set(day.stops.map((s) => s.spot.name));
  const hasLeading =
    dayIdx === 0 &&
    Boolean(firstLeg && firstStopName) &&
    !stopNames.has(firstLeg.from) &&
    firstLeg.from !== firstStopName;

  const hasTrailing =
    dayIdx === totalDays - 1 &&
    Boolean(lastLeg && lastStopName) &&
    !stopNames.has(lastLeg.to) &&
    lastLeg.to !== lastStopName;

  const alignedLeading =
    hasLeading && firstLeg && firstStopName
      ? [{ ...firstLeg, to: firstStopName }]
      : [];
  const alignedTrailing =
    hasTrailing && lastLeg && lastStopName
      ? [{ ...lastLeg, from: lastStopName }]
      : [];

  return [...alignedLeading, ...nextLegs, ...alignedTrailing];
}

function finalizePlan(plan: TripPlanResult, holidays?: HolidayMap): TripPlanResult {
  const budget = calculateBudgetAndSplits(plan.input, holidays);
  const reviewWarnings = reviewTripPlan({ ...plan, budget });
  return {
    ...plan,
    budget,
    reviewWarnings,
  };
}

export function toggleRainBackup(
  plan: TripPlanResult,
  dayNumber: number,
  enableBackup: boolean,
  holidays?: HolidayMap,
): TripPlanResult {
  const days = plan.days.map((d, dayIdx) => {
    if (d.dayIndex !== dayNumber) return d;
    const updatedStops = d.stops.map((stop) => {
      const backup =
        stop.backupSpot ??
        (stop.spot.isIndoor
          ? stop.spot
          : {
              ...stop.spot,
              id: `${stop.spot.id}-indoor-backup`,
              name: `${stop.spot.name}（室內雨備）`,
              category: 'indoor_backup' as const,
              isIndoor: true,
              stayMinutes: Math.max(60, stop.spot.stayMinutes),
            });

      return {
        ...stop,
        isUsingBackup: enableBackup,
        backupSpot: enableBackup ? backup : stop.backupSpot,
        spot: enableBackup ? backup : stop.spot,
      };
    });

    const scheduled = recalculateDaySchedule(
      updatedStops,
      plan.input.preferredTransport,
      d.stops[0]?.startTime ?? '09:00',
      d.seaRisk,
    );

    return {
      ...d,
      stops: scheduled.stops,
      legs: mergePreservingRoundtripLegs(d, dayIdx, plan.days.length, scheduled.legs),
      googleMapsRouteUrl: scheduled.googleMapsRouteUrl,
    };
  });

  return finalizePlan({ ...plan, days }, holidays);
}

export function replaceStopWithNearbyBackup(
  plan: TripPlanResult,
  dayNumber: number,
  targetStopId: string,
  spots: CuratedSpot[],
  holidays?: HolidayMap,
): TripPlanResult {
  const days = plan.days.map((d, dayIdx) => {
    if (d.dayIndex !== dayNumber) return d;
    const usedIds = new Set(d.stops.map((s) => s.spot.id));

    const updatedStops = d.stops.map((stop) => {
      if (stop.stopId !== targetStopId) return stop;
      usedIds.delete(stop.spot.id);

      const candidate =
        spots.find((s) => s.region === stop.spot.region && !usedIds.has(s.id)) ??
        spots.find((s) => !usedIds.has(s.id)) ?? {
          ...stop.spot,
          id: `${stop.spot.id}-alt`,
          name: `${stop.spot.name}（替代點）`,
        };

      usedIds.add(candidate.id);
      return {
        ...stop,
        spot: candidate,
        isUsingBackup: true,
        backupSpot: candidate,
      };
    });

    const scheduled = recalculateDaySchedule(
      updatedStops,
      plan.input.preferredTransport,
      d.stops[0]?.startTime ?? '09:00',
      d.seaRisk,
    );

    return {
      ...d,
      stops: scheduled.stops,
      legs: mergePreservingRoundtripLegs(d, dayIdx, plan.days.length, scheduled.legs),
      googleMapsRouteUrl: scheduled.googleMapsRouteUrl,
    };
  });

  return finalizePlan({ ...plan, days }, holidays);
}

export function reorderDayStops(
  plan: TripPlanResult,
  dayNumber: number,
  fromIndex: number,
  toIndex: number,
  holidays?: HolidayMap,
): TripPlanResult {
  const days = plan.days.map((d, dayIdx) => {
    if (d.dayIndex !== dayNumber) return d;
    const next = [...d.stops];
    if (
      fromIndex < 0 ||
      fromIndex >= next.length ||
      toIndex < 0 ||
      toIndex >= next.length
    ) {
      return d;
    }
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);

    const scheduled = recalculateDaySchedule(
      next,
      plan.input.preferredTransport,
      d.stops[0]?.startTime ?? '09:00',
      d.seaRisk,
    );

    return {
      ...d,
      stops: scheduled.stops,
      legs: mergePreservingRoundtripLegs(d, dayIdx, plan.days.length, scheduled.legs),
      googleMapsRouteUrl: scheduled.googleMapsRouteUrl,
    };
  });

  return finalizePlan({ ...plan, days }, holidays);
}
