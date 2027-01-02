import type { CuratedSpot, OpenPeriod } from '../schema/trip';

type Period = { start: number; end: number };

const DAY_END = 24 * 60;
const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

const isMuseumLike = (spot: CuratedSpot) => spot.isIndoor && spot.category !== 'food' && !spot.isActivity;

/** 有登記的營業時間；沒資料回傳 undefined。開到半夜的，結束時間會超過 1440 */
export const openPeriodsOn = (spot: CuratedSpot, weekday: number) => periodsOn(spot.openHours, weekday);

function periodsOn(hours: OpenPeriod[] | undefined, weekday: number): Period[] | undefined {
  const periods = (hours ?? [])
    .filter((p) => !p.days || p.days.includes(weekday))
    .map((p) => {
      const start = toMin(p.open);
      const end = toMin(p.close);
      return { start, end: end > start ? end : end + DAY_END };
    })
    .sort((a, b) => a.start - b.start);
  return periods.length > 0 ? periods : undefined;
}

// 沒登記時間的室內展館和體驗店，先當一般上班時間排；餐廳和戶外差異太大，不假設
const ASSUMED_MUSEUM: Period[] = [{ start: 9 * 60, end: 17 * 60 }];
// 沒登記時間的夜市當成傍晚才開，不然會被排在早上
const ASSUMED_NIGHT_MARKET: Period[] = [{ start: 17 * 60, end: DAY_END }];
const ASSUMED_ACTIVITY: Period[] = [{ start: 10 * 60, end: 18 * 60 }];
// 戶外景點天黑就看不到什麼；夜景、老街、逛街和泡湯晚上去也可以
const ASSUMED_DAYLIGHT: Period[] = [{ start: 0, end: 19 * 60 }];
const EVENING_TAGS: ReadonlySet<string> = new Set([
  'night_view', 'night_market', 'old_street', 'shopping', 'hot_spring', 'exhibition',
]);
const needsDaylight = (spot: CuratedSpot) =>
  !spot.isIndoor && spot.category !== 'food' && !spot.tags?.some((t) => EVENING_TAGS.has(t));

// 排順序時同一站會問上萬次，算過就記著
const periodCache = new WeakMap<CuratedSpot, Array<Period[] | null>>();
function planningPeriods(spot: CuratedSpot, weekday: number): Period[] | undefined {
  const byDay = periodCache.get(spot) ?? [];
  if (byDay[weekday] === undefined) {
    const assumed = spot.tags?.includes('night_market')
      ? ASSUMED_NIGHT_MARKET
      : isMuseumLike(spot)
        ? ASSUMED_MUSEUM
        : spot.isActivity && spot.isIndoor
          ? ASSUMED_ACTIVITY
          : needsDaylight(spot)
            ? ASSUMED_DAYLIGHT
            : null;
    byDay[weekday] = openPeriodsOn(spot, weekday) ?? periodsOn(spot.planHours, weekday) ?? assumed;
    periodCache.set(spot, byDay);
  }
  return byDay[weekday] ?? undefined;
}

const stayOf = (spot: CuratedSpot) => Math.max(15, spot.stayMinutes);

// 快打烊時，留得下這個比例的停留時間就算去得成
const MIN_STAY_RATIO = 0.7;
// 早到願意在門口等的上限，再久就換順序或換點
const MAX_OPEN_WAIT_MIN = 60;

const fits = (periods: Period[], startMin: number, stay: number) =>
  periods.some((p) => startMin >= p.start && startMin + stay * MIN_STAY_RATIO <= p.end);

/** 早到時等開門的分鐘數；不用等或等也沒用就是 0 */
export function openWaitMinutes(
  spot: CuratedSpot,
  arriveMin: number,
  weekday: number,
  maxWait = MAX_OPEN_WAIT_MIN,
): number {
  const periods = planningPeriods(spot, weekday);
  if (!periods || fits(periods, arriveMin, stayOf(spot))) return 0;
  const next = periods.find((p) => p.start > arriveMin);
  return next && next.start - arriveMin <= maxWait ? next.start - arriveMin : 0;
}

/** 排程用：這個時間到，開著而且待得夠久 */
export function isOpenAt(spot: CuratedSpot, startMin: number, weekday: number): boolean {
  const periods = planningPeriods(spot, weekday);
  return !periods || fits(periods, startMin, stayOf(spot));
}

/** 停留時間；去得成但待到打烊還不夠久時，算到打烊為止 */
export function stayMinutesAt(spot: CuratedSpot, startMin: number, weekday: number | undefined): number {
  const stay = stayOf(spot);
  if (weekday === undefined) return stay;
  const period = planningPeriods(spot, weekday)?.find((p) => fits([p], startMin, stay));
  return period ? Math.min(stay, period.end - startMin) : stay;
}

/** 提醒用：只看真的登記過的時間，不拿假設的時間嚇人 */
export function isOutsideKnownHours(spot: CuratedSpot, startMin: number, weekday: number): boolean {
  const periods = openPeriodsOn(spot, weekday);
  return periods !== undefined && !fits(periods, startMin, stayOf(spot));
}

const hhmm = (min: number) =>
  `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** 「09:30–17:30」「11:00–14:00、17:00–20:00」；沒資料回傳 undefined */
export function openHoursText(spot: CuratedSpot, weekday: number): string | undefined {
  const periods = openPeriodsOn(spot, weekday);
  if (!periods) return undefined;
  if (periods.some((p) => p.end - p.start >= DAY_END)) return '24 小時';
  return periods.map((p) => `${hhmm(p.start)}–${p.end === DAY_END ? '24:00' : hhmm(p.end)}`).join('、');
}

/** 每天的時段整理成欄位：時段一樣的日子併在一起，七天都一樣就不寫 days */
export function toOpenHours(byDay: ReadonlyMap<number, ReadonlyArray<readonly [string, string]>>): OpenPeriod[] {
  const groups = new Map<string, number[]>();
  for (const [day, ranges] of [...byDay].sort(([a], [b]) => a - b)) {
    for (const range of ranges) {
      const key = range.join('-');
      const days = groups.get(key) ?? [];
      if (!days.includes(day)) groups.set(key, [...days, day]);
    }
  }
  return [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, days]) => {
      const [open, close] = key.split('-');
      return { ...(days.length < 7 ? { days } : {}), open, close };
    });
}

const OSM_DAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

/** 只認「We-Mo 05:00-12:00」這類 OpenStreetMap 寫法；看不懂就回傳 undefined，不亂猜 */
export function parseOsmHours(
  text: string | undefined,
): { closedDays: number[]; openHours: OpenPeriod[] } | undefined {
  if (!text) return undefined;
  if (text.trim() === '24/7') return { closedDays: [], openHours: [{ open: '00:00', close: '24:00' }] };
  const byDay = new Map<number, Array<[string, string]>>();
  for (const rule of text.split(';').map((r) => r.trim()).filter(Boolean)) {
    if (/^PH\b/.test(rule)) continue;
    const match = rule.match(/^([A-Z][a-z](?:[-,\s]+[A-Z][a-z])*)?\s*(\d{1,2}:\d{2}.*|off|closed)$/);
    if (!match) return undefined;
    const days = new Set<number>();
    for (const part of (match[1] ?? 'Mo-Su').split(/\s*,\s*/)) {
      const [from, to = from] = part.split('-').map((d) => OSM_DAYS.indexOf(d.trim()));
      if (from < 0 || to < 0) return undefined;
      for (let d = from; ; d = (d + 1) % 7) {
        days.add(d);
        if (d === to) break;
      }
    }
    const isOff = /^(off|closed)$/.test(match[2]);
    const ranges = isOff
      ? []
      : [...match[2].matchAll(/(\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})/g)].flatMap(
          ([, h1, m1, h2, m2]): Array<[string, string]> => {
            // 「18:00-26:00」是開到隔天 02:00
            const end = Number(h2) >= 24 && `${h2}:${m2}` !== '24:00' ? Number(h2) - 24 : Number(h2);
            return Number(h1) < 24 && end <= 24 && Number(m1) < 60 && Number(m2) < 60
              ? [[`${h1.padStart(2, '0')}:${m1}`, `${String(end).padStart(2, '0')}:${m2}`]]
              : [];
          },
        );
    // 「17:00+」只知道幾點開門，不能用
    if (!isOff && ranges.length === 0) return undefined;
    for (const d of days) {
      if (isOff) byDay.delete(d);
      else byDay.set(d, ranges);
    }
  }
  if (byDay.size === 0) return undefined;
  return {
    closedDays: [0, 1, 2, 3, 4, 5, 6].filter((d) => !byDay.has(d)),
    openHours: toOpenHours(byDay),
  };
}
