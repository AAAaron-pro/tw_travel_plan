// 產生 data/static/rail-timetable.json：只留行程會用到的車站，依星期標出哪幾天有開。
// 台鐵抓台鐵開放資料站，不用金鑰。高鐵在 TDX，程式抓取要會員金鑰：
// 設好 TDX_CLIENT_ID、TDX_CLIENT_SECRET 就一起更新，沒設就沿用檔案裡原本的高鐵資料。
// 用法：node -e "import('vite').then(v=>v.runnerImport('./services/scripts/build-rail-timetable.ts')).then(r=>r.module.buildRailTimetable())"
import fs from 'node:fs';
import holidays from '../../data/holidays.json';
import { TDX_TOKEN_URL } from './tdx-client';

const TRA_BASE = 'https://ods.railway.gov.tw';
const TRA_LIST = '/tra-ods-web/ods/download/dataResource/railway_schedule/JSON/list';
const HSR_URL = 'https://tdx.transportdata.tw/api/basic/v2/Rail/THSR/GeneralTimetable?%24format=JSON';

export const HSR_STATIONS = ['南港', '台北', '板橋', '桃園', '新竹', '苗栗', '台中', '彰化', '雲林', '嘉義', '台南', '左營'];
export const TRA_STATIONS: Record<string, string> = {
  '1000': '台北', '1020': '板橋', '0900': '基隆', '1080': '桃園', '1210': '新竹', '3160': '苗栗',
  '3300': '台中', '3360': '彰化', '3470': '斗六', '4080': '嘉義', '4220': '台南', '4400': '高雄',
  '5000': '屏東', '7190': '宜蘭', '7000': '花蓮', '6110': '玉里', '6070': '池上', '6000': '台東',
};
const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

type StopTime = [number, string, string];
/** 車次、車種、行駛日（週日到週六各一碼）、停靠站：[車站序號, 到站, 開車] */
export type CompactTrain = [string, string, string, StopTime[]];
type RawTraTrain = {
  Train: string;
  CarClass: string;
  TimeInfos: Array<{ Station: string; ARRTime: string; DEPTime: string }>;
};
type RawHsrTrain = {
  GeneralTimetable: {
    GeneralTrainInfo: { TrainNo: string };
    ServiceDay: Record<string, number>;
    StopTimes: Array<{ StationName: { Zh_tw: string }; ArrivalTime?: string; DepartureTime?: string }>;
  };
};

export function traTrainType(carClass: string): string {
  if (carClass === '1102') return '太魯閣';
  if (carClass === '1107') return '普悠瑪';
  if (carClass === '1131') return '區間';
  if (carClass === '1132') return '區間快';
  if (carClass.startsWith('111')) return '莒光';
  return carClass.startsWith('110') ? '自強' : '台鐵';
}

/** 一個星期七天的台鐵班次併成一份；同車次但時刻不同的分開列 */
export function mergeTraWeek(week: Array<{ weekday: number; trains: RawTraTrain[] }>): CompactTrain[] {
  const codes = Object.keys(TRA_STATIONS);
  const merged = new Map<string, CompactTrain>();
  for (const { weekday, trains } of week) {
    for (const t of trains) {
      const stops = t.TimeInfos.flatMap((s): StopTime[] => {
        const index = codes.indexOf(s.Station);
        return index < 0 ? [] : [[index, s.ARRTime.slice(0, 5), s.DEPTime.slice(0, 5)]];
      });
      if (stops.length < 2) continue;
      const key = JSON.stringify([t.Train, stops]);
      const train = merged.get(key) ?? [t.Train, traTrainType(t.CarClass), '0000000', stops];
      train[2] = train[2].slice(0, weekday) + '1' + train[2].slice(weekday + 1);
      merged.set(key, train);
    }
  }
  return [...merged.values()];
}

export function compactHsr(trains: RawHsrTrain[]): CompactTrain[] {
  return trains.flatMap(({ GeneralTimetable: t }): CompactTrain[] => {
    const stops = t.StopTimes.flatMap((s): StopTime[] => {
      const index = HSR_STATIONS.indexOf(s.StationName.Zh_tw);
      const arrival = s.ArrivalTime ?? s.DepartureTime;
      const departure = s.DepartureTime ?? s.ArrivalTime;
      return index < 0 || !arrival || !departure ? [] : [[index, arrival, departure]];
    });
    const days = WEEK.map((d) => (t.ServiceDay[d] ? '1' : '0')).join('');
    return stops.length < 2 ? [] : [[t.GeneralTrainInfo.TrainNo, '高鐵', days, stops]];
  });
}

async function fetchOk(url: string, init: RequestInit = {}) {
  const res = await fetch(url, { signal: AbortSignal.timeout(90_000), ...init });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res;
}

async function fetchTraWeek() {
  const html = await (await fetchOk(TRA_BASE + TRA_LIST)).text();
  const files = new Map([...html.matchAll(/href="([^"]+)">(\d{8})/g)].map((m) => [m[2], m[1]]));
  // 假日表還沒有下一年時，至少避開元旦
  const isHoliday = (date: string) =>
    date.endsWith('0101') ||
    JSON.stringify(holidays).includes(`${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}`);
  const plus = (date: string, n: number) => {
    const d = new Date(`${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10).replaceAll('-', '');
  };
  // 連假前後會加開，找前後兩天都沒有國定假日的連續七天
  const start = [...files.keys()].sort().find((d) =>
    Array.from({ length: 11 }, (_, i) => plus(d, i - 2)).every((x, i) => !isHoliday(x) && (i < 2 || i > 8 || files.has(x))),
  );
  if (!start) throw new Error('找不到沒有國定假日的完整星期');
  const week = [];
  for (let i = 0; i < 7; i++) {
    const date = plus(start, i);
    const text = await (await fetchOk(TRA_BASE + files.get(date)!)).text();
    const weekday = new Date(`${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}T00:00:00Z`).getUTCDay();
    week.push({ weekday, trains: JSON.parse(text.replace(/^\uFEFF/, '')).TrainInfos as RawTraTrain[] });
  }
  return { start, trains: mergeTraWeek(week) };
}

async function fetchHsr(): Promise<CompactTrain[] | null> {
  const { TDX_CLIENT_ID, TDX_CLIENT_SECRET } = process.env;
  if (!TDX_CLIENT_ID || !TDX_CLIENT_SECRET) return null;
  const token = await (
    await fetchOk(TDX_TOKEN_URL, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: TDX_CLIENT_ID,
        client_secret: TDX_CLIENT_SECRET,
      }),
    })
  ).json();
  const res = await fetchOk(HSR_URL, { headers: { Authorization: `Bearer ${token.access_token}` } });
  return compactHsr(await res.json());
}

export async function buildRailTimetable(outPath = 'data/static/rail-timetable.json'): Promise<void> {
  const previous = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')) : undefined;
  const [tra, hsr] = await Promise.all([fetchTraWeek(), fetchHsr()]);
  // 班次突然少很多多半是來源出錯，不要蓋掉原本的檔
  if (tra.trains.length < 300 || (hsr && hsr.length < 100)) {
    throw new Error(`班次太少：台鐵 ${tra.trains.length}、高鐵 ${hsr?.length}`);
  }
  const out = {
    traWeekOf: `${tra.start.slice(0, 4)}-${tra.start.slice(4, 6)}-${tra.start.slice(6)}`,
    hsr: { stations: HSR_STATIONS, trains: hsr ?? previous?.hsr.trains ?? [] },
    tra: { stations: Object.values(TRA_STATIONS), trains: tra.trains },
  };
  fs.writeFileSync(outPath, JSON.stringify(out) + '\n', 'utf8');
  console.log(`台鐵 ${out.traWeekOf} 起一週 ${out.tra.trains.length} 班、高鐵 ${out.hsr.trains.length} 班`);
}
