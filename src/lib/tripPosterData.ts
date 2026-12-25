import { STAY_BACK_NOTE, STAY_OUT_NOTE } from '../../engine/planner';
import { regionOfDay, tripSegments, type RegionCode, type SpotTag, type TripPlanResult } from '../../schema/trip';
import { REGION_LABELS, WEEKDAY_NAMES } from '../constants/labels';
import { legLabel } from './legDirections';

export interface PosterStop {
  type: 'stop';
  time: string;
  end: string;
  name: string;
  lat: number;
  lng: number;
  photo?: string;
  tags: SpotTag[];
  /** 怎麼去下一站，例如「走路 10 分」 */
  next: string;
}

/** 去回程、跨縣市或早上的長途移動 */
export interface PosterLeg {
  type: 'leg';
  time: string;
  end: string;
  label: string;
  from: string;
  to: string;
}

export interface PosterDay {
  n: number;
  date: string;
  weekday: string;
  /** 當天在哪個縣市 */
  place: string;
  rows: (PosterStop | PosterLeg)[];
}

export interface PosterTrip {
  names: string[];
  regions: RegionCode[];
  /** 第一段移動的出發地；在自己縣市玩就沒有 */
  from?: string;
  days: PosterDay[];
}

/** 圖上空間小，括號裡的別名和代碼不寫 */
const shortName = (name: string) => name.replace(/\s*[（(][^）)]*[）)]/g, '').trim() || name;

/** 把行程整理成圖上要寫的字：景點和長途移動照時間排，景點之間的短程交通併到前一站 */
export function buildPosterTrip(plan: TripPlanResult): PosterTrip {
  const days = plan.days.map((day): PosterDay => {
    const between = day.stops.map((stop, i) => {
      const next = day.stops[i + 1];
      return next && day.legs.find((l) => l.from === stop.spot.name && l.to === next.spot.name);
    });
    const stops = day.stops.map((stop, i): PosterStop => {
      const leg = between[i];
      return {
        type: 'stop',
        time: stop.startTime,
        end: stop.endTime,
        name: shortName(stop.spot.name),
        lat: stop.spot.lat,
        lng: stop.spot.lng,
        photo: stop.spot.category === 'food' ? undefined : stop.spot.photoUrl,
        tags: stop.spot.tags ?? [],
        next: leg ? `${legLabel(leg)} ${leg.estimatedMinutes} 分` : '',
      };
    });
    const stays = new Set((plan.input.stays ?? []).map((s) => s.name));
    // 圖會公開貼出去，不寫住哪一間；早晚從住處來回的短程也不列
    const place = (name: string) => (stays.has(name) ? '住處' : shortName(name));
    const legs = day.legs
      .filter((l) => !between.includes(l) && !l.discountNotes.some((n) => n === STAY_OUT_NOTE || n === STAY_BACK_NOTE))
      .map((l): PosterLeg => ({
        type: 'leg',
        time: l.departureTime ?? '',
        end: l.arrivalTime ?? '',
        label: legLabel(l),
        from: place(l.train?.fromStation ?? l.from),
        to: place(l.train?.toStation ?? l.to),
      }));
    return {
      n: day.dayIndex,
      date: day.date,
      weekday: WEEKDAY_NAMES[day.weekday],
      place: REGION_LABELS[regionOfDay(plan.input, day.dayIndex)],
      rows: [...legs, ...stops].sort((a, b) => a.time.localeCompare(b.time)),
    };
  });
  const first = days[0]?.rows[0];
  const regions = tripSegments(plan.input).map((s) => s.region);
  return {
    names: regions.map((r) => REGION_LABELS[r]),
    regions,
    from: first?.type === 'leg' ? first.from : undefined,
    days,
  };
}

export const stopsOf = (day: PosterDay) => day.rows.filter((r): r is PosterStop => r.type === 'stop');

export const monthDay = (date: string) => {
  const [, m, d] = date.split('-').map(Number);
  return `${m}/${d}`;
};
export const dateRange = (t: PosterTrip) => {
  const [a, b] = [monthDay(t.days[0].date), monthDay(t.days[t.days.length - 1].date)];
  return a === b ? a : `${a} – ${b}`;
};
export const countStops = (t: PosterTrip) => t.days.reduce((n, d) => n + stopsOf(d).length, 0);
export const stayText = (s: PosterStop) => `待到 ${s.end}${s.next ? `　接著${s.next}` : ''}`;
export const legText = (r: { label: string; end: string }) => `${r.label}${r.end ? `　${r.end} 到` : ''}`;
