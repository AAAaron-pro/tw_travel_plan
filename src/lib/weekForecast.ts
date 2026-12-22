import { z } from 'zod';
import type { RegionCode } from '../../schema/trip';
import { REGION_TO_CWA_COUNTY } from '../../services/proxy-worker/counties';

// 氣象署公開檔案，不需要金鑰、允許跨網域讀取，所以不經過 Worker
const FORECAST_URL =
  'https://cwaopendata.s3.ap-northeast-1.amazonaws.com/Forecast/F-C0032-005.json';
const FORECAST_TIMEOUT_MS = 10_000;
// 氣象署一天更新多次，超過一天沒更新就不採用
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const FORECAST_DAYS = 7;

const ForecastFileSchema = z.object({
  cwaopendata: z.object({
    dataset: z.object({
      datasetInfo: z.object({ update: z.iso.datetime({ offset: true }) }),
      location: z.array(
        z.object({
          locationName: z.string(),
          weatherElement: z.array(
            z.object({
              elementName: z.string(),
              time: z.array(
                z.object({
                  startTime: z.string(),
                  parameter: z.object({ parameterName: z.string() }),
                })
              ),
            })
          ),
        })
      ),
    }),
  }),
});

export interface DayWeather {
  summary: string;
  minTempC: number;
  maxTempC: number;
}
export type WeekForecast = Record<string, DayWeather>;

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

export function parseWeekForecast(file: unknown, county: string, now = Date.now()): WeekForecast | null {
  const parsed = ForecastFileSchema.safeParse(file);
  if (!parsed.success) return null;
  const { datasetInfo, location } = parsed.data.cwaopendata.dataset;
  if (now - Date.parse(datasetInfo.update) > MAX_AGE_MS) return null;
  const elements = location.find((l) => l.locationName === county)?.weatherElement ?? [];
  const byDate = (name: string) => {
    const result = new Map<string, string[]>();
    for (const t of elements.find((e) => e.elementName === name)?.time ?? []) {
      const date = t.startTime.slice(0, 10);
      result.set(date, [...(result.get(date) ?? []), t.parameter.parameterName]);
    }
    return result;
  };
  const minimums = byDate('MinT');
  const maximums = byDate('MaxT');
  const forecast: WeekForecast = {};
  for (const [date, summaries] of byDate('Wx')) {
    const minTempC = Math.min(...(minimums.get(date) ?? []).map(Number));
    const maxTempC = Math.max(...(maximums.get(date) ?? []).map(Number));
    if (!Number.isFinite(minTempC) || !Number.isFinite(maxTempC)) continue;
    // 第一段是白天；當天晚上才看時，剩下的就是晚上那段
    forecast[date] = { summary: summaries[0], minTempC, maxTempC };
  }
  return forecast;
}

/** 離線、逾時、格式不對或資料過舊都回傳 null。 */
export async function fetchWeekForecast(
  county: string,
  signal: AbortSignal
): Promise<WeekForecast | null> {
  try {
    const response = await fetch(FORECAST_URL, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(FORECAST_TIMEOUT_MS)]),
    });
    return response.ok ? parseWeekForecast(await response.json(), county) : null;
  } catch {
    return null;
  }
}
