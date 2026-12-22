import ferryFallbackData from '../../data/ferry-fallback.json';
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
  'https://aaaaron-pro.github.io',
  'https://taiwan-trip-plans.pages.dev',
] as const;

const TDX_TOKEN_ENDPOINT =
  'https://tdx.transportdata.tw/auth/realms/TDXConnect/protocol/openid-connect/token';
const TDX_API_BASE = 'https://tdx.transportdata.tw/api';
const CWA_API_BASE = 'https://opendata.cwa.gov.tw/api/v1/rest/datastore';
// 海面天氣預報不在 datastore API，只有氣象署的公開檔案，不需要金鑰
const CWA_SEA_FORECAST_URL =
  'https://cwaopendata.s3.ap-northeast-1.amazonaws.com/Forecast/F-A0012-001.json';

const REGION_TO_CWA_COUNTY: Record<RegionCode, string> = {
  penghu: '澎湖縣',
  xiaoliuqiu: '屏東縣',
  taipei: '臺北市',
  new_taipei: '新北市',
  keelung: '基隆市',
  taoyuan: '桃園市',
  hsinchu: '新竹縣',
  miaoli: '苗栗縣',
  taichung: '臺中市',
  changhua: '彰化縣',
  nantou: '南投縣',
  yunlin: '雲林縣',
  chiayi: '嘉義縣',
  tainan: '臺南市',
  kaohsiung: '高雄市',
  pingtung: '屏東縣',
  yilan: '宜蘭縣',
  hualien_taitung: '花蓮縣',
  kinmen: '金門縣',
  matsu: '連江縣',
  green_island: '臺東縣',
  orchid_island: '臺東縣',
  other_tw: '臺北市',
};

export const ALLOWED_DOMESTIC_AIRPORTS = new Set([
  'TSA', // 台北松山
  'RMQ', // 台中清泉崗
  'CYI', // 嘉義水上
  'TNN', // 台南
  'KHH', // 高雄小港
  'MZG', // 澎湖馬公
  'KNH', // 金門尚義
  'LZN', // 馬祖南竿
  'MFK', // 馬祖北竿
  'HUN', // 花蓮
  'TTT', // 台東豐年
  'GNI', // 綠島
  'KYD', // 蘭嶼
  'CMJ', // 七美
  'WOT', // 望安
  'HCN', // 恆春
]);

export const ALLOWED_HSR_STATIONS = new Set([
  '0990', // 南港
  '1000', // 台北
  '1010', // 板橋
  '1020', // 桃園
  '1030', // 新竹
  '1035', // 苗栗
  '1040', // 台中
  '1043', // 彰化
  '1047', // 雲林
  '1050', // 嘉義
  '1060', // 台南
  '1070', // 左營
]);

export const ALLOWED_TRA_STATIONS = new Set([
  '0900', // 基隆
  '0980', // 南港
  '0990', // 松山
  '1000', // 台北
  '1020', // 板橋
  '1080', // 桃園
  '1100', // 中壢
  '1210', // 新竹
  '3160', // 苗栗
  '3300', // 台中
  '3360', // 彰化
  '3470', // 斗六
  '4080', // 嘉義
  '4220', // 台南
  '4272', // 沙崙
  '4340', // 新左營
  '4400', // 高雄
  '5000', // 屏東
  '5050', // 潮州
  '5120', // 枋寮
  '6000', // 台東
  '6150', // 池上
  '6200', // 玉里
  '7000', // 花蓮
  '7160', // 羅東
  '7190', // 宜蘭
  '7360', // 瑞芳
]);

const REGION_MARINE_KEYWORDS: Record<RegionCode, string[]> = {
  penghu: ['澎湖', '馬公', '布袋', '七美', '望安', '南海'],
  xiaoliuqiu: ['琉球', '東港', '白沙尾', '鹽埔', '大福'],
  green_island: ['綠島', '南寮', '富岡'],
  orchid_island: ['蘭嶼', '開元', '後壁湖', '富岡'],
  matsu: ['馬祖', '南竿', '北竿', '東引', '福澳', '基隆'],
  kinmen: ['金門', '水頭', '烈嶼', '九宮'],
  taipei: ['淡水', '八里', '基隆'],
  new_taipei: ['淡水', '八里', '野柳', '瑞芳', '貢寮'],
  keelung: ['基隆', '八斗子', '和平島'],
  taoyuan: ['竹圍', '永安'],
  hsinchu: ['南寮'],
  miaoli: ['通霄', '苑裡', '龍鳳'],
  taichung: ['梧棲', '高美'],
  changhua: ['鹿港', '王功'],
  nantou: ['日月潭'],
  yunlin: ['台西', '口湖'],
  chiayi: ['布袋', '東石'],
  tainan: ['安平', '將軍'],
  kaohsiung: ['高雄', '鼓山', '旗津', '西子灣'],
  pingtung: ['東港', '墾丁', '後壁湖', '車城'],
  yilan: ['蘇澳', '烏石', '頭城', '龜山島'],
  hualien_taitung: ['花蓮', '台東', '富岡'],
  other_tw: ['台灣', '臺灣'],
};

// 海域名稱要跟氣象署 F-A0012-001 的 LocationName 完全一致；沒有列的地區不靠海
const REGION_TO_MARINE_AREA: Partial<Record<RegionCode, string>> = {
  penghu: '澎湖海面',
  xiaoliuqiu: '高雄枋寮沿海',
  taipei: '彭佳嶼基隆海面',
  new_taipei: '彭佳嶼基隆海面',
  keelung: '彭佳嶼基隆海面',
  taoyuan: '新竹鹿港沿海',
  hsinchu: '新竹鹿港沿海',
  miaoli: '新竹鹿港沿海',
  taichung: '新竹鹿港沿海',
  changhua: '新竹鹿港沿海',
  yunlin: '鹿港東石沿海',
  chiayi: '鹿港東石沿海',
  tainan: '東石安平沿海',
  kaohsiung: '安平高雄沿海',
  pingtung: '枋寮恆春沿海',
  yilan: '宜蘭蘇澳沿海',
  hualien_taitung: '花蓮沿海',
  kinmen: '金門海面',
  matsu: '馬祖海面',
  green_island: '綠島蘭嶼海面',
  orchid_island: '綠島蘭嶼海面',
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

/** 讀目前這個時段的浪高與風力；海域或時段對不上就不給數字。 */
function readSeaForecast(
  region: RegionCode,
  payload: unknown,
  now = Date.now()
): { waveHeightM?: number; windBeaufort?: number } {
  const locations =
    (payload as {
      cwaopendata?: {
        Dataset?: {
          Locations?: {
            Location?: Array<{
              LocationName?: string;
              WeatherElement?: Array<{
                Time?: Array<{ EndTime?: string; ElementValue?: Record<string, string> }>;
              }>;
            }>;
          };
        };
      };
    })?.cwaopendata?.Dataset?.Locations?.Location ?? [];
  const area = locations.find((loc) => loc.LocationName === REGION_TO_MARINE_AREA[region]);
  const current: Record<string, string> = Object.assign(
    {},
    ...(area?.WeatherElement ?? []).map(
      (el) => el.Time?.find((t) => Date.parse(t.EndTime ?? '') > now)?.ElementValue
    )
  );
  return {
    waveHeightM: parseCwaWaveHeightMeters(current.WaveHeightDescription),
    windBeaufort: parseCwaWindBeaufort(current.BeaufortScaleDescription),
  };
}

function extractCwaWeatherFields(
  region: RegionCode,
  townshipPayload: unknown,
  tidePayload: unknown,
  wavePayload: unknown
): WeatherProxyPayload | null {
  const county = REGION_TO_CWA_COUNTY[region];
  let townshipSummary: string | undefined;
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

  const matchedCounty = townshipLocations.find((loc) => loc.locationName === county);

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

  if (!townshipSummary) return null;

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
    );
  const firstTidePoint = matchedTide?.Location?.TimePeriods?.Daily?.[0]?.Time?.[0];
  if (firstTidePoint?.Tide) {
    const timePart = firstTidePoint.DateTime?.slice(11, 16) ?? '';
    tideSummary = `${matchedTide?.Location?.LocationName ?? county} ${firstTidePoint.Tide}${timePart ? `（${timePart}）` : ''}`;
  }

  const { waveHeightM, windBeaufort } = readSeaForecast(region, wavePayload);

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
    fetchFn(CWA_SEA_FORECAST_URL).catch(() => null),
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
  const wavePayload = waveRes?.ok ? await waveRes.json().catch(() => ({})) : {};

  const payload = extractCwaWeatherFields(
    region,
    townshipPayload,
    tidePayload,
    wavePayload
  );
  if (!payload) {
    return jsonResponse(
      {
        error: 'cwa_upstream_error',
        stage: 'cwa_township_empty',
        message: '中央氣象署資料暫時無法取得，請稍後再試',
      },
      502,
      corsHeaders
    );
  }

  await env.CACHE_KV.put(cacheKey, JSON.stringify(payload), {
    expirationTtl: WEATHER_KV_TTL_SECONDS,
  });

  return jsonResponse(payload, 200, corsHeaders);
}

function filterMarineRecordsByRegion(
  rawData: unknown,
  region: RegionCode
): unknown[] {
  const list: unknown[] = Array.isArray(rawData)
    ? rawData
    : typeof rawData === 'object' &&
        rawData !== null &&
        'ShipLiveBoards' in rawData &&
        Array.isArray((rawData as { ShipLiveBoards?: unknown }).ShipLiveBoards)
      ? (rawData as { ShipLiveBoards: unknown[] }).ShipLiveBoards
      : [];

  const keywords = REGION_MARINE_KEYWORDS[region] ?? [];
  if (keywords.length === 0) return list;

  return list.filter((item) => {
    const text = JSON.stringify(item);
    return keywords.some((kw) => text.includes(kw));
  });
}

async function handleMarine(
  url: URL,
  env: ProxyWorkerEnv,
  fetchFn: typeof fetch,
  corsHeaders: Headers
): Promise<Response> {
  const regionRaw = url.searchParams.get('region') ?? 'penghu';
  const parsedRegion = RegionCodeSchema.safeParse(regionRaw);
  if (!parsedRegion.success) {
    return jsonResponse(
      { error: 'invalid_region', message: '不支援的離島地區代碼' },
      400,
      corsHeaders
    );
  }
  const region = parsedRegion.data;
  const cacheKey = `tdx:marine:${region}`;

  const cached = await env.CACHE_KV.get<{
    source: string;
    region: RegionCode;
    ttlSeconds: number;
    updatedAt?: string;
    disclaimer?: string;
    data: unknown[];
  }>(cacheKey, 'json');
  if (cached !== null) {
    return jsonResponse(
      {
        ...cached,
        source: 'cache',
      },
      200,
      corsHeaders
    );
  }

  const fallbackRoutes = ferryFallbackData.routes.filter(
    (route) => route.region === region
  );

  try {
    const upstreamData = await fetchTdxWithKvToken(
      env,
      '/basic/v3/Marine/ShipLiveBoard/RouteType/OutlyingIslands?$top=50&$format=JSON',
      fetchFn
    );
    const matchedLive = filterMarineRecordsByRegion(upstreamData, region);
    if (matchedLive.length > 0) {
      const liveEnvelope = {
        region,
        source: 'tdx_live',
        ttlSeconds: MARINE_KV_TTL_SECONDS,
        updatedAt: new Date().toISOString(),
        data: matchedLive,
      };
      await env.CACHE_KV.put(cacheKey, JSON.stringify(liveEnvelope), {
        expirationTtl: MARINE_KV_TTL_SECONDS,
      });
      return jsonResponse(liveEnvelope, 200, corsHeaders);
    }
  } catch {
    // Fall through to static ferry-fallback.json so offshore routes stay available
  }

  const fallbackEnvelope = {
    region,
    source: 'ferry_fallback',
    ttlSeconds: MARINE_KV_TTL_SECONDS,
    updatedAt: ferryFallbackData.updatedAt,
    disclaimer: ferryFallbackData.disclaimer,
    data: fallbackRoutes,
  };
  await env.CACHE_KV.put(cacheKey, JSON.stringify(fallbackEnvelope), {
    expirationTtl: MARINE_KV_TTL_SECONDS,
  });
  return jsonResponse(fallbackEnvelope, 200, corsHeaders);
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
          return await handleMarine(url, env, fetchFn, corsHeaders);
        }

        if (url.pathname === '/api/air') {
          const airport = (url.searchParams.get('airport') ?? 'MZG')
            .trim()
            .toUpperCase();
          if (!ALLOWED_DOMESTIC_AIRPORTS.has(airport)) {
            return jsonResponse(
              {
                error: 'invalid_airport',
                message: '不支援的國內線機場代碼，請使用台灣國內機場白名單代碼（如 TSA、MZG、KNH、LZN）',
              },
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
          const station = (url.searchParams.get('station') ?? '1000').trim();
          const allowedStations =
            mode === 'hsr' ? ALLOWED_HSR_STATIONS : ALLOWED_TRA_STATIONS;
          if (!allowedStations.has(station)) {
            return jsonResponse(
              {
                error: 'invalid_station',
                message: `不支援的 ${mode.toUpperCase()} 車站代碼，請使用白名單車站代碼`,
              },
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
