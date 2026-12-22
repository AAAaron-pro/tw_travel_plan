import { z } from 'zod';
import { RegionCodeSchema, SeaRiskLevelSchema, type RegionCode } from '../../schema/trip';
import type { WeatherProxyPayload } from '../../services/proxy-worker/types';

const WEATHER_TIMEOUT_MS = 5_000;
// Worker 快取 3 小時；超過 6 小時代表拿到舊資料
const MAX_AGE_MS = 6 * 60 * 60 * 1000;

const WeatherSchema: z.ZodType<WeatherProxyPayload> = z.object({
  region: RegionCodeSchema,
  updatedAt: z.iso.datetime(),
  source: z.enum(['cwa_live', 'cache']),
  townshipSummary: z.string().min(1),
  minTempC: z.number().optional(),
  maxTempC: z.number().optional(),
  rainProbabilityPct: z.number().min(0).max(100).optional(),
  tideSummary: z.string().optional(),
  seaRisk: z.object({
    level: SeaRiskLevelSchema,
    waveHeightM: z.number().min(0).optional(),
    windBeaufort: z.number().min(0).optional(),
    warning: z.string().optional(),
  }),
});

/** Worker 只給「目前這個 12 小時時段」的預報，所以台灣時間的今天落在行程內才適用。 */
export function isTripUnderway(startDate: string, days: number, now = Date.now()): boolean {
  const today = new Date(now + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const dayIndex = (Date.parse(today) - Date.parse(startDate)) / 86_400_000;
  return dayIndex >= 0 && dayIndex < days;
}

/** 沒設定網址、離線、逾時、格式不對或資料過舊都回傳 null。 */
export async function fetchLiveWeather(
  region: RegionCode,
  signal?: AbortSignal
): Promise<WeatherProxyPayload | null> {
  const baseUrl = import.meta.env.VITE_LIVE_DATA_URL?.trim().replace(/\/+$/, '');
  // other_tw 在 Worker 端對應台北市，不能代表實際目的地
  if (!baseUrl || region === 'other_tw' || signal?.aborted) return null;

  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, WEATHER_TIMEOUT_MS);
  signal?.addEventListener('abort', abort);
  try {
    const response = await fetch(`${baseUrl}/api/weather?region=${region}`, {
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const parsed = WeatherSchema.safeParse(await response.json());
    if (!parsed.success) return null;
    const weather = parsed.data;
    // Worker 查不到縣市時會補「晴時多雲」，溫度與降雨都缺就當作沒有資料
    const hasReading =
      weather.minTempC !== undefined ||
      weather.maxTempC !== undefined ||
      weather.rainProbabilityPct !== undefined;
    const isFresh = Date.now() - Date.parse(weather.updatedAt) <= MAX_AGE_MS;
    return weather.region === region && hasReading && isFresh ? weather : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}
