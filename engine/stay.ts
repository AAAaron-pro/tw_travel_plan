import {
  regionOfDay,
  stayOfDay,
  type CuratedSpot,
  type DayPlan,
  type DayStop,
  type LodgingPlace,
  type Stay,
  type TripPlanResult,
} from '../schema/trip';
import { finalizePlan, mergePreservingRoundtripLegs } from './mutations';
import { isOpenAt, openPeriodsOn } from './openHours';
import {
  alignToHours,
  buildGoogleMapsPlaceUrl,
  buildGoogleMapsRouteUrl,
  CHAIN_RE,
  distanceKm,
  estimateLocalLeg,
  localTransport,
  estimateShuttleMinutes,
  firstStopStart,
  hhMmToMinutes,
  isInSeason,
  isNightMarket,
  islandKey,
  mealWaitsFor,
  minutesToHhMm,
  orderByShortestRoute,
  recalculateDaySchedule,
  staySpot,
} from './planner';
import { arrivalHubs } from './pricing';

// 省不到這麼多車程就不動使用者看過的順序
const MIN_REORDER_SAVING_MIN = 15;
const BREAKFAST_KM = 2;
const BREAKFAST_STAY_MIN = 40;
const BREAKFAST_AT = 8 * 60;
const [EARLIEST_BREAKFAST, LATEST_BREAKFAST] = [7 * 60, 9 * 60 + 30];
const BREAKFAST_RE = /早餐|早點|豆漿|飯糰|燒餅|蛋餅/;
const DRINKING_RE = /酒/;
const BREAKFAST_ID = '-breakfast-';

const isTransferDay = (day: DayPlan) => Boolean(day.legs[0]?.discountNotes.some((n) => n.startsWith('跨縣市移動')));

/** 換掉一天的景點順序或開始時間，去回程留著 */
function reschedule(plan: TripPlanResult, dayIdx: number, day: DayPlan, stops: DayStop[], start: string): DayPlan {
  const scheduled = recalculateDaySchedule(
    stops, localTransport(plan.input), start, day.seaRisk, mealWaitsFor(plan.input, day.skipMealWaits), day.weekday,
  );
  return {
    ...day,
    ...scheduled,
    legs: mergePreservingRoundtripLegs(day, dayIdx, plan.days.length, scheduled.stops, scheduled.legs),
  };
}

interface DayEnds {
  /** 早上從哪出發；第 1 天沒有 */
  from?: CuratedSpot;
  /** 出發點換了，幾點開始要重算 */
  isFromChanged: boolean;
  canReorder: boolean;
}

/** 出發點或當晚住處換了：重算幾點開始；能少跑很多路才換順序 */
function replanDay(plan: TripPlanResult, dayIdx: number, day: DayPlan, { from, isFromChanged, canReorder }: DayEnds): DayPlan {
  // 早餐是照舊住處挑的，換住處就拿掉
  const stops = isFromChanged ? day.stops.filter((s) => !s.stopId.includes(BREAKFAST_ID)) : day.stops;
  if (stops.length === 0 || isTransferDay(day)) return day;
  const { input } = plan;
  const [first, ...others] = stops;
  const breakfast = first.stopId.includes(BREAKFAST_ID) ? first : undefined;
  const startOf = (list: DayStop[]) =>
    from && !breakfast
      ? firstStopStart(from, list.map((s) => s.spot), input, day.weekday, day.skipMealWaits)
      : day.stops[0].startTime;
  const current = isFromChanged ? reschedule(plan, dayIdx, day, stops, startOf(stops)) : day;
  const movable = breakfast ? others : stops;
  if (!canReorder || movable.length < 2) return current;

  const isLastDay = dayIdx === plan.days.length - 1;
  const region = stops[0].spot.region;
  const names = new Set(stops.map((s) => s.spot.name));
  const [outbound, inbound] = [day.legs[0], day.legs.at(-1)];
  const morning = breakfast?.spot ?? from;
  const starts = morning
    ? [morning]
    : dayIdx === 0 && outbound && !names.has(outbound.from)
      ? arrivalHubs(outbound.mode, region)
      : [];
  const tonight = stayOfDay(input, day.dayIndex);
  const ends = tonight
    ? [staySpot(tonight)]
    : isLastDay && inbound && !names.has(inbound.to)
      ? arrivalHubs(inbound.mode, region)
      : [];
  const shortest = orderByShortestRoute(movable.map((s) => s.spot), starts, ends);
  const marketLast = [...shortest.filter((s) => !isNightMarket(s)), ...shortest.filter(isNightMarket)];
  const route = alignToHours(marketLast, current.stops[breakfast ? 1 : 0].startTime, input, starts, ends, day.weekday);
  const reordered = [
    ...(breakfast ? [breakfast] : []),
    ...route.map((spot) => movable.find((s) => s.spot.id === spot.id)!),
  ];
  const next = reschedule(plan, dayIdx, day, reordered, startOf(reordered));

  const travelMinutes = (d: DayPlan) => {
    const points = d.stops.map((s) => s.spot);
    return (
      estimateShuttleMinutes(breakfast ? [] : starts, points[0], localTransport(input)) +
      points.slice(1).reduce((sum, p, i) => sum + estimateLocalLeg(points[i], p, localTransport(input)).minutes, 0) +
      estimateShuttleMinutes(ends, points.at(-1), localTransport(input))
    );
  };
  const closed = (d: DayPlan) =>
    d.stops.filter((s) => !isOpenAt(s.spot, hhMmToMinutes(s.startTime), day.weekday)).length;
  const isBetter =
    travelMinutes(current) - travelMinutes(next) >= MIN_REORDER_SAVING_MIN &&
    closed(next) <= closed(current) &&
    // 最後一天要趕車，不能比原本晚結束
    (!isLastDay || next.stops.at(-1)!.endTime <= current.stops.at(-1)!.endTime);
  return isBetter ? next : current;
}

export type StayPlace = Pick<LodgingPlace, 'name' | 'city' | 'town' | 'lat' | 'lng'>;

/**
 * 選定（或取消）指定那幾晚的住處，其他晚不動，所以每晚都能住不同間。
 * 當天走到新住處、隔天從新住處出發，順序、時間、交通和車資跟著重算。
 */
export function setStay(plan: TripPlanResult, nights: number[], place: StayPlace | null): TripPlanResult {
  const kept = (plan.input.stays ?? []).filter((s) => !nights.includes(s.dayIndex));
  const added = place
    ? nights.map((night): Stay => ({
        dayIndex: night, region: regionOfDay(plan.input, night),
        name: place.name, city: place.city, town: place.town, lat: place.lat, lng: place.lng,
      }))
    : [];
  const stays = [...kept, ...added].sort((a, b) => a.dayIndex - b.dayIndex);
  const { stays: _old, ...rest } = plan.input;
  const next: TripPlanResult = { ...plan, input: stays.length > 0 ? { ...rest, stays } : rest };
  const days = [...next.days];
  next.days.forEach((planned, i) => {
    // 路線連結可能還帶著舊住處，先還原，有住處的由 finalizePlan 補回去
    const day = { ...planned, googleMapsRouteUrl: buildGoogleMapsRouteUrl(planned.stops) };
    const isFromChanged = nights.includes(day.dayIndex - 1);
    const isEndChanged = nights.includes(day.dayIndex);
    const lastNight = stayOfDay(next.input, day.dayIndex - 1);
    // 前一天可能剛換過順序，要看換完的最後一站
    const from = lastNight ? staySpot(lastNight) : days[i - 1]?.stops.at(-1)?.spot;
    days[i] =
      isFromChanged || isEndChanged
        ? replanDay(next, i, day, {
            from,
            isFromChanged,
            canReorder: Boolean((isFromChanged && lastNight) || (isEndChanged && stayOfDay(next.input, day.dayIndex))),
          })
        : day;
  });
  return finalizePlan(next, days, undefined, plan.days);
}

/** 接下來連續幾晚還沒選、又在同一區同一座島，可以一起住 */
export function nightsToExtend(plan: TripPlanResult, dayIndex: number): number[] {
  const stay = stayOfDay(plan.input, dayIndex);
  if (!stay) return [];
  const nights: number[] = [];
  for (const day of plan.days.slice(dayIndex, -1)) {
    const last = day.stops.at(-1)?.spot;
    const isSameIsland = !last || islandKey(last) === islandKey(staySpot(stay));
    if (stayOfDay(plan.input, day.dayIndex) || regionOfDay(plan.input, day.dayIndex) !== stay.region || !isSameIsland) break;
    nights.push(day.dayIndex);
  }
  return nights;
}

/** 這一晚前後連住同一間的那幾晚，查房價要一起查 */
export function bookedNights(plan: TripPlanResult, dayIndex: number): number[] {
  const stay = stayOfDay(plan.input, dayIndex);
  const isSame = (night: number) => {
    const other = stayOfDay(plan.input, night);
    return stay !== undefined && other?.name === stay.name && other.town === stay.town;
  };
  if (!stay) return [];
  let [first, last] = [dayIndex, dayIndex];
  while (isSame(first - 1)) first -= 1;
  while (isSame(last + 1)) last += 1;
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

/** 前一晚選了住處，而且早上還沒排吃的，才需要找早餐 */
export function breakfastHome(plan: TripPlanResult, dayIndex: number): Stay | undefined {
  const day = plan.days.find((d) => d.dayIndex === dayIndex);
  const first = day?.stops[0];
  if (!day || !first || isTransferDay(day) || first.stopId.includes(BREAKFAST_ID)) return undefined;
  if (first.spot.category === 'food' && first.startTime < '10:00') return undefined;
  return stayOfDay(plan.input, dayIndex - 1);
}

export interface BreakfastPick {
  spot: CuratedSpot;
  distanceKm: number;
  /** 有登記營業時間，而且早上 8 點開著 */
  isKnownOpen: boolean;
}

/** 住處附近早上吃得到的店；營業時間沒登記的，只留名稱或分類就是早餐店的 */
export function pickBreakfast(plan: TripPlanResult, dayIndex: number, spots: CuratedSpot[], limit = 3): BreakfastPick[] {
  const day = plan.days.find((d) => d.dayIndex === dayIndex);
  const stay = breakfastHome(plan, dayIndex);
  if (!day || !stay) return [];
  const home = staySpot(stay);
  const used = new Set(plan.days.flatMap((d) => d.stops.flatMap((s) => [s.spot.id, s.backupSpot?.id])));
  const isBreakfastShop = (s: CuratedSpot) => BREAKFAST_RE.test(s.name) || s.style === '早餐老店';
  return spots
    .filter(
      (s) =>
        s.region === stay.region && s.category === 'food' && !used.has(s.id) &&
        !isNightMarket(s) && !CHAIN_RE.test(s.name) && !DRINKING_RE.test(`${s.name}${s.style ?? ''}`) &&
        !s.closedDays.includes(day.weekday) && isInSeason(s, day.date) !== false &&
        distanceKm(home, s) <= BREAKFAST_KM && islandKey(s) === islandKey(home),
    )
    .map((spot) => ({
      spot,
      distanceKm: distanceKm(home, spot),
      isKnownOpen: Boolean(
        openPeriodsOn(spot, day.weekday)?.some((p) => p.start <= BREAKFAST_AT && p.end >= BREAKFAST_AT + BREAKFAST_STAY_MIN),
      ),
    }))
    .filter((p) => p.isKnownOpen || (!p.spot.openHours && isBreakfastShop(p.spot)))
    .sort(
      (a, b) =>
        Number(isBreakfastShop(b.spot)) - Number(isBreakfastShop(a.spot)) ||
        Number(b.isKnownOpen) - Number(a.isKnownOpen) ||
        a.distanceKm - b.distanceKm,
    )
    .slice(0, limit);
}

/** 把早餐排在第一站，抓好時間讓後面的行程盡量不用延後 */
export function addBreakfast(plan: TripPlanResult, dayIndex: number, spot: CuratedSpot): TripPlanResult {
  const day = plan.days.find((d) => d.dayIndex === dayIndex);
  const first = day?.stops[0];
  if (!day || !first || plan.days.some((d) => d.stops.some((s) => s.spot.id === spot.id))) return plan;
  const stayMinutes = Math.min(spot.stayMinutes, BREAKFAST_STAY_MIN);
  const { minutes } = estimateLocalLeg(spot, first.spot, localTransport(plan.input));
  const latest = hhMmToMinutes(first.startTime) - minutes - stayMinutes;
  const start = Math.max(EARLIEST_BREAKFAST, Math.min(latest, LATEST_BREAKFAST));
  const opensAt = openPeriodsOn(spot, day.weekday)?.find((p) => p.end > start)?.start ?? 0;
  const stop: DayStop = {
    stopId: `d${dayIndex}${BREAKFAST_ID}${spot.id}`,
    spot: { ...spot, stayMinutes },
    startTime: '08:00',
    endTime: '09:00',
    isUsingBackup: false,
    googleMapsUrl: buildGoogleMapsPlaceUrl(spot),
  };
  const edited = reschedule(plan, plan.days.indexOf(day), day, [stop, ...day.stops], minutesToHhMm(Math.max(start, opensAt)));
  return finalizePlan(plan, plan.days.map((d) => (d === day ? edited : d)));
}
