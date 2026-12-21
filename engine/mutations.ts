import { type CuratedSpot, type TripPlanResult } from '../schema/trip';
import { FERRY_TIMETABLE_NOTE, recalculateDaySchedule, shiftHhMm } from './planner';
import { calculateBudgetAndSplits, type HolidayMap } from './pricing';
import { reviewTripPlan } from './reviewer';

export function mergePreservingRoundtripLegs(
  day: TripPlanResult['days'][number],
  dayIdx: number,
  totalDays: number,
  nextStops: TripPlanResult['days'][number]['stops'],
  nextLegs: TripPlanResult['days'][number]['legs'],
): TripPlanResult['days'][number]['legs'] {
  const prevFirstStopName = day.stops[0]?.spot.name;
  const prevLastStopName = day.stops[day.stops.length - 1]?.spot.name;
  const firstLeg = day.legs[0];
  const lastLeg = day.legs[day.legs.length - 1];

  const isOutboundLeg =
    dayIdx === 0 &&
    Boolean(firstLeg) &&
    (firstLeg.discountNotes.some((n) => n.includes('去回程')) ||
      (Boolean(prevFirstStopName) &&
        firstLeg.to === prevFirstStopName &&
        firstLeg.from !== prevFirstStopName &&
        !day.stops.some((s) => s.spot.name === firstLeg.from)));

  const isInboundLeg =
    dayIdx === totalDays - 1 &&
    Boolean(lastLeg) &&
    (day.legs.length > 1 || !isOutboundLeg) &&
    (lastLeg.discountNotes.some((n) => n.includes('去回程')) ||
      (Boolean(prevLastStopName) &&
        lastLeg.from === prevLastStopName &&
        lastLeg.to !== prevLastStopName &&
        !day.stops.some((s) => s.spot.name === lastLeg.to)));

  // 照船班時刻表的去回程時間固定，景點改動只換起訖點名稱
  const fixed = (leg?: TripPlanResult['days'][number]['legs'][number]) =>
    Boolean(leg?.discountNotes.includes(FERRY_TIMETABLE_NOTE));

  const alignedOutbound =
    isOutboundLeg && firstLeg && fixed(firstLeg)
      ? { ...firstLeg, to: nextStops[0]?.spot.name ?? firstLeg.to }
      : isOutboundLeg && firstLeg
      ? (() => {
          const arrivalTime = shiftHhMm(
            nextStops[0]?.startTime,
            -15,
            firstLeg.arrivalTime ?? '08:45',
          );
          const departureTime = shiftHhMm(
            arrivalTime,
            -firstLeg.estimatedMinutes,
            firstLeg.departureTime ?? '07:15',
          );
          return {
            ...firstLeg,
            to: nextStops[0]?.spot.name ?? firstLeg.to,
            departureTime,
            arrivalTime,
          };
        })()
      : undefined;

  const alignedInbound =
    isInboundLeg && lastLeg && fixed(lastLeg)
      ? { ...lastLeg, from: nextStops[nextStops.length - 1]?.spot.name ?? lastLeg.from }
      : isInboundLeg && lastLeg
      ? (() => {
          const lastStop = nextStops[nextStops.length - 1];
          const departureTime = shiftHhMm(
            lastStop?.endTime,
            15,
            lastLeg.departureTime ?? '17:30',
          );
          const arrivalTime = shiftHhMm(
            departureTime,
            lastLeg.estimatedMinutes,
            lastLeg.arrivalTime ?? '19:30',
          );
          return {
            ...lastLeg,
            from: lastStop?.spot.name ?? lastLeg.from,
            departureTime,
            arrivalTime,
          };
        })()
      : undefined;

  return [
    ...(alignedOutbound ? [alignedOutbound] : []),
    ...nextLegs,
    ...(alignedInbound ? [alignedInbound] : []),
  ];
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
      if (enableBackup) {
        if (stop.isUsingBackup) return stop;
        if (stop.spot.isIndoor && !stop.backupSpot) return stop;
        const targetBackup =
          stop.backupSpot ?? {
            ...stop.spot,
            id: `${stop.spot.id}-indoor-backup`,
            name: `${stop.spot.name}（室內雨備）`,
            category: 'indoor_backup' as const,
            isIndoor: true,
            stayMinutes: Math.max(60, stop.spot.stayMinutes),
          };
        return {
          ...stop,
          spot: targetBackup,
          backupSpot: stop.spot,
          isUsingBackup: true,
        };
      }

      if (stop.isUsingBackup && stop.backupSpot) {
        return {
          ...stop,
          spot: stop.backupSpot,
          backupSpot: stop.spot,
          isUsingBackup: false,
        };
      }
      return {
        ...stop,
        isUsingBackup: false,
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
      legs: mergePreservingRoundtripLegs(
        d,
        dayIdx,
        plan.days.length,
        scheduled.stops,
        scheduled.legs,
      ),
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
      legs: mergePreservingRoundtripLegs(
        d,
        dayIdx,
        plan.days.length,
        scheduled.stops,
        scheduled.legs,
      ),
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
      legs: mergePreservingRoundtripLegs(
        d,
        dayIdx,
        plan.days.length,
        scheduled.stops,
        scheduled.legs,
      ),
      googleMapsRouteUrl: scheduled.googleMapsRouteUrl,
    };
  });

  return finalizePlan({ ...plan, days }, holidays);
}

export function removeDayStop(
  plan: TripPlanResult,
  dayNumber: number,
  targetStopId: string,
  holidays?: HolidayMap,
): TripPlanResult {
  const targetDay = plan.days.find((d) => d.dayIndex === dayNumber);
  if (!targetDay) return plan;
  const remainingStops = targetDay.stops.filter((s) => s.stopId !== targetStopId);
  if (remainingStops.length === targetDay.stops.length) return plan;

  const days = plan.days.map((d, dayIdx) => {
    if (d.dayIndex !== dayNumber) return d;
    const scheduled = recalculateDaySchedule(
      remainingStops,
      plan.input.preferredTransport,
      d.stops[0]?.startTime ?? '09:00',
      d.seaRisk,
    );

    return {
      ...d,
      stops: scheduled.stops,
      legs: mergePreservingRoundtripLegs(
        d,
        dayIdx,
        plan.days.length,
        scheduled.stops,
        scheduled.legs,
      ),
      googleMapsRouteUrl: scheduled.googleMapsRouteUrl,
    };
  });

  return finalizePlan({ ...plan, days }, holidays);
}
