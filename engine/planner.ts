import curatedRoutes from '../data/curated/routes.json';
﻿import {
  type CuratedSpot,
  type DayPlan,
  type DayStop,
  type SeaRiskLevel,
  type TransportLeg,
  type TransportPreference,
  type TripInput,
} from '../schema/trip';
import { type HolidayMap } from './pricing';

export type SeaRiskInput = {
  level: SeaRiskLevel;
  waveHeightM?: number;
  warning?: string;
};

const MAX_DAY_MINUTES = 23 * 60 + 59;

function toUtcDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function formatUtcDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function minutesToHhMm(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(MAX_DAY_MINUTES, Math.round(totalMinutes)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function hhMmToMinutes(hhMm: string): number {
  const [h, m] = hhMm.split(':').map(Number);
  return h * 60 + m;
}

export function buildGoogleMapsRouteUrl(stops: DayStop[]): string {
  if (stops.length === 0) {
    return 'https://www.google.com/maps/dir/?api=1&destination=Taiwan';
  }
  const dest = `${stops[stops.length - 1].spot.lat},${stops[stops.length - 1].spot.lng}`;
  const waypoints = stops
    .slice(0, -1)
    .map((s) => `${s.spot.lat},${s.spot.lng}`)
    .join('|');
  const wpParam = waypoints ? `&waypoints=${encodeURIComponent(waypoints)}` : '';
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}${wpParam}`;
}

export function recalculateDaySchedule(
  stops: DayStop[],
  preferredTransport: TransportPreference[],
  startHhMm = '09:00',
  seaRisk?: SeaRiskInput,
): { stops: DayStop[]; legs: TransportLeg[]; googleMapsRouteUrl: string } {
  const safeMode: TransportPreference =
    preferredTransport.find((m) => m !== 'scooter') ??
    preferredTransport[0] ??
    'rental_car';

  let cursorMin = Math.min(MAX_DAY_MINUTES, hhMmToMinutes(startHhMm));
  const updatedStops: DayStop[] = [];
  const legs: TransportLeg[] = [];

  stops.forEach((stop, idx) => {
    if (idx > 0) {
      const prev = updatedStops[idx - 1];
      const depTime = minutesToHhMm(cursorMin);
      const remainingBeforeArrival = Math.max(0, MAX_DAY_MINUTES - cursorMin);
      const travelMin = Math.min(25, remainingBeforeArrival);
      cursorMin = Math.min(MAX_DAY_MINUTES, cursorMin + travelMin);
      const arrTime = minutesToHhMm(cursorMin);

      legs.push({
        mode: safeMode,
        from: prev.spot.name,
        to: stop.spot.name,
        departureTime: depTime,
        arrivalTime: arrTime,
        estimatedMinutes: Math.max(1, travelMin),
        source: 'distance_estimate',
        groupTotalFareTwd: 0,
        discountNotes: [],
        seaRisk,
      });
    }

    const startTime = minutesToHhMm(cursorMin);
    const remainingForStay = Math.max(1, MAX_DAY_MINUTES - cursorMin);
    const stayMin = Math.min(
      Math.max(15, stop.spot.stayMinutes),
      remainingForStay,
    );
    cursorMin = Math.min(MAX_DAY_MINUTES, cursorMin + stayMin);
    const endTime = minutesToHhMm(cursorMin);

    updatedStops.push({
      ...stop,
      startTime,
      endTime,
      googleMapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${stop.spot.lat},${stop.spot.lng}`)}`,
    });
  });

  return {
    stops: updatedStops,
    legs,
    googleMapsRouteUrl: buildGoogleMapsRouteUrl(updatedStops),
  };
}

function shiftHhMm(hhmm: string | undefined, deltaMinutes: number, fallback: string): string {
  const base = hhmm && /^\d{2}:\d{2}$/.test(hhmm) ? hhmm : fallback;
  const [h, m] = base.split(":").map(Number);
  const total = Math.max(0, Math.min(23 * 60 + 59, h * 60 + m + deltaMinutes));
  const nh = String(Math.floor(total / 60)).padStart(2, "0");
  const nm = String(total % 60).padStart(2, "0");
  return `${nh}:${nm}`;
}

export function buildDayPlans(
  input: TripInput,
  spots: CuratedSpot[],
  seaCondition?: SeaRiskInput,
  holidays?: HolidayMap,
): DayPlan[] {
  const hasVulnerableTraveler =
    input.group.senior65Plus > 0 ||
    input.group.child3To12 > 0 ||
    input.group.infantUnder3 > 0;

  const maxStopsPerDay =
    hasVulnerableTraveler || input.pace === 'relaxed'
      ? 3
      : input.pace === 'packed'
        ? 5
        : 4;

  // 嚴格限定目的地所屬景點，避免跨縣市混入其他區域
  const regionSpots = spots.filter((s) => s.region === input.destination);
  const basePool = regionSpots;

  const plans: DayPlan[] = [];
  const baseDate = toUtcDate(input.startDate);

  for (let dayIdx = 0; dayIdx < input.days; dayIdx++) {
    const curDate = new Date(baseDate.getTime() + dayIdx * 86400000);
    const dateStr = formatUtcDate(curDate);
    const weekday = curDate.getUTCDay();
    const holidayInfo = holidays?.[dateStr];
    const isHolidayOrWeekend = Boolean(
      holidayInfo?.isHoliday ||
        holidayInfo?.isWeekend ||
        weekday === 0 ||
        weekday === 6,
    );

    const openSpots = basePool.filter((s) => !s.closedDays.includes(weekday));
    const candidatePool = openSpots.length > 0 ? openSpots : basePool;

    const orderedPool =
      input.avoidRainOutdoor || seaCondition?.level === 'red'
        ? [...candidatePool].sort((a, b) => Number(b.isIndoor) - Number(a.isIndoor))
        : candidatePool;

    const selectedSpots: CuratedSpot[] = [];
    for (let i = 0; i < Math.min(maxStopsPerDay, orderedPool.length); i++) {
      selectedSpots.push(orderedPool[(dayIdx + i) % orderedPool.length]);
    }

    const rawStops: DayStop[] = selectedSpots.map((spot, sIdx) => ({
      stopId: `d${dayIdx + 1}-s${sIdx + 1}-${spot.id}`,
      spot,
      startTime: '09:00',
      endTime: '10:00',
      isUsingBackup: Boolean(input.avoidRainOutdoor && spot.isIndoor),
      googleMapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${spot.lat},${spot.lng}`)}`,
    }));

    const scheduled = recalculateDaySchedule(
      rawStops,
      input.preferredTransport,
      '09:00',
      seaCondition,
    );

    plans.push({
      dayIndex: dayIdx + 1,
      date: dateStr,
      weekday,
      isHolidayOrWeekend,
      seaRisk: seaCondition,
      legs: (() => {
        const hub = (curatedRoutes.originHubs as Record<string, { label?: string; airport?: string } | undefined>)[input.origin];
        const hubLabel = hub?.label || input.origin;
        const outMode = scheduled.legs[0]?.mode ?? input.preferredTransport.find((m) => m !== "scooter") ?? "tra";
        const firstStopStart = scheduled.stops[0]?.startTime;
          const outArrival = shiftHhMm(firstStopStart, -15, "09:30");
          const outDeparture = shiftHhMm(outArrival, -(outMode === "domestic_air" ? 90 : 120), "07:30");
          const outLeg: TransportLeg = {
            mode: outMode,
            from: hubLabel,
            to: scheduled.stops[0]?.spot.name || input.destination,
            departureTime: outDeparture,
            arrivalTime: outArrival,
          estimatedMinutes: outMode === "domestic_air" ? 90 : 120,
          source: "tdx_static",
          groupTotalFareTwd: 0,
          discountNotes: ["roundtrip_leg"],
        };
        const lastStopEnd = scheduled.stops[scheduled.stops.length - 1]?.endTime;
          const backDeparture = shiftHhMm(lastStopEnd, 15, "17:30");
          const backArrival = shiftHhMm(backDeparture, outMode === "domestic_air" ? 90 : 120, "19:30");
          const backLeg: TransportLeg = {
            mode: outMode,
            from: scheduled.stops[scheduled.stops.length - 1]?.spot.name || input.destination,
            to: hubLabel,
            departureTime: backDeparture,
            arrivalTime: backArrival,
          estimatedMinutes: outMode === "domestic_air" ? 90 : 120,
          source: "tdx_static",
          groupTotalFareTwd: 0,
          discountNotes: ["roundtrip_leg"],
        };
        const withOut = dayIdx === 0 ? [outLeg, ...scheduled.legs] : scheduled.legs;
        return dayIdx === input.days - 1 ? [...withOut, backLeg] : withOut;
      })(),
      stops: scheduled.stops,
      googleMapsRouteUrl: scheduled.googleMapsRouteUrl,
    });
  }

  return plans;
}

