import curatedRoutes from '../data/curated/routes.json';
import {
  type CuratedSpot,
  type DayPlan,
  type DayStop,
  type MustVisitRef,
  type SeaRiskLevel,
  type SpotTag,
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

export type MustVisitInput = MustVisitRef | CuratedSpot | string;

export type PlanScheduleOptions = {
  mustVisit?: MustVisitInput[];
  preferredTags?: SpotTag[];
  preferFreeSideSpots?: boolean;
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

function resolveMustVisitSpots(
  rawMustVisit: MustVisitInput[] | undefined,
  allSpots: CuratedSpot[],
  destination: TripInput['destination'],
): CuratedSpot[] {
  if (!rawMustVisit || rawMustVisit.length === 0) return [];

  const byId = new Map<string, CuratedSpot>();
  for (const s of allSpots) {
    if (s.region === destination && !byId.has(s.id)) {
      byId.set(s.id, s);
    }
  }

  const result: CuratedSpot[] = [];
  for (const item of rawMustVisit) {
    if (result.length >= 3) break;

    if (typeof item === 'string') {
      const found = byId.get(item);
      if (found && !result.some((r) => r.id === found.id)) {
        result.push(found);
      }
      continue;
    }

    if ('kind' in item) {
      if (item.kind === 'library') {
        const found = byId.get(item.spotId);
        if (found && !result.some((r) => r.id === found.id)) {
          result.push(found);
        }
      } else if (
        item.kind === 'external' &&
        item.spot.region === destination &&
        !result.some((r) => r.id === item.spot.id)
      ) {
        result.push(item.spot);
      }
      continue;
    }

    if (item.region === destination && !result.some((r) => r.id === item.id)) {
      result.push(item);
    }
  }

  return result;
}

function scoreSpotForFill(
  spot: CuratedSpot,
  preferredTags: SpotTag[],
  preferFreeSideSpots: boolean,
): number {
  let score = 0;
  const tags = (spot as CuratedSpot & { tags?: SpotTag[] }).tags ?? [];
  for (const tag of preferredTags) {
    if (tags.includes(tag)) score += 10;
  }
  if (preferFreeSideSpots) {
    if (spot.estimatedCostTwd === 0) score += 8;
    else if (spot.estimatedCostTwd <= 150) score += 5;
    else score -= 4;
  }
  return score;
}

export function buildDayPlans(
  input: TripInput,
  spots: CuratedSpot[],
  seaCondition?: SeaRiskInput,
  holidays?: HolidayMap,
  options: PlanScheduleOptions = {},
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

  const mustVisitInput = options.mustVisit ?? input.mustVisit;
  const preferredTags = options.preferredTags ?? input.preferredTags ?? [];
  const preferFreeSideSpots = options.preferFreeSideSpots ?? false;

  const lockedMustVisits = resolveMustVisitSpots(
    mustVisitInput,
    spots,
    input.destination,
  );
  const lockedIds = new Set(lockedMustVisits.map((s) => s.id));
  const usedIds = new Set(lockedIds);

  const dayMeta = Array.from({ length: input.days }, (_, dayIdx) => {
    const curDate = toUtcDate(addDaysIsoSafe(input.startDate, dayIdx));
    const dateStr = formatUtcDate(curDate);
    const weekday = curDate.getUTCDay();
    const holidayInfo = holidays?.[dateStr];
    const isHolidayOrWeekend = Boolean(
      holidayInfo?.isHoliday ||
        holidayInfo?.isWeekend ||
        weekday === 0 ||
        weekday === 6,
    );
    return { dayIdx, dateStr, weekday, isHolidayOrWeekend };
  });

  const dayBuckets: CuratedSpot[][] = Array.from({ length: input.days }, () => []);

  // 1. 先分配鎖定的必去點到不同天（優先避開當日 closedDays，仍不剔除）
  lockedMustVisits.forEach((spot, idx) => {
    let chosenDay = idx % input.days;
    for (let offset = 0; offset < input.days; offset++) {
      const candidate = (idx + offset) % input.days;
      if (!spot.closedDays.includes(dayMeta[candidate].weekday)) {
        chosenDay = candidate;
        break;
      }
    }
    dayBuckets[chosenDay].push(spot);
  });

  // 2. 各日剩餘空檔依當日營業狀態、雨備／海象與 preferredTags 排序補齊
  for (const meta of dayMeta) {
    const { dayIdx, weekday } = meta;
    const targetCount = Math.min(maxStopsPerDay, basePool.length);
    if (targetCount === 0) continue;

    const openSpots = basePool.filter((s) => !s.closedDays.includes(weekday));
    const unlockedOpen = openSpots.filter((s) => !lockedIds.has(s.id));
    const unlockedAll = basePool.filter((s) => !lockedIds.has(s.id));
    const candidatePool =
      unlockedOpen.length > 0
        ? unlockedOpen
        : unlockedAll.length > 0
          ? unlockedAll
          : openSpots.length > 0
            ? openSpots
            : basePool;

    const orderedPool = [...candidatePool].sort((a, b) => {
      if (input.avoidRainOutdoor || seaCondition?.level === 'red') {
        const indoorDiff = Number(b.isIndoor) - Number(a.isIndoor);
        if (indoorDiff !== 0) return indoorDiff;
      }
      const scoreDiff =
        scoreSpotForFill(b, preferredTags, preferFreeSideSpots) -
        scoreSpotForFill(a, preferredTags, preferFreeSideSpots);
      if (scoreDiff !== 0) return scoreDiff;
      // 同分時精選景點（curated）優先於其他來源，避免 id 字典序（如 gov- < tn-）擠掉手工精選
      const sourceDiff = Number(b.source === 'curated') - Number(a.source === 'curated');
      if (sourceDiff !== 0) return sourceDiff;
      return a.id.localeCompare(b.id);
    });

    // 跨天不重複（#25）：先排整趟還沒用過的點；不夠就少排，不重複湊數
    const inDay = (s: CuratedSpot) => dayBuckets[dayIdx].some((b) => b.id === s.id);
    for (const candidate of orderedPool) {
      if (dayBuckets[dayIdx].length >= targetCount) break;
      if (!usedIds.has(candidate.id) && !inDay(candidate)) {
        dayBuckets[dayIdx].push(candidate);
        usedIds.add(candidate.id);
      }
    }
    // 整趟景點用完、這天一站都沒有時，才回頭借用，優先避開前一天排過的點
    if (dayBuckets[dayIdx].length === 0) {
      const yesterday = new Set((dayBuckets[dayIdx - 1] ?? []).map((s) => s.id));
      const reuse = [
        ...orderedPool.filter((s) => !yesterday.has(s.id)),
        ...orderedPool.filter((s) => yesterday.has(s.id)),
      ];
      dayBuckets[dayIdx].push(...reuse.slice(0, Math.min(2, targetCount)));
    }
  }

  return dayMeta.map((meta) => {
    const bucket = dayBuckets[meta.dayIdx];
    const rawStops: DayStop[] = bucket.map((spot, sIdx) => ({
      stopId: `d${meta.dayIdx + 1}-s${sIdx + 1}-${spot.id}`,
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

    return {
      dayIndex: meta.dayIdx + 1,
      date: meta.dateStr,
      weekday: meta.weekday,
      isHolidayOrWeekend: meta.isHolidayOrWeekend,
      seaRisk: seaCondition,
      legs: ((dayIdx) => {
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
      })(meta.dayIdx),
      stops: scheduled.stops,
      googleMapsRouteUrl: scheduled.googleMapsRouteUrl,
    };
  });
}

function addDaysIsoSafe(dateStr: string, offsetDays: number): string {
  const dt = toUtcDate(dateStr);
  dt.setUTCDate(dt.getUTCDate() + offsetDays);
  return formatUtcDate(dt);
}

