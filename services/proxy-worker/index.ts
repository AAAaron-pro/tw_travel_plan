import { RegionCodeSchema, type RegionCode } from '../../schema/trip';
import {
  evaluateSeaRiskLevel,
  parseCwaWaveHeightMeters,
  parseCwaWindBeaufort,
} from './sea-risk';
import type {
  KVNamespace,
  ProxyWorkerEnv,
  WeatherProxyPayload,
  WorkerExecutionContext,
} from './types';

export const TDX_TOKEN_KV_KEY = 'tdx:oauth:token';
export const TDX_TOKEN_TTL_SECONDS = 4 * 60 * 60; // 4 hours
export const WEATHER_KV_TTL_SECONDS = 3 * 60 * 60; // 3 hours
export const MARINE_KV_TTL_SECONDS = 15 * 60; // 15 minutes
export const AIR_KV_TTL_SECONDS = 15 * 60; // 15 minutes
export const RAIL_LIVE_KV_TTL_SECONDS = 10 * 60; // 10 minutes

export const DEFAULT_ALLOWED_ORIGINS = [
  'https://taiwan-trip-planner.github.io',
  'https://aaaaron-pro.github.io',
  'https://taiwan-trip-plans.pages.dev',
] as const;

const TDX_TOKEN_ENDPOINT =
  'https://tdx.transportdata.tw/auth/realms/TDXConnect/protocol/openid-connect/token';
const TDX_API_BASE = 'https://tdx.transportdata.tw/api';
const CWA_API_BASE = 'https://opendata.cwa.gov.tw/api/v1/rest/datastore';

const REGION_TO_CWA_COUNTY: Record<RegionCode, string> = {
  penghu: '澎湖縣',
  xiaoliuqiu: '屏東縣',
  taipei: '臺北市',
  tainan: '臺南市',
  hualien_taitung: '花蓮縣',
  kinmen: '金門縣',
  matsu: '連江縣',
  green_island: '臺東縣',
  orchid_island: '臺東縣',
  other_tw: '臺北市',
};

const REGION_TO_MARINE_AREA: Record<RegionCode, string> = {
  penghu: '澎湖海面',
  xiaoliuqiu: '高雄至枋寮海面',
  taipei: '北部海面',
  tainan: '嘉義至高雄海面',
  hualien_taitung: '花東沿海',
  kinmen: '金門海面',
  matsu: '馬祖海面',
  green_island: '綠島蘭嶼海面',
  orchid_island: '綠島蘭嶼海面',
  other_tw: '台灣海峽',
};

class SafeUpstreamError extends Error {
  readonly stage: string;
  readonly upstreamStatus?: number;

  constructor(stage: string, upstreamStatus?: number) {
    super(stage);
    this.name = 'SafeUpstreamError';
    this.stage = stage;
    this.upstreamStatus = upstreamStatus;
  }
}

interface CachedTdxTokenRecord {
  accessToken: string;
  expiresAtMs: number;
}

export function resolveAllowedOrigins(rawOrigins?: string): string[] {
  if (!rawOrigins || !rawOrigins.trim()) {
    return [...DEFAULT_ALLOWED_ORIGINS];
  }
  const parsed = rawOrigins
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0 && item !== '*');

  if (parsed.length === 0) {
    return [...DEFAULT_ALLOWED_ORIGINS];
  }
  return parsed;
}

function buildCorsHeaders(origin: string | null, allowedOrigins: string[]): Headers {
  const headers = new Headers();
  if (origin && allowedOrigins.includes(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Vary', 'Origin');
    headers.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'Content-Type');
  }
  return headers;
}

function jsonResponse(
  body: unknown,
  status: number,
  corsHeaders: Headers,
  cacheControl = 'no-store'
): Response {
  const headers = new Headers(corsHeaders);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('Cache-Control', cacheControl);
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(JSON.stringify(body), { status, headers });
}

/**
 * Fetches TDX OAuth 2.0 Access Token exclusively via Cloudflare KV (4h TTL).
 * Never stores tokens in module-level / in-memory variables.
 */
export async function getTdxTokenFromKv(
  kv: KVNamespace,
  clientId: string,
  clientSecret: string,
  fetchFn: typeof fetch
): Promise<string> {
  const cached = await kv.get<CachedTdxTokenRecord>(TDX_TOKEN_KV_KEY, 'json');
  if (
    cached &&
    typeof cached.accessToken === 'string' &&
    cached.accessToken.length > 0 &&
    cached.expiresAtMs > Date.now() + 60_000
  ) {
    return cached.accessToken;
  }

  const cleanClientId = clientId.trim();
  const cleanClientSecret = clientSecret.trim();
  if (!cleanClientId || !cleanClientSecret) {
    throw new SafeUpstreamError('tdx_unconfigured');
  }

  const form = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: cleanClientId,
    client_secret: cleanClientSecret,
  });

  const resp = await fetchFn(TDX_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });

  if (!resp.ok) {
    throw new SafeUpstreamError('tdx_auth', resp.status);
  }

  const data = (await resp.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token || typeof data.access_token !== 'string') {
    throw new SafeUpstreamError('tdx_auth_payload');
  }

  const ttlSeconds = Math.min(
    TDX_TOKEN_TTL_SECONDS,
    typeof data.expires_in === 'number' && data.expires_in > 120
      ? Math.floor(data.expires_in)
      : TDX_TOKEN_TTL_SECONDS
  );

  const record: CachedTdxTokenRecord = {
    accessToken: data.access_token,
    expiresAtMs: Date.now() + ttlSeconds * 1000,
  };

  await kv.put(TDX_TOKEN_KV_KEY, JSON.stringify(record), {
    expirationTtl: TDX_TOKEN_TTL_SECONDS,
  });

  return record.accessToken;
}

async function fetchTdxWithKvToken(
  env: ProxyWorkerEnv,
  path: string,
  fetchFn: typeof fetch
): Promise<unknown> {
  const token = await getTdxTokenFromKv(
    env.CACHE_KV,
    env.TDX_CLIENT_ID,
    env.TDX_CLIENT_SECRET,
    fetchFn
  );

  const url = `${TDX_API_BASE}${path.startsWith('/') ? '' : '/'}${path}`;
  const resp = await fetchFn(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });

  if (!resp.ok) {
    throw new SafeUpstreamError('tdx_upstream', resp.status);
  }
  return resp.json();
}

function extractCwaWeatherFields(
  region: RegionCode,
  townshipPayload: unknown,
  tidePayload: unknown,
  wavePayload: unknown
): WeatherProxyPayload {
  const county = REGION_TO_CWA_COUNTY[region];
  const marineArea = REGION_TO_MARINE_AREA[region];

  let townshipSummary = `${county}晴時多雲`;
  let minTempC: number | undefined;
  let maxTempC: number | undefined;
  let rainProbabilityPct: number | undefined;

  const townshipLocations =
    (townshipPayload as { records?: { location?: Array<{
      locationName?: string;
      weatherElement?: Array<{
        elementName?: string;
        time?: Array<{ parameter?: { parameterName?: string } }>;
      }>;
    }> } })?.records?.location ?? [];

  const matchedCounty =
    townshipLocations.find((loc) => loc.locationName === county) ??
    townshipLocations[0];

  if (matchedCounty?.weatherElement) {
    for (const el of matchedCounty.weatherElement) {
      const val = el.time?.[0]?.parameter?.parameterName;
      if (!val) continue;
      if (el.elementName === 'Wx') townshipSummary = `${county}：${val}`;
      if (el.elementName === 'MinT') minTempC = Number(val);
      if (el.elementName === 'MaxT') maxTempC = Number(val);
      if (el.elementName === 'PoP') rainProbabilityPct = Number(val);
    }
  }

  let tideSummary: string | undefined;
  const tideLocations =
    (tidePayload as {
      records?: {
        TideForecasts?: Array<{
          Location?: {
            LocationName?: string;
            TimePeriods?: {
              Daily?: Array<{
                Time?: Array<{ Tide?: string; DateTime?: string; TideHeights?: { AboveChartDatum?: number } }>;
              }>;
            };
          };
        }>;
      };
    })?.records?.TideForecasts ?? [];

  const matchedTide =
    tideLocations.find((entry) =>
      entry.Location?.LocationName?.includes(county.slice(0, 2))
    ) ?? tideLocations[0];
  const firstTidePoint = matchedTide?.Location?.TimePeriods?.Daily?.[0]?.Time?.[0];
  if (firstTidePoint?.Tide) {
    const timePart = firstTidePoint.DateTime?.slice(11, 16) ?? '';
    tideSummary = `${matchedTide?.Location?.LocationName ?? county} ${firstTidePoint.Tide}${timePart ? `（${timePart}）` : ''}`;
  }

  let waveHeightM: number | undefined;
  let windBeaufort: number | undefined;

  const waveLocations =
    (wavePayload as {
      records?: {
        location?: Array<{
          locationName?: string;
          weatherElement?: Array<{
            elementName?: string;
            time?: Array<{ parameter?: { parameterName?: string } }>;
          }>;
        }>;
      };
    })?.records?.location ?? [];

  const matchedWave =
    waveLocations.find(
      (loc) =>
        loc.locationName?.includes(marineArea.slice(0, 2)) ||
        loc.locationName?.includes(county.slice(0, 2))
    ) ?? waveLocations[0];

  if (matchedWave?.weatherElement) {
    for (const el of matchedWave.weatherElement) {
      const rawVal = el.time?.[0]?.parameter?.parameterName;
      if (el.elementName === 'WaveHeight' || el.elementName === '浪高') {
        waveHeightM = parseCwaWaveHeightMeters(rawVal);
      }
      if (el.elementName === 'WindSpeed' || el.elementName === '風力') {
        windBeaufort = parseCwaWindBeaufort(rawVal);
      }
    }
  }

  const seaRisk = evaluateSeaRiskLevel({
    region,
    waveHeightM,
    windBeaufort,
  });

  return {
    region,
    updatedAt: new Date().toISOString(),
    source: 'cwa_live',
    townshipSummary,
    ...(Number.isFinite(minTempC) ? { minTempC } : {}),
    ...(Number.isFinite(maxTempC) ? { maxTempC } : {}),
    ...(Number.isFinite(rainProbabilityPct) ? { rainProbabilityPct } : {}),
    ...(tideSummary ? { tideSummary } : {}),
    seaRisk,
  };
}

async function handleWeather(
  url: URL,
  env: ProxyWorkerEnv,
  fetchFn: typeof fetch,
  corsHeaders: Headers
): Promise<Response> {
  const rawRegion = url.searchParams.get('region') ?? 'penghu';
  const regionParsed = RegionCodeSchema.safeParse(rawRegion);
  if (!regionParsed.success) {
    return jsonResponse(
      { error: 'invalid_region', message: '不支援的地區代碼' },
      400,
      corsHeaders
    );
  }
  const region = regionParsed.data;
  const cacheKey = `cwa:weather:${region}`;

  const cached = await env.CACHE_KV.get<WeatherProxyPayload>(cacheKey, 'json');
  if (cached) {
    return jsonResponse({ ...cached, source: 'cache' }, 200, corsHeaders);
  }

  const cleanCwaKey = env.CWA_API_KEY?.trim() ?? '';
  if (!cleanCwaKey) {
    return jsonResponse(
      { error: 'upstream_unconfigured', message: '氣象資料服務尚未設定完成' },
      503,
      corsHeaders
    );
  }

  const county = encodeURIComponent(REGION_TO_CWA_COUNTY[region]);
  const authParam = encodeURIComponent(cleanCwaKey);

  const [townshipRes, tideRes, waveRes] = await Promise.all([
    fetchFn(`${CWA_API_BASE}/F-C0032-001?Authorization=${authParam}&locationName=${county}`),
    fetchFn(`${CWA_API_BASE}/F-A0021-001?Authorization=${authParam}`),
    fetchFn(`${CWA_API_BASE}/F-A0012-001?Authorization=${authParam}`),
  ]);

  if (!townshipRes.ok) {
    return jsonResponse(
      {
        error: 'cwa_upstream_error',
        stage: 'cwa_township',
        upstreamStatus: townshipRes.status,
        message: '中央氣象署資料暫時無法取得，請稍後再試',
      },
      502,
      corsHeaders
    );
  }

  const townshipPayload = await townshipRes.json();
  const tidePayload = tideRes.ok ? await tideRes.json().catch(() => ({})) : {};
  const wavePayload = waveRes.ok ? await waveRes.json().catch(() => ({})) : {};

  const payload = extractCwaWeatherFields(
    region,
    townshipPayload,
    tidePayload,
    wavePayload
  );

  await env.CACHE_KV.put(cacheKey, JSON.stringify(payload), {
    expirationTtl: WEATHER_KV_TTL_SECONDS,
  });

  return jsonResponse(payload, 200, corsHeaders);
}

async function handleTdxCachedProxy(options: {
  env: ProxyWorkerEnv;
  fetchFn: typeof fetch;
  corsHeaders: Headers;
  cacheKey: string;
  ttlSeconds: number;
  tdxPath: string;
}): Promise<Response> {
  const { env, fetchFn, corsHeaders, cacheKey, ttlSeconds, tdxPath } = options;

  const cached = await env.CACHE_KV.get<unknown>(cacheKey, 'json');
  if (cached !== null) {
    return jsonResponse(
      {
        source: 'cache',
        ttlSeconds,
        data: cached,
      },
      200,
      corsHeaders
    );
  }

  const upstreamData = await fetchTdxWithKvToken(env, tdxPath, fetchFn);
  const envelope = {
    source: 'tdx_live',
    ttlSeconds,
    updatedAt: new Date().toISOString(),
    data: upstreamData,
  };

  await env.CACHE_KV.put(cacheKey, JSON.stringify(upstreamData), {
    expirationTtl: ttlSeconds,
  });

  return jsonResponse(envelope, 200, corsHeaders);
}

export function createWorkerHandler(fetchFn: typeof fetch = fetch) {
  return {
    async fetch(
      request: Request,
      env: ProxyWorkerEnv,
      _ctx?: WorkerExecutionContext
    ): Promise<Response> {
      const allowedOrigins = resolveAllowedOrigins(env.ALLOWED_ORIGINS);
      const origin = request.headers.get('Origin');

      if (origin && !allowedOrigins.includes(origin)) {
        return jsonResponse(
          { error: 'cors_forbidden', message: '未授權的網域來源' },
          403,
          new Headers()
        );
      }

      const corsHeaders = buildCorsHeaders(origin, allowedOrigins);

      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: corsHeaders });
      }

      if (request.method !== 'GET') {
        return jsonResponse(
          { error: 'method_not_allowed', message: '僅支援 GET 查詢' },
          405,
          corsHeaders
        );
      }

      const url = new URL(request.url);

      try {
        if (url.pathname === '/api/health') {
          return jsonResponse({ status: 'ok' }, 200, corsHeaders);
        }

        if (url.pathname === '/api/weather') {
          return await handleWeather(url, env, fetchFn, corsHeaders);
        }

        if (url.pathname === '/api/marine') {
          const regionRaw = url.searchParams.get('region') ?? 'penghu';
          const parsedRegion = RegionCodeSchema.safeParse(regionRaw);
          if (!parsedRegion.success) {
            return jsonResponse(
              { error: 'invalid_region', message: '不支援的離島地區代碼' },
              400,
              corsHeaders
            );
          }
          return await handleTdxCachedProxy({
            env,
            fetchFn,
            corsHeaders,
            cacheKey: `tdx:marine:${parsedRegion.data}`,
            ttlSeconds: MARINE_KV_TTL_SECONDS,
            tdxPath:
              '/basic/v3/Marine/ShipLiveBoard/RouteType/OutlyingIslands?$top=50&$format=JSON',
          });
        }

        if (url.pathname === '/api/air') {
          const airport = (url.searchParams.get('airport') ?? 'MZG').toUpperCase();
          if (!/^[A-Z]{3}$/.test(airport)) {
            return jsonResponse(
              { error: 'invalid_airport', message: '機場代碼須為 3 碼英文字母' },
              400,
              corsHeaders
            );
          }
          return await handleTdxCachedProxy({
            env,
            fetchFn,
            corsHeaders,
            cacheKey: `tdx:air:${airport}`,
            ttlSeconds: AIR_KV_TTL_SECONDS,
            tdxPath: `/basic/v2/Air/FIDS/Airport/Departure/${airport}?$top=40&$format=JSON`,
          });
        }

        if (url.pathname === '/api/rail-live') {
          const mode = url.searchParams.get('mode') ?? 'hsr';
          if (mode !== 'hsr' && mode !== 'tra') {
            return jsonResponse(
              { error: 'invalid_mode', message: 'mode 僅支援 hsr 或 tra' },
              400,
              corsHeaders
            );
          }
          const station = url.searchParams.get('station') ?? '1000';
          if (!/^[A-Za-z0-9_-]{1,16}$/.test(station)) {
            return jsonResponse(
              { error: 'invalid_station', message: '車站代碼格式不正確' },
              400,
              corsHeaders
            );
          }
          const tdxPath =
            mode === 'hsr'
              ? `/basic/v2/Rail/THSR/AvailableSeatStatusList/${station}?$top=30&$format=JSON`
              : `/basic/v3/Rail/TRA/StationLiveBoard?$top=30&$format=JSON`;

          return await handleTdxCachedProxy({
            env,
            fetchFn,
            corsHeaders,
            cacheKey: `tdx:rail:${mode}:${station}`,
            ttlSeconds: RAIL_LIVE_KV_TTL_SECONDS,
            tdxPath,
          });
        }

        return jsonResponse(
          { error: 'not_found', message: '找不到指定的 API 端點' },
          404,
          corsHeaders
        );
      } catch (err) {
        const safeDiag =
          err instanceof SafeUpstreamError
            ? {
                stage: err.stage,
                ...(err.upstreamStatus !== undefined
                  ? { upstreamStatus: err.upstreamStatus }
                  : {}),
              }
            : {};
        return jsonResponse(
          {
            error: 'upstream_unavailable',
            ...safeDiag,
            message: '外部交通或氣象服務暫時異常，請改用靜態備援資料',
          },
          502,
          corsHeaders
        );
      }
    },
  };
}

export default createWorkerHandler();
