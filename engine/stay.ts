import {
  stayOfDay,
  type CuratedSpot,
  type DayPlan,
  type DayStop,
  type LodgingPlace,
  type RegionCode,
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

// 連住好幾晚時，離那天最後一站在這個距離內就沿用同一間
const SAME_STAY_KM = 15;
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
const isSamePlace = (a: Stay | undefined, b: Stay | undefined) => a?.name === b?.name && a?.town === b?.town;

/** 換掉一天的景點順序或開始時間，去回程留著 */
function reschedule(plan: TripPlanResult, dayIdx: number, day: DayPlan, stops: DayStop[], start: string): DayPlan {
  const scheduled = recalculateDaySchedule(
    stops, plan.input.preferredTransport, start, day.seaRisk, mealWaitsFor(plan.input, day.skipMealWaits), day.weekday,
  );
  return {
    ...day,
    ...scheduled,
    legs: mergePreservingRoundtripLegs(day, dayIdx, plan.days.length, scheduled.stops, scheduled.legs),
  };
}

/** 隔天從新的地方出發：重算幾點開始；能少跑很多路才換順序 */
function startDayFrom(plan: TripPlanResult, dayIdx: number, day: DayPlan, from: CuratedSpot, canReorder: boolean): DayPlan {
  // 早餐是照舊住處挑的，換住處就拿掉
  const stops = day.stops.filter((s) => !s.stopId.includes(BREAKFAST_ID));
  if (stops.length === 0 || isTransferDay(day)) return day;
  const { input } = plan;
  const startOf = (list: DayStop[]) =>
    firstStopStart(from, list.map((s) => s.spot), input, day.weekday, day.skipMealWaits);
  const current = reschedule(plan, dayIdx, day, stops, startOf(stops));
  if (!canReorder || stops.length < 2) return current;

  const isLastDay = dayIdx === plan.days.length - 1;
  const backLeg = isLastDay ? day.legs.at(-1) : undefined;
  const tonight = stayOfDay(input, day.dayIndex);
  const ends = tonight
    ? [staySpot(tonight)]
    : backLeg && !stops.some((s) => s.spot.name === backLeg.to)
      ? arrivalHubs(backLeg.mode, stops[0].spot.region)
      : [];
  const shortest = orderByShortestRoute(stops.map((s) => s.spot), [from], ends);
  const marketLast = [...shortest.filter((s) => !isNightMarket(s)), ...shortest.filter(isNightMarket)];
  const route = alignToHours(marketLast, current.stops[0].startTime, input, [from], ends, day.weekday);
  const reordered = route.map((spot) => stops.find((s) => s.spot.id === spot.id)!);
  const next = reschedule(plan, dayIdx, day, reordered, startOf(reordered));

  const travelMinutes = (d: DayPlan) => {
    const points = [from, ...d.stops.map((s) => s.spot)];
    return (
      points.slice(1).reduce((sum, p, i) => sum + estimateLocalLeg(points[i], p, input.preferredTransport).minutes, 0) +
      estimateShuttleMinutes(ends, points.at(-1), input.preferredTransport)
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

/**
 * 選定（或取消）某一晚的住處。後面幾晚原本住同一間、或還沒選而且不遠，就一起套用；
 * 隔天改從住處出發，時間、交通和車資跟著重算。
 */
export function setStay(
  plan: TripPlanResult,
  dayIndex: number,
  region: RegionCode,
  place: Pick<LodgingPlace, 'name' | 'city' | 'town' | 'lat' | 'lng'> | null,
): TripPlanResult {
  const previous = stayOfDay(plan.input, dayIndex);
  const nights = [dayIndex];
  for (const day of plan.days.slice(dayIndex, -1)) {
    const booked = stayOfDay(plan.input, day.dayIndex);
    const last = day.stops.at(-1)?.spot;
    const isSameRegion = last?.region === region;
    const isNear =
      !place ||
      (last !== undefined &&
        distanceKm(place, last) <= SAME_STAY_KM &&
        islandKey(last) === islandKey({ region, area: place.town, lat: place.lat, lng: place.lng }));
    const follows = booked ? isSamePlace(booked, previous) : place !== null;
    if (!isSameRegion || !isNear || !follows) break;
    nights.push(day.dayIndex);
  }
  const kept = (plan.input.stays ?? []).filter((s) => !nights.includes(s.dayIndex));
  const added = place
    ? nights.map((night): Stay => ({
        dayIndex: night, region, name: place.name, city: place.city, town: place.town, lat: place.lat, lng: place.lng,
      }))
    : [];
  const stays = [...kept, ...added].sort((a, b) => a.dayIndex - b.dayIndex);
  const { stays: _old, ...rest } = plan.input;
  const next: TripPlanResult = { ...plan, input: stays.length > 0 ? { ...rest, stays } : rest };
  const days = next.days.map((planned, i) => {
    // 路線連結可能還帶著舊住處，先還原，有住處的由 finalizePlan 補回去
    const day = { ...planned, googleMapsRouteUrl: buildGoogleMapsRouteUrl(planned.stops) };
    if (!nights.includes(day.dayIndex - 1)) return day;
    const stay = stayOfDay(next.input, day.dayIndex - 1);
    const from = stay ? staySpot(stay) : next.days[i - 1]?.stops.at(-1)?.spot;
    return from ? startDayFrom(next, i, day, from, stay !== undefined) : day;
  });
  return finalizePlan(next, days, undefined, plan.days);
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
  const stay = stayOfDay(plan.input, dayIndex - 1);
  const first = day?.stops[0];
  if (!day || !stay || !first || isTransferDay(day) || first.stopId.includes(BREAKFAST_ID)) return [];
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
  const { minutes } = estimateLocalLeg(spot, first.spot, plan.input.preferredTransport);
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
