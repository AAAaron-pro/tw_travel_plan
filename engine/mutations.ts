import type { CuratedSpot, DayStop, TripPlanResult } from '../schema/trip';
import defaultHolidays from '../data/static/holidays.json';
import { formatMinutesAsHm, parseHmToMinutes } from './dateUtils';
import { generateGoogleMapsRouteUrl, generateGoogleMapsUrl } from './exporters';
import { calculateBudgetAndSplits, type HolidayItem } from './pricing';
import { reviewTripPlan } from './reviewer';

function recalculateStopTimeline(stops: DayStop[], dayIndex: number): DayStop[] {
  const firstStart = stops.length > 0 ? parseHmToMinutes(stops[0].startTime) : 9 * 60 + 30;
  let cursor = Math.max(8 * 60, Math.min(13 * 60, firstStart));

  return stops.map((stop, idx) => {
    const startTime = formatMinutesAsHm(cursor);
    const endTime = formatMinutesAsHm(cursor + stop.spot.stayMinutes);
    cursor += stop.spot.stayMinutes + 30;
    return {
      ...stop,
      stopId: `stop-d${dayIndex}-${idx + 1}`,
      startTime,
      endTime,
    };
  });
}

function finalizeMutatedPlan(
  plan: TripPlanResult,
  newDays: TripPlanResult['days'],
  holidays: HolidayItem[],
  daysInAdvance = 14
): TripPlanResult {
  const updatedBudget = calculateBudgetAndSplits(plan.input, holidays, daysInAdvance, newDays);
  const draft: TripPlanResult = {
    ...plan,
    days: newDays,
    budget: updatedBudget,
  };
  return {
    ...draft,
    reviewWarnings: reviewTripPlan(draft),
  };
}

/**
 * (a) 單點替換為同區順路、未重複且未公休的備選景點，並即時重算預算與抓錯
 */
export function replaceStopWithNearbyBackup(
  plan: TripPlanResult,
  dayIndex: number,
  stopId: string,
  candidateSpots: CuratedSpot[],
  holidays: HolidayItem[] = defaultHolidays
): TripPlanResult {
  const allUsedSpotIds = new Set(
    plan.days.flatMap((d) => d.stops.map((s) => s.spot.id))
  );

  const newDays = plan.days.map((day) => {
    if (day.dayIndex !== dayIndex) return day;

    const replacedStops = day.stops.map((stop) => {
      if (stop.stopId !== stopId) return stop;

      const replacement =
        candidateSpots.find(
          (c) =>
            c.region === stop.spot.region &&
            !allUsedSpotIds.has(c.id) &&
            !c.closedDays.includes(day.weekday)
        ) ??
        candidateSpots.find(
          (c) =>
            c.region === stop.spot.region &&
            c.id !== stop.spot.id &&
            !day.stops.some((ds) => ds.spot.id === c.id) &&
            !c.closedDays.includes(day.weekday)
        );

      if (!replacement) return stop;

      allUsedSpotIds.add(replacement.id);
      return {
        ...stop,
        spot: replacement,
        isUsingBackup: replacement.category === 'indoor_backup',
        googleMapsUrl: generateGoogleMapsUrl(replacement.lat, replacement.lng),
      };
    });

    const retimed = recalculateStopTimeline(replacedStops, day.dayIndex);
    return {
      ...day,
      stops: retimed,
      googleMapsRouteUrl: generateGoogleMapsRouteUrl(
        retimed.map((s) => ({ lat: s.spot.lat, lng: s.spot.lng }))
      ),
    };
  });

  return finalizeMutatedPlan(plan, newDays, holidays);
}

/**
 * (b) 同日景點上下調整順序，重新計算時間軸、Google Maps 多點連結與抓錯
 */
export function reorderDayStops(
  plan: TripPlanResult,
  dayIndex: number,
  fromIndex: number,
  toIndex: number,
  holidays: HolidayItem[] = defaultHolidays
): TripPlanResult {
  const newDays = plan.days.map((day) => {
    if (day.dayIndex !== dayIndex) return day;
    const stops = [...day.stops];
    if (
      fromIndex < 0 ||
      fromIndex >= stops.length ||
      toIndex < 0 ||
      toIndex >= stops.length ||
      fromIndex === toIndex
    ) {
      return day;
    }

    const [moved] = stops.splice(fromIndex, 1);
    stops.splice(toIndex, 0, moved);

    const retimed = recalculateStopTimeline(stops, day.dayIndex);
    return {
      ...day,
      stops: retimed,
      googleMapsRouteUrl: generateGoogleMapsRouteUrl(
        retimed.map((s) => ({ lat: s.spot.lat, lng: s.spot.lng }))
      ),
    };
  });

  return finalizeMutatedPlan(plan, newDays, holidays);
}

/**
 * (c) 一鍵切換當日室內雨備（或還原室外景點），並即時重算預算與抓錯
 */
export function toggleRainBackup(
  plan: TripPlanResult,
  dayIndex: number,
  useBackup: boolean,
  holidays: HolidayItem[] = defaultHolidays
): TripPlanResult {
  const newDays = plan.days.map((day) => {
    if (day.dayIndex !== dayIndex) return day;

    const toggled = day.stops.map((stop) => {
      if (useBackup && !stop.isUsingBackup && stop.backupSpot) {
        return {
          ...stop,
          spot: stop.backupSpot,
          backupSpot: stop.spot,
          isUsingBackup: true,
          googleMapsUrl: generateGoogleMapsUrl(stop.backupSpot.lat, stop.backupSpot.lng),
        };
      }
      if (!useBackup && stop.isUsingBackup && stop.backupSpot) {
        return {
          ...stop,
          spot: stop.backupSpot,
          backupSpot: stop.spot,
          isUsingBackup: false,
          googleMapsUrl: generateGoogleMapsUrl(stop.backupSpot.lat, stop.backupSpot.lng),
        };
      }
      return stop;
    });

    const retimed = recalculateStopTimeline(toggled, day.dayIndex);
    return {
      ...day,
      stops: retimed,
      googleMapsRouteUrl: generateGoogleMapsRouteUrl(
        retimed.map((s) => ({ lat: s.spot.lat, lng: s.spot.lng }))
      ),
    };
  });

  return finalizeMutatedPlan(plan, newDays, holidays);
}
