import { z } from 'zod';
import type { RegionCode } from '../../schema/trip';
import { REGION_TO_CWA_COUNTY, REGION_TO_MARINE_AREA } from '../../services/proxy-worker/counties';
import {
  evaluateSeaRiskLevel,
  parseCwaWaveHeightMeters,
  parseCwaWindBeaufort,
} from '../../services/proxy-worker/sea-risk';
import type { SeaRiskEvaluation } from '../../services/proxy-worker/types';

// 氣象署公開檔案，不需要金鑰、允許跨網域讀取，所以不經過 Worker
const CWA_FILES = 'https://cwaopendata.s3.ap-northeast-1.amazonaws.com/Forecast/';
export const COUNTY_WEEK_URL = `${CWA_FILES}F-D0047-091.json`;
export const SEA_URL = `${CWA_FILES}F-A0012-001.json`;
const FORECAST_TIMEOUT_MS = 10_000;
// 氣象署一天更新多次，超過一天沒更新就不採用
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const FORECAST_DAYS = 7;

// 一週檔約 1MB，各縣市依這個順序排、每段差不多長，所以只抓自己那一段
const COUNTY_ORDER = [
  '連江縣', '金門縣', '宜蘭縣', '新竹縣', '苗栗縣', '彰化縣', '南投縣', '雲林縣',
  '嘉義縣', '屏東縣', '臺東縣', '花蓮縣', '澎湖縣', '基隆市', '新竹市', '嘉義市',
  '臺北市', '高雄市', '新北市', '臺中市', '臺南市', '桃園市',
];
const SLICE_MARGIN_BYTES = 6_000;

const LocationSchema = z.object({
  LocationName: z.string(),
  WeatherElement: z.array(
    z.object({
      Time: z.array(
        z.object({ StartTime: z.string(), ElementValue: z.record(z.string(), z.string()) })
      ),
    })
  ),
});
type ForecastLocation = z.infer<typeof LocationSchema>;

const SeaFileSchema = z.object({
  cwaopendata: z.object({
    Dataset: z.object({
      DatasetInfo: z.object({ Update: z.iso.datetime({ offset: true }) }),
      Locations: z.object({ Location: z.array(LocationSchema) }),
    }),
  }),
});

export interface DayWeather {
  summary: string;
  minTempC: number;
  maxTempC: number;
  /** 氣象署只給前三天左右 */
  rainPct?: number;
}
export type WeekForecast = Record<string, DayWeather>;
export type SeaForecast = Record<string, SeaRiskEvaluation>;

/** 花東合併成一區，要看當天在花蓮還是台東 */
export function countyFor(region: RegionCode, lat?: number): string {
  if (region === 'hualien_taitung' && lat !== undefined && lat < 23.15) return '臺東縣';
  return REGION_TO_CWA_COUNTY[region];
}

/** 台灣時間的今天到那天還有幾天；過去的日子是負數 */
export function daysUntil(date: string, now = Date.now()): number {
  const today = new Date(now + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
}

/** 依日期收集某個欄位當天各時段的值 */
function valuesByDate(location: ForecastLocation, key: string): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const { Time } of location.WeatherElement) {
    for (const { StartTime, ElementValue } of Time) {
      if (ElementValue[key] === undefined) continue;
      const date = StartTime.slice(0, 10);
      result.set(date, [...(result.get(date) ?? []), ElementValue[key]]);
    }
  }
  return result;
}

/** 從整份或只抓一段的檔案文字裡，取出完整的那個縣市；不完整就回傳 null */
function cutLocation(text: string, name: string): ForecastLocation | null {
  const nameAt = text.search(new RegExp(`"LocationName":\\s*"${name}"`));
  if (nameAt < 0) return null;
  const from = text.lastIndexOf('{', nameAt);
  let depth = 0;
  // 描述文字裡不會有大括號
  for (let i = from; i >= 0 && i < text.length; i++) {
    if (text[i] === '{') depth++;
    if (text[i] === '}' && --depth === 0) {
      try {
        return LocationSchema.safeParse(JSON.parse(text.slice(from, i + 1))).data ?? null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function parseWeekForecast(text: string, county: string): WeekForecast | null {
  const location = cutLocation(text, county);
  if (!location) return null;
  const minimums = valuesByDate(location, 'MinTemperature');
  const maximums = valuesByDate(location, 'MaxTemperature');
  const rain = valuesByDate(location, 'ProbabilityOfPrecipitation');
  const forecast: WeekForecast = {};
  for (const [date, summaries] of valuesByDate(location, 'Weather')) {
    const minTempC = Math.min(...(minimums.get(date) ?? []).map(Number));
    const maxTempC = Math.max(...(maximums.get(date) ?? []).map(Number));
    if (!Number.isFinite(minTempC) || !Number.isFinite(maxTempC)) continue;
    // 還沒有機率的日子寫「-」
    const rainPcts = (rain.get(date) ?? []).filter((v) => /^\d+$/.test(v)).map(Number);
    // 第一段是白天；當天晚上才看時，剩下的就是晚上那段
    forecast[date] = {
      summary: summaries[0],
      minTempC,
      maxTempC,
      ...(rainPcts.length > 0 ? { rainPct: Math.max(...rainPcts) } : {}),
    };
  }
  return forecast;
}

/** 浪高與風力取當天最大值，套用和即時海象相同的燈號門檻 */
export function parseSeaForecast(
  file: unknown,
  region: RegionCode,
  now = Date.now()
): SeaForecast | null {
  const parsed = SeaFileSchema.safeParse(file);
  if (!parsed.success) return null;
  const { DatasetInfo, Locations } = parsed.data.cwaopendata.Dataset;
  if (now - Date.parse(DatasetInfo.Update) > MAX_AGE_MS) return null;
  const area = Locations.Location.find((l) => l.LocationName === REGION_TO_MARINE_AREA[region]);
  if (!area) return null;
  const winds = valuesByDate(area, 'BeaufortScaleDescription');
  const forecast: SeaForecast = {};
  for (const [date, waves] of valuesByDate(area, 'WaveHeightDescription')) {
    const waveHeightM = parseCwaWaveHeightMeters(waves.join('、'));
    const windBeaufort = parseCwaWindBeaufort(winds.get(date)?.join('、'));
    // 少一個數字就可能把紅燈看成綠燈，寧可不顯示
    if (waveHeightM === undefined || windBeaufort === undefined) continue;
    forecast[date] = evaluateSeaRiskLevel({ region, waveHeightM, windBeaufort });
  }
  return forecast;
}

/** 離線、逾時、格式不對或資料過舊都回傳 null。 */
export async function fetchWeekForecast(
  county: string,
  signal: AbortSignal
): Promise<WeekForecast | null> {
  const limit = AbortSignal.any([signal, AbortSignal.timeout(FORECAST_TIMEOUT_MS)]);
  const load = async (headers?: HeadersInit) => {
    const response = await fetch(COUNTY_WEEK_URL, { signal: limit, headers });
    const updated = Date.parse(response.headers.get('last-modified') ?? '');
    if (!response.ok || !(Date.now() - updated <= MAX_AGE_MS)) return null;
    return parseWeekForecast(await response.text(), county);
  };
  try {
    const head = await fetch(COUNTY_WEEK_URL, { method: 'HEAD', signal: limit });
    const size = Number(head.headers.get('content-length'));
    const index = COUNTY_ORDER.indexOf(county);
    if (head.ok && size > 0 && index >= 0) {
      const each = size / COUNTY_ORDER.length;
      const from = Math.max(0, Math.floor(index * each) - SLICE_MARGIN_BYTES);
      const to = Math.ceil((index + 1) * each) + SLICE_MARGIN_BYTES;
      const forecast = await load({ Range: `bytes=${from}-${to}` });
      if (forecast) return forecast;
    }
    // 順序或長度變了，切到的那段不完整，才抓整份
    return await load();
  } catch {
    return null;
  }
}

/** 離線、逾時、格式不對或資料過舊都回傳 null。 */
export async function fetchSeaForecast(
  region: RegionCode,
  signal: AbortSignal
): Promise<SeaForecast | null> {
  try {
    const response = await fetch(SEA_URL, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(FORECAST_TIMEOUT_MS)]),
    });
    return response.ok ? parseSeaForecast(await response.json(), region) : null;
  } catch {
    return null;
  }
}
