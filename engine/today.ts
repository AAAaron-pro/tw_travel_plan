import { stayOfDay, type CuratedSpot, type DayPlan, type DayStop, type TransportLeg, type TripPlanResult } from '../schema/trip';
import { finalizePlan, mergePreservingRoundtripLegs } from './mutations';
import { isOpenAt } from './openHours';
import {
  arrivalWaitMinutes,
  estimateLocalLeg,
  estimateShuttleMinutes,
  FERRY_TIMETABLE_NOTE,
  hhMmToMinutes,
  isProperMeal,
  localTransport,
  mealWaitsFor,
  minutesToHhMm,
  recalculateDaySchedule,
  SHUTTLE_NOTE_RE,
  spotPopularityScore,
  staySpot,
} from './planner';
import { arrivalHubs } from './pricing';

const at = hhMmToMinutes;
const clock = minutesToHhMm;

export interface DayProgress {
  /** 到過或正在待的站數 */
  visitedCount: number;
  current?: DayStop;
  next?: DayStop;
  /** 去下一站的那段；沒有下一站時是回程或回住處 */
  leg?: TransportLeg;
  isOnTheWay: boolean;
}

/**
 * 這個時間照行程應該走到哪。
 * shortcut: 只看時間、不看實際位置；要更準再加「到了」按鈕或定位
 */
export function dayProgress(day: DayPlan, nowMin: number): DayProgress {
  const { stops, legs } = day;
  const index = stops.findIndex((s) => at(s.endTime) > nowMin);
  const k = index < 0 ? stops.length : index;
  const current = k < stops.length && at(stops[k].startTime) <= nowMin ? stops[k] : undefined;
  const visitedCount = current ? k + 1 : k;
  const next = stops.at(visitedCount);
  const prev = stops[visitedCount - 1];
  const leg = next
    ? legs.find((l) => l.to === next.spot.name && (!prev || l.from === prev.spot.name))
    : prev && legs.find((l) => l.from === prev.spot.name && !stops.some((s) => s.spot.name === l.to));
  const isOnTheWay = !current && leg?.departureTime !== undefined && at(leg.departureTime) <= nowMin;
  return { visitedCount, current, next, leg, isOnTheWay };
}

export type Situation =
  /** 還沒出門；leaveAt 是幾點可以出門（分鐘） */
  | { kind: 'overslept'; leaveAt: number }
  | { kind: 'late'; minutes: number }
  | { kind: 'tired' }
  | { kind: 'rain' };

export interface RescueOption {
  id: 'keep' | 'shorter' | 'drop' | 'few' | 'indoor' | 'skip_outdoor' | 'finish';
  title: string;
  points: string[];
  plan: TripPlanResult;
}

export interface RescueResult {
  options: RescueOption[];
  /** 不用改行程，或怎麼排都來不及時的說明 */
  message?: string;
}

const SHORTER_RATIO = 0.75;
const MIN_STAY_MIN = 20;
const LATEST_END = 21 * 60 + 30;
// 正餐比原本晚超過這麼久，就不算照走
const MAX_MEAL_SHIFT_MIN = 90;
const BOARDING_BUFFER_MIN = 10;
// 從家裡到車站
const TO_STATION_MIN = 30;
const UNKNOWN_MOVE_MIN = 20;
const MUST_VISIT_VALUE = 1000;
// 正餐排不進去才拿掉
const MEAL_VALUE = 200;
// shortcut: 剩超過這麼多站時，只從前面這幾站挑要不要跳過；一天排到更多站再改演算法
const MAX_CHOICES = 10;

const isTimetabled = (leg: TransportLeg) =>
  Boolean(leg.train) ||
  leg.discountNotes.includes(FERRY_TIMETABLE_NOTE) ||
  ['hsr', 'tra', 'domestic_air', 'ferry'].includes(leg.mode);
const isLongHaul = (leg: TransportLeg) =>
  leg.discountNotes.some((n) => n.includes('去回程') || n.startsWith('跨縣市移動') || n === FERRY_TIMETABLE_NOTE);
const isOutdoor = ({ spot }: DayStop) => !spot.isIndoor && spot.category !== 'food';
const shorter = (stop: DayStop): DayStop => ({
  ...stop,
  spot: {
    ...stop.spot,
    // 吃飯不趕
    stayMinutes: isProperMeal(stop.spot)
      ? stop.spot.stayMinutes
      : Math.min(
          stop.spot.stayMinutes,
          Math.max(MIN_STAY_MIN, Math.round((stop.spot.stayMinutes * SHORTER_RATIO) / 5) * 5),
        ),
  },
});
const legName = (leg: TransportLeg) =>
  leg.train ? `${leg.departureTime} ${leg.train.trainType} ${leg.train.trainNo} 次` : `${leg.departureTime} 的班次`;
export const spanText = (min: number) =>
  min < 60 ? `${min} 分鐘` : `${Math.floor(min / 60)} 小時${min % 60 ? ` ${min % 60} 分` : ''}`;

/** 臨時有狀況時，從現在開始重排當天剩下的站，給兩三個算好的選擇；去過的站和已經買票的回程不動 */
export function rescueDay(
  plan: TripPlanResult,
  dayIndex: number,
  nowMin: number,
  situation: Situation,
): RescueResult {
  const dayIdx = plan.days.findIndex((d) => d.dayIndex === dayIndex);
  const day = plan.days[dayIdx];
  if (!day || day.stops.length === 0) return { options: [], message: '今天沒有排景點。' };

  const { input } = plan;
  const modes = localTransport(input);
  const meals = mealWaitsFor(input, day.skipMealWaits);
  const progress = dayProgress(day, nowMin);
  const overslept = situation.kind === 'overslept';
  const delay = situation.kind === 'late' ? situation.minutes : 0;
  const visitedCount = overslept ? 0 : progress.visitedCount;
  const visited = day.stops.slice(0, visitedCount);
  const rest = day.stops.slice(visitedCount);
  const isOnTheWay = !overslept && progress.isOnTheWay;
  const originalFirst = rest[0] ?? day.stops[0];
  const originalEnd = at(day.stops.at(-1)!.endTime);
  const mustIds = new Set(
    (input.mustVisit ?? []).map((ref) => (ref.kind === 'external' ? ref.spot.id : ref.spotId)),
  );

  // ---- 什麼時候可以往下走 ----
  const last = visited.at(-1);
  const leaveLastAt = last
    ? Math.max(
        nowMin,
        (progress.current ? at(last.endTime) : at(progress.leg?.departureTime ?? last.endTime)) + delay,
      )
    : 0;
  const seen: DayStop[] =
    last && progress.current ? [...visited.slice(0, -1), { ...last, endTime: clock(leaveLastAt) }] : visited;

  const firstLeg = day.legs[0];
  const outbound = !last && firstLeg && isLongHaul(firstLeg) && firstLeg.to === originalFirst.spot.name ? firstLeg : undefined;
  const isOutboundFixed = outbound !== undefined && isTimetabled(outbound) && !outbound.train;
  const lastNight = stayOfDay(input, day.dayIndex - 1);
  const home = lastNight ? staySpot(lastNight) : plan.days[dayIdx - 1]?.stops.at(-1)?.spot;
  const canLeaveAt = overslept
    ? situation.leaveAt
    : Math.max(nowMin, at(firstLeg?.departureTime ?? clock(at(originalFirst.startTime) - UNKNOWN_MOVE_MIN)) + delay);

  const mergeLegs = (stops: DayStop[], legs: TransportLeg[]) =>
    mergePreservingRoundtripLegs(day, dayIdx, plan.days.length, stops, legs);

  /** 還沒到第一站時，第一站最早幾點開始 */
  const startCache = new Map<string, number>();
  const firstStart = (first: DayStop): number => {
    const key = `${first.stopId}|${first.spot.id}`;
    const cached = startCache.get(key);
    if (cached !== undefined) return cached;
    const planned = at(originalFirst.startTime);
    const isSame = first.spot.id === originalFirst.spot.id;
    let start: number;
    if (outbound && (isOnTheWay || isOutboundFixed)) {
      start = planned + delay;
    } else if (outbound) {
      const leave = canLeaveAt + (outbound.train ? TO_STATION_MIN : 0);
      start = Math.max(isSame ? planned : 0, leave + outbound.estimatedMinutes);
      // 往後找到第一班來得及搭的車
      for (; start < LATEST_END; start += 15) {
        const [leg] = mergeLegs([{ ...first, startTime: clock(start), endTime: clock(start + 1) }], []);
        if (at(leg.departureTime ?? '00:00') >= leave) break;
      }
    } else if (isOnTheWay && isSame) {
      start = planned + delay;
    } else {
      const travel = home ? Math.max(5, estimateShuttleMinutes([home], first.spot, modes)) : UNKNOWN_MOVE_MIN;
      start = Math.max(isSame ? planned : 0, canLeaveAt + travel);
    }
    start += arrivalWaitMinutes(first.spot, start, false, false, meals, day.weekday);
    startCache.set(key, start);
    return start;
  };

  const schedule = (stops: DayStop[]) => {
    let from = leaveLastAt;
    if (!last) from = firstStart(stops[0]);
    else if (isOnTheWay && stops[0]?.spot.id === originalFirst.spot.id) {
      // 已經在路上：照原本抵達的時間加上延誤
      from = at(progress.leg!.arrivalTime ?? originalFirst.startTime) + delay -
        estimateLocalLeg(last.spot, stops[0].spot, modes).minutes;
    }
    return recalculateDaySchedule(stops, modes, clock(from), day.seaRisk, meals, day.weekday, seen);
  };

  // ---- 回程車票已經買了，不能錯過 ----
  const lastLeg = day.legs.at(-1);
  const inbound =
    dayIdx === plan.days.length - 1 &&
    lastLeg?.from === day.stops.at(-1)!.spot.name &&
    isLongHaul(lastLeg) &&
    lastLeg.departureTime
      ? lastLeg
      : undefined;
  const ticket = inbound && isTimetabled(inbound) ? inbound : undefined;
  const shuttleBack = (spot: CuratedSpot) => {
    if (!ticket?.discountNotes.some((n) => SHUTTLE_NOTE_RE.test(n))) return 0;
    const hubs = arrivalHubs(ticket.mode, spot.region);
    const own = hubs.filter((h) => h.station === ticket.train?.fromStation);
    return estimateShuttleMinutes(own.length > 0 ? own : hubs, spot, modes);
  };
  const catchesTicket = (stop: DayStop) =>
    !ticket ||
    at(stop.endTime) + shuttleBack(stop.spot) + BOARDING_BUFFER_MIN <= at(ticket.departureTime!) ||
    // 原本就排得這麼緊的，不因為重排才說趕不上
    (stop.spot.id === day.stops.at(-1)!.spot.id && at(stop.endTime) <= originalEnd);

  if (rest.length === 0) {
    const stop = seen.at(-1)!;
    return {
      options: [],
      message:
        ticket && !catchesTicket(stop)
          ? `這樣會趕不上 ${legName(ticket)}，建議 ${clock(at(ticket.departureTime!) - shuttleBack(stop.spot) - BOARDING_BUFFER_MIN)} 前就出發。`
          : '後面沒有要去的站了，不用調整。',
    };
  }

  const originalOf = new Map(day.stops.map((s) => [s.stopId, s]));
  const wasClosed = (s: DayStop) => !isOpenAt(s.spot, at(s.startTime), day.weekday);

  interface Candidate {
    stops: DayStop[];
    dropped: DayStop[];
    end: number;
    cost: number;
  }
  const valueOf = (s: DayStop) =>
    spotPopularityScore(s.spot) + (isProperMeal(s.spot) ? MEAL_VALUE : 0) + (mustIds.has(s.spot.id) ? MUST_VISIT_VALUE : 0);

  /** 照這些站走行不行得通；行不通回傳 undefined */
  const tryStops = (pool: DayStop[], kept: DayStop[]): Candidate | undefined => {
    if (kept.length === 0 && !last) return undefined;
    const { stops } = schedule(kept);
    const fresh = stops.slice(visitedCount);
    const final = stops.at(-1)!;
    const end = at(final.endTime);
    if (!catchesTicket(final)) return undefined;
    if (fresh.length > 0 && end > Math.max(originalEnd, LATEST_END)) return undefined;
    let mealShift = 0;
    for (const stop of fresh) {
      const before = originalOf.get(stop.stopId)!;
      const isSame = before.spot.id === stop.spot.id;
      if (!isOpenAt(isSame ? before.spot : stop.spot, at(stop.startTime), day.weekday) && !(isSame && wasClosed(before))) {
        return undefined;
      }
      if (isSame && isProperMeal(stop.spot)) {
        const shift = Math.abs(at(stop.startTime) - at(before.startTime));
        if (shift > MAX_MEAL_SHIFT_MIN) return undefined;
        mealShift += shift;
      }
    }
    const keptIds = new Set(kept.map((s) => s.stopId));
    const dropped = pool.filter((s) => !keptIds.has(s.stopId));
    return {
      stops: kept,
      dropped,
      end,
      cost:
        dropped.reduce((sum, s) => sum + valueOf(s), 0) + mealShift / 2 + Math.max(0, end - originalEnd) / 3,
    };
  };

  /** 剛好留 size 站時最好的組合；countOf 決定哪些站要算數 */
  const bestOfSize = (pool: DayStop[], size: number, countOf: (s: DayStop) => boolean = () => true): Candidate | undefined => {
    const choices = pool.slice(0, MAX_CHOICES);
    const tail = pool.slice(MAX_CHOICES);
    let best: Candidate | undefined;
    for (let mask = 0; mask < 1 << choices.length; mask++) {
      const kept = [...choices.filter((_, i) => mask & (1 << i)), ...tail];
      if (kept.filter(countOf).length !== size) continue;
      const found = tryStops(pool, kept);
      if (found && (!best || found.cost < best.cost)) best = found;
    }
    return best;
  };
  const dropFewest = (pool: DayStop[], from: number): Candidate | undefined => {
    for (let size = from; size >= 1; size--) {
      const found = bestOfSize(pool, size);
      if (found) return found;
    }
    return undefined;
  };

  /** 把選到的排法寫回整份行程 */
  const apply = (kept: DayStop[]): TripPlanResult => {
    const { stops, legs, googleMapsRouteUrl } = schedule(kept);
    const seenLegs = visited.slice(1).flatMap((s, i) =>
      day.legs.filter((l) => l.from === visited[i].spot.name && l.to === s.spot.name).slice(0, 1),
    );
    const [toNext, ...others] = legs;
    const isSameNext = kept[0]?.spot.id === originalFirst.spot.id;
    const onTheWay =
      last && isOnTheWay && isSameNext && toNext
        ? {
            ...toNext,
            departureTime: progress.leg!.departureTime,
            estimatedMinutes: Math.max(1, at(toNext.arrivalTime!) - at(progress.leg!.departureTime!)),
          }
        : toNext;
    const merged = mergeLegs(stops, [...seenLegs, ...(onTheWay ? [onTheWay, ...others] : others)]);
    if (firstLeg && isLongHaul(firstLeg) && (last || isOnTheWay || isOutboundFixed)) {
      merged[0] = { ...firstLeg, to: stops[0].spot.name };
    }
    if (ticket) {
      const final = stops.at(-1)!.spot;
      merged[merged.length - 1] = {
        ...ticket,
        from: final.name,
        discountNotes: ticket.discountNotes.map((n) =>
          n.replace(SHUTTLE_NOTE_RE, `接駁約 ${shuttleBack(final)} 分鐘（估計）`),
        ),
      };
    }
    const days = plan.days.map((d) => (d === day ? { ...d, stops, legs: merged, googleMapsRouteUrl } : d));
    return finalizePlan(plan, days);
  };

  const options: RescueOption[] = [];
  const seenKeys = new Set<string>();
  const add = (id: RescueOption['id'], title: string, extra: string[], found: Candidate | undefined) => {
    if (!found) return;
    const key = found.stops.map((s) => `${s.spot.id}:${s.spot.stayMinutes}`).join();
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    const next = apply(found.stops);
    const nextDay = next.days[dayIdx];
    const diff = found.end - originalEnd;
    const points = [
      ...extra,
      found.stops.length === 0
        ? progress.current
          ? `${clock(found.end)} 離開${last!.spot.name}就結束`
          : '現在就往回走'
        : `${clock(found.end)} 結束${Math.abs(diff) < 5 ? '，跟原本差不多' : `，比原本${diff > 0 ? '晚' : '早'} ${spanText(Math.abs(diff))}`}`,
    ];
    const meal = nextDay.stops.slice(visitedCount).find((s) => isProperMeal(s.spot));
    if (meal) points.push(`${meal.startTime} 在${meal.spot.name}吃飯`);
    if (outbound?.train && nextDay.legs[0].train?.trainNo !== outbound.train.trainNo) {
      points.push(`去程改搭 ${legName(nextDay.legs[0])}，已經買票的話要先改票`);
    }
    if (ticket) points.push(`趕得上 ${legName(ticket)}`);
    const lostMust = found.dropped.filter((s) => mustIds.has(s.spot.id)).map((s) => s.spot.name);
    if (lostMust.length > 0) points.push(`${lostMust.join('、')}是你說一定要去的，這樣就去不成`);
    options.push({ id, title, points, plan: next });
  };
  const names = (stops: DayStop[]) => stops.map((s) => s.spot.name).join('、');
  /** 名字太多就放到下面說 */
  const without = (stops: DayStop[]): [string, string[]] =>
    stops.length <= 2
      ? [`不去${names(stops)}`, ['其他站待的時間不變']]
      : [`少去 ${stops.length} 站`, [`不去${names(stops)}`]];
  const finish = () => add('finish', '後面的都不去了', [`少去 ${rest.length} 站`], tryStops(rest, []));
  const few = () => {
    // 吃飯不算在兩站裡，排得進去就留著
    const isSight = (s: DayStop) => !isProperMeal(s.spot);
    const sights = rest.filter(isSight);
    const size = Math.max(2, sights.filter((s) => mustIds.has(s.spot.id)).length);
    if (sights.length <= size) return;
    const found = bestOfSize(rest, size, isSight);
    if (found) add('few', `只逛${names(found.stops.filter(isSight))}`, [`少去 ${found.dropped.length} 站，走慢一點`], found);
  };
  const drop = (pool = rest) => {
    const found = dropFewest(pool, pool.length - 1);
    if (found) add('drop', ...without(found.dropped), found);
  };

  if (situation.kind === 'rain') {
    const outdoor = rest.filter(isOutdoor);
    if (outdoor.length === 0) return { options: [], message: '後面的站都在室內，照原本的走就好。' };
    const swapped = rest.map((s) =>
      isOutdoor(s) && !s.isUsingBackup && s.backupSpot
        ? { ...s, spot: s.backupSpot, backupSpot: s.spot, isUsingBackup: true }
        : s,
    );
    const changes = swapped.filter((s, i) => s !== rest[i]);
    if (changes.length > 0) {
      const found = tryStops(swapped, swapped) ?? dropFewest(swapped, swapped.length - 1);
      const done = changes.filter((s) => found?.stops.includes(s));
      if (found && done.length > 0) {
        add('indoor', '戶外的改去室內', [
          ...done.map((s) => `${s.backupSpot!.name}改成${s.spot.name}`),
          ...(found.dropped.length > 0 ? [`來不及去${names(found.dropped)}`] : []),
        ], found);
      }
    }
    const indoor = rest.filter((s) => !isOutdoor(s));
    if (indoor.length > 0) {
      add('skip_outdoor', `不去${outdoor.length <= 2 ? names(outdoor) : `戶外的 ${outdoor.length} 站`}`, ['只留室內的站和吃飯的地方'], tryStops(rest, indoor));
    }
    if (last) finish();
    return options.length > 0 ? { options } : { options, message: '附近找不到合適的室內地方，帶傘照走，或把想跳過的站刪掉。' };
  }

  if (situation.kind === 'tired') {
    drop();
    few();
    finish();
    return { options };
  }

  if (isOutboundFixed && !isOnTheWay && canLeaveAt > at(outbound.departureTime ?? '00:00')) {
    return { options: [], message: `原本 ${legName(outbound)}已經趕不上，請先改票，再回來調整當天的行程。` };
  }
  const all = tryStops(rest, rest);
  if (all && all.end - originalEnd < 5 && isUnchanged(schedule(rest).stops, day.stops)) {
    return { options: [], message: '時間還夠，照原本的走就好。' };
  }
  add('keep', '全部照走', all && all.end - originalEnd < 5 ? ['中間的空檔剛好補回來'] : ['每站待的時間不變，往後延'], all);
  const short = rest.map(shorter);
  if (!all || all.end - originalEnd >= 15) {
    const quick = tryStops(short, short);
    const saved = Math.max(...rest.map((s, i) => s.spot.stayMinutes - short[i].spot.stayMinutes));
    if (saved > 0) add('shorter', '每站少待一點', [`每一站都去得成，最多少待 ${saved} 分鐘`], quick);
  }
  drop();
  if (options.length < 3) few();
  if (options.length === 0) finish();
  if (options.length === 0) {
    return {
      options,
      message: ticket
        ? `這樣會趕不上 ${legName(ticket)}，建議現在直接去搭車。`
        : '這個時間後面的站都來不及了，今天先休息，或自己挑一站去。',
    };
  }
  return { options };
}

const isUnchanged = (next: DayStop[], previous: DayStop[]) =>
  next.every((s, i) => s.startTime === previous[i]?.startTime);
