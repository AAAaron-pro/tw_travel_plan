import timetable from '../data/static/rail-timetable.json';
import type { OriginRegion, TransportLeg, TransportPreference } from '../schema/trip';

export type Train = NonNullable<TransportLeg['train']> & {
  departureTime: string;
  arrivalTime: string;
  minutes: number;
};
type RailMode = 'hsr' | 'tra';
type RawTrain = [string, string, string, Array<[number, string, string]>];

/** 從各出發地上車的站；宜花東搭高鐵要先轉台鐵，不當直達車算 */
const ORIGIN_STATIONS: Record<RailMode, Partial<Record<OriginRegion, string>>> = {
  hsr: {
    taipei_keelung: '台北', taoyuan_hsinchu_miaoli: '新竹', taichung_changhua_nantou: '台中',
    chiayi_yunlin: '嘉義', tainan: '台南', kaohsiung: '左營', pingtung: '左營',
  },
  tra: {
    taipei_keelung: '台北', taoyuan_hsinchu_miaoli: '新竹', taichung_changhua_nantou: '台中',
    chiayi_yunlin: '嘉義', tainan: '台南', kaohsiung: '高雄', pingtung: '屏東',
    yilan_hualien_taitung: '花蓮',
  },
};

export const originStation = (mode: TransportPreference, origin: OriginRegion): string | undefined =>
  mode === 'hsr' || mode === 'tra' ? ORIGIN_STATIONS[mode][origin] : undefined;

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
const cache = new Map<string, Train[]>();

/** 當天兩站之間的直達車，依出發時間排；跨過半夜的不算 */
export function trainsBetween(
  mode: TransportPreference,
  from: string | undefined,
  to: string | undefined,
  weekday: number,
): Train[] {
  if ((mode !== 'hsr' && mode !== 'tra') || !from || !to || from === to) return [];
  const key = `${mode}|${from}|${to}|${weekday}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const { stations, trains } = timetable[mode];
  const [start, end] = [stations.indexOf(from), stations.indexOf(to)];
  const found = (trains as unknown as RawTrain[])
    .flatMap(([trainNo, trainType, days, stops]): Train[] => {
      const a = stops.findIndex((s) => s[0] === start);
      const b = stops.findIndex((s) => s[0] === end);
      if (days[weekday] !== '1' || a < 0 || b <= a) return [];
      const [departureTime, arrivalTime] = [stops[a][2], stops[b][1]];
      const minutes = minutesOf(arrivalTime) - minutesOf(departureTime);
      if (minutes <= 0) return [];
      return [{ trainNo, trainType, fromStation: from, toStation: to, departureTime, arrivalTime, minutes }];
    })
    .sort((x, y) => x.departureTime.localeCompare(y.departureTime));
  cache.set(key, found);
  return found;
}

/** 某個時間之後上車，最早到的那班；同時到就搭晚一點出發的 */
export const firstTrainAfter = (trains: Train[], time: string): Train | undefined =>
  trains
    .filter((t) => t.departureTime >= time)
    .reduce<Train | undefined>((best, t) => (!best || t.arrivalTime <= best.arrivalTime ? t : best), undefined);

/** 某個時間之前要到，最晚出發的那班 */
export const lastTrainArrivingBy = (trains: Train[], time: string): Train | undefined =>
  trains.filter((t) => t.arrivalTime <= time).at(-1);
