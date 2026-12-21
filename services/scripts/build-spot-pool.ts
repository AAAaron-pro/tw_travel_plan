import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { CURATED_SPOTS } from '../../data/curated/index';
import {
  CuratedSpotSchema,
  type CuratedSpot,
  type PriceSource,
  type RegionCode,
  type SpotTag,
} from '../../schema/trip';
import { cleanDisplayName } from './tag-classifier';

export const MIN_TDX_INTERVAL_MS = 15_000;
export const OVERPASS_API_URL = 'https://overpass-api.de/api/interpreter';
export const MIN_OVERPASS_INTERVAL_MS = 2_500;
export const OVERPASS_USER_AGENT =
  'tw-trip-planner/1.0 (+https://github.com/AAAaron-pro/tw_travel_plan)';
const TDX_TOKEN_URL =
  'https://tdx.transportdata.tw/auth/realms/TDXConnect/protocol/openid-connect/token';
const TDX_API_BASE = 'https://tdx.transportdata.tw/api';

// ============================================================================
// 1. Source Input Interfaces (TDX V2.1 / Gov Open Data / OSM Overpass)
// ============================================================================

export interface TdxTourismSpotInput {
  ScenicSpotID?: string;
  ScenicSpotName?: string;
  Description?: string;
  DescriptionDetail?: string;
  City?: string;
  Address?: string;
  TicketInfo?: string;
  Position?: {
    PositionLat?: number;
    PositionLon?: number;
  };
}

export interface GovOpenSpotInput {
  id: string;
  name: string;
  city?: string;
  address?: string;
  region?: RegionCode;
  lat: number;
  lng: number;
  categoryHint?: CuratedSpot['category'];
  description?: string;
  closedDays?: number[];
  officialPriceTwd?: number;
  officialUrl?: string;
  wheelchairAndStrollerFriendly?: boolean;
  stayMinutes?: number;
  tips?: string;
}

export interface OsmOverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

export interface RawSpotCandidate {
  id: string;
  region: RegionCode;
  name: string;
  description?: string;
  categoryHint?: CuratedSpot['category'];
  lat: number;
  lng: number;
  stayMinutes?: number;
  closedDays?: number[];
  isIndoorHint?: boolean;
  wheelchairAndStrollerFriendly?: boolean;
  officialPriceTwd?: number;
  officialPriceUrl?: string;
  source: CuratedSpot['source'];
  hoursVerified?: boolean;
  tips?: string;
}

// ============================================================================
// 2. Deterministic Classification Rules (v4 Task 2 Step 2)
// ============================================================================

const PAID_EXPERIENCE_PRICE_TABLE: Array<{ pattern: RegExp; priceTwd: number }> = [
  { pattern: /深潛|體驗潛水|潛水/, priceTwd: 2500 },
  { pattern: /飛行傘/, priceTwd: 2200 },
  { pattern: /遊艇|包船/, priceTwd: 1500 },
  { pattern: /SUP|立槳|獨木舟/, priceTwd: 1200 },
  { pattern: /湯屋|溫泉會館/, priceTwd: 1200 },
  { pattern: /賞鯨/, priceTwd: 900 },
  { pattern: /浮潛/, priceTwd: 600 },
];

const INDOOR_VENUE_RE =
  /博物館|美術館|室內展館|展館|百貨|水族館|故事館|文化館|科學館|海洋館|觀光工廠|地質公園中心/;
const SEAFOOD_RE = /海鮮|海產|漁港美食|現撈|蚵仔|龍蝦|活魚/;
const NIGHT_MARKET_SNACK_RE =
  /夜市|攤商|小吃|冰店|豆花|牛肉湯|滷肉飯|米糕|鹹酥雞|仙草|粉圓|肉圓|鍋燒/;
const FREE_OUTDOOR_RE =
  /海灘|沙灘|步道|老街|公園|觀景台|燈塔|海岸|漁港|濕地|古道|親水|自行車道/;
const TICKET_KEYWORD_RE = /門票|收費|票價|入場費|清潔費|全票/;
const OCEAN_VIEW_RE = /海灘|沙灘|海岸|燈塔|觀海|海景|石滬|潮間帶|港灣/;
const NATURE_WALK_RE = /步道|森林|古道|公園|國家公園|峽谷|瀑布|山|湖|濕地/;
const CULTURE_HISTORY_RE = /老街|古蹟|博物館|美術館|眷村|聚落|城|寺|廟|故事館|書院|燈塔/;

const DISALLOWED_PRICE_HOSTS_RE =
  /(?:^|\.)(?:facebook\.com|fb\.com|instagram\.com|line\.me)$/i;
const GENERIC_HOMEPAGE_PATH_RE =
  /^\/(?:index\.(?:html?|php|aspx?)|default\.aspx?|home\/?|[a-z]{2}(?:-[a-z]{2})?\/?)?$/i;
const OFFICIAL_GOV_OR_EDU_HOST_RE = /\.(?:gov|edu)\.tw$/i;
const EXPLICIT_TICKET_PAGE_RE =
  /(?:ticket|price|pricing|fee|admission|visit|tariff|fare|票價|門票)/i;

/**
 * 僅在網址明確指向官方票價頁（或政府／公立館舍園區專頁）時回傳 true。
 * 排除公司首頁、index.php、語系／分廠首頁（如 /tw、/hl/）與社群網站（如 facebook.com）。
 */
export function isVerifiedOfficialPriceUrl(url?: string): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (!parsed.hostname) return false;
    if (DISALLOWED_PRICE_HOSTS_RE.test(parsed.hostname)) return false;
    if (parsed.pathname === '/' || GENERIC_HOMEPAGE_PATH_RE.test(parsed.pathname)) {
      return false;
    }
    if (OFFICIAL_GOV_OR_EDU_HOST_RE.test(parsed.hostname)) {
      return true;
    }
    return EXPLICIT_TICKET_PAGE_RE.test(`${parsed.pathname}${parsed.search}`);
  } catch {
    return false;
  }
}

export function mapLocationToRegion(
  city?: string,
  address?: string,
  lat?: number,
  lng?: number
): RegionCode {
  const text = `${city ?? ''} ${address ?? ''}`;
  if (text.includes('琉球')) return 'xiaoliuqiu';
  if (text.includes('綠島')) return 'green_island';
  if (text.includes('蘭嶼')) return 'orchid_island';
  if (text.includes('澎湖') || text.includes('馬公') || text.includes('七美') || text.includes('望安')) {
    return 'penghu';
  }
  if (text.includes('金門')) return 'kinmen';
  if (text.includes('連江') || text.includes('馬祖') || text.includes('南竿') || text.includes('北竿')) {
    return 'matsu';
  }
  if (
    text.includes('臺北') ||
    text.includes('台北') ||
    text.includes('新北') ||
    text.includes('基隆')
  ) {
    return 'taipei';
  }
  if (text.includes('臺南') || text.includes('台南')) return 'tainan';
  if (
    text.includes('花蓮') ||
    text.includes('臺東') ||
    text.includes('台東')
  ) {
    return 'hualien_taitung';
  }

  // Fallback by bounding box for OSM elements without City/Address
  if (typeof lat === 'number' && typeof lng === 'number') {
    if (lat >= 23.1 && lat <= 23.85 && lng >= 119.3 && lng <= 119.75) return 'penghu';
    if (lat >= 22.31 && lat <= 22.37 && lng >= 120.34 && lng <= 120.41) return 'xiaoliuqiu';
    if (lat >= 22.62 && lat <= 22.7 && lng >= 121.45 && lng <= 121.53) return 'green_island';
    if (lat >= 22.0 && lat <= 22.1 && lng >= 121.49 && lng <= 121.62) return 'orchid_island';
    if (lat >= 24.38 && lat <= 24.55 && lng >= 118.2 && lng <= 118.5) return 'kinmen';
    if (lat >= 25.9 && lat <= 26.42 && lng >= 119.9 && lng <= 120.55) return 'matsu';
    if (lat >= 24.9 && lat <= 25.3 && lng >= 121.35 && lng <= 122.02) return 'taipei';
    if (lat >= 22.88 && lat <= 23.42 && lng >= 120.02 && lng <= 120.66) return 'tainan';
    if (lat >= 22.55 && lat <= 24.38 && lng >= 120.95 && lng <= 121.75) return 'hualien_taitung';
  }

  return 'other_tw';
}

/**
 * Deterministic rule classifier converting a RawSpotCandidate into a schema-valid CuratedSpot.
 * Guarantees:
 * - Never labels an estimated price as 'official'.
 * - Always attaches priceSourceUrl when priceSource === 'official'.
 * - Populates tags, isIndoor, and estimatedCostTwd deterministically.
 */
export function classifySpotDeterministic(candidate: RawSpotCandidate): CuratedSpot {
  const combinedText = `${candidate.name} ${candidate.description ?? ''} ${candidate.tips ?? ''}`;
  const tags = new Set<SpotTag>();

  let isIndoor = Boolean(candidate.isIndoorHint);
  let category: CuratedSpot['category'] = candidate.categoryHint ?? 'sightseeing';
  let estimatedCostTwd = 0;
  let priceSource: PriceSource = 'estimated_by_category';
  let priceSourceUrl: string | undefined;

  const hasOfficialPrice =
    typeof candidate.officialPriceTwd === 'number' &&
    Number.isFinite(candidate.officialPriceTwd) &&
    candidate.officialPriceTwd >= 0 &&
    isVerifiedOfficialPriceUrl(candidate.officialPriceUrl);

  // 1. Indoor venues (museums, aquariums, indoor halls, malls)
  if (INDOOR_VENUE_RE.test(combinedText)) {
    isIndoor = true;
    tags.add('indoor_ac');
    if (category === 'sightseeing' && /博物館|美術館|水族館|地質公園中心|科學館|展館/.test(combinedText)) {
      category = 'indoor_backup';
    }
  }

  // 2. Paid experiences (snorkeling, diving, whale watching, SUP, yacht, paragliding, hot spring)
  const matchedPaidExp = PAID_EXPERIENCE_PRICE_TABLE.find((entry) =>
    entry.pattern.test(combinedText)
  );
  if (matchedPaidExp) {
    tags.add('paid_experience');
    estimatedCostTwd = matchedPaidExp.priceTwd;
    priceSource = 'estimated_by_category';
  } else if (NIGHT_MARKET_SNACK_RE.test(combinedText) || SEAFOOD_RE.test(combinedText)) {
    // 3. Night market stalls, snacks, ice/douhua, beef soup, seafood
    category = 'food';
    if (SEAFOOD_RE.test(combinedText)) {
      tags.add('seafood');
      estimatedCostTwd = NIGHT_MARKET_SNACK_RE.test(combinedText) ? 250 : 450;
    } else {
      tags.add('night_market');
      estimatedCostTwd = /冰店|豆花|仙草|粉圓/.test(combinedText) ? 100 : 200;
    }
    priceSource = 'estimated_by_category';
  } else if (FREE_OUTDOOR_RE.test(combinedText) && !TICKET_KEYWORD_RE.test(combinedText)) {
    // 4. Free beaches, trails, old streets, parks, viewpoints without ticket wording
    tags.add('free_spot');
    estimatedCostTwd = 0;
    priceSource = 'estimated_by_category';
  } else if (category === 'food') {
    tags.add('night_market');
    estimatedCostTwd = 200;
    priceSource = 'estimated_by_category';
  } else if (isIndoor) {
    estimatedCostTwd = 150;
    priceSource = 'estimated_by_category';
  } else {
    tags.add('free_spot');
    estimatedCostTwd = 0;
    priceSource = 'estimated_by_category';
  }

  // Additional descriptive tags
  if (OCEAN_VIEW_RE.test(combinedText)) tags.add('ocean_view');
  if (NATURE_WALK_RE.test(combinedText)) tags.add('nature_walk');
  if (CULTURE_HISTORY_RE.test(combinedText)) tags.add('culture_history');
  if (candidate.wheelchairAndStrollerFriendly) tags.add('easy_walk');

  // Official price overrides category estimate ONLY when both price and valid URL exist
  if (hasOfficialPrice) {
    estimatedCostTwd = Math.round(candidate.officialPriceTwd!);
    priceSource = 'official';
    priceSourceUrl = candidate.officialPriceUrl;
    if (estimatedCostTwd === 0) {
      tags.add('free_spot');
    } else {
      tags.delete('free_spot');
    }
  }

  const spot: CuratedSpot = {
    id: candidate.id,
    region: candidate.region,
    name: cleanDisplayName(candidate.name),
    category,
    lat: Number(candidate.lat.toFixed(6)),
    lng: Number(candidate.lng.toFixed(6)),
    stayMinutes: Math.max(15, Math.round(candidate.stayMinutes ?? (category === 'food' ? 60 : 90))),
    closedDays: Array.from(new Set(candidate.closedDays ?? [])).sort((a, b) => a - b),
    isIndoor,
    wheelchairAndStrollerFriendly: Boolean(candidate.wheelchairAndStrollerFriendly),
    estimatedCostTwd: Math.max(0, Math.round(estimatedCostTwd)),
    source: candidate.source,
    ...(candidate.tips?.trim() ? { tips: candidate.tips.trim() } : {}),
    tags: Array.from(tags),
    priceSource,
    ...(priceSource === 'official' && priceSourceUrl ? { priceSourceUrl } : {}),
    ...(candidate.hoursVerified !== undefined ? { hoursVerified: candidate.hoursVerified } : {}),
  };

  return CuratedSpotSchema.parse(spot);
}

// ============================================================================
// 3. Multi-Source Normalizers (TDX V2.1 / Gov Open / OSM Overpass)
// ============================================================================

const CJK_RE = /[\u4e00-\u9fff]/;

const OSM_DAY_MAP: Record<string, number> = {
  Su: 0,
  Mo: 1,
  Tu: 2,
  We: 3,
  Th: 4,
  Fr: 5,
  Sa: 6,
};

/**
 * Extracts weekly closedDays (0=Sun..6=Sat) from simple OSM opening_hours strings
 * such as "Tu-Su 09:00-17:00; Mo off" or "We off".
 */
export function parseOsmClosedDays(openingHours?: string): {
  closedDays: number[];
  hoursVerified: boolean;
} {
  if (!openingHours || !openingHours.trim()) {
    return { closedDays: [], hoursVerified: false };
  }
  const closed = new Set<number>();
  const offMatches = openingHours.matchAll(/\b(Su|Mo|Tu|We|Th|Fr|Sa)\s+off\b/gi);
  for (const m of offMatches) {
    const key = m[1].slice(0, 1).toUpperCase() + m[1].slice(1, 2).toLowerCase();
    if (key in OSM_DAY_MAP) {
      closed.add(OSM_DAY_MAP[key]);
    }
  }
  return {
    closedDays: Array.from(closed).sort((a, b) => a - b),
    hoursVerified: true,
  };
}

export function normalizeGovOpenSpot(item: GovOpenSpotInput): CuratedSpot {
  const region =
    item.region ?? mapLocationToRegion(item.city, item.address, item.lat, item.lng);
  return classifySpotDeterministic({
    id: item.id,
    region,
    name: item.name,
    description: item.description,
    categoryHint: item.categoryHint,
    lat: item.lat,
    lng: item.lng,
    stayMinutes: item.stayMinutes,
    closedDays: item.closedDays ?? [],
    wheelchairAndStrollerFriendly: item.wheelchairAndStrollerFriendly,
    officialPriceTwd: item.officialPriceTwd,
    officialPriceUrl: item.officialUrl,
    source: 'gov_open',
    hoursVerified: item.closedDays !== undefined,
    tips: item.tips,
  });
}

export function normalizeOsmElement(el: OsmOverpassElement): CuratedSpot | null {
  const tags = el.tags ?? {};
  const rawName = (tags['name:zh-Hant'] ?? tags['name:zh'] ?? tags.name ?? '').trim();
  if (!rawName || !CJK_RE.test(rawName)) return null;

  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;
  if (
    typeof lat !== 'number' ||
    typeof lng !== 'number' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng)
  ) {
    return null;
  }

  const hasOpeningHours = Boolean(tags.opening_hours?.trim());
  const isTargetPoi =
    tags.amenity === 'restaurant' ||
    tags.amenity === 'cafe' ||
    tags.amenity === 'marketplace' ||
    tags.natural === 'beach' ||
    tags.tourism === 'museum' ||
    tags.tourism === 'viewpoint' ||
    tags.tourism === 'attraction' ||
    tags.leisure === 'park' ||
    tags.highway === 'path';

  if (!isTargetPoi) return null;

  // Require opening_hours or rich tags (cuisine / website / tourism / natural)
  const hasRichTags = Boolean(
    hasOpeningHours || tags.cuisine || tags.website || tags.natural === 'beach' || tags.tourism
  );
  if (!hasRichTags) return null;

  const { closedDays, hoursVerified } = parseOsmClosedDays(tags.opening_hours);
  const categoryHint: CuratedSpot['category'] =
    tags.amenity === 'restaurant' ||
    tags.amenity === 'cafe' ||
    tags.amenity === 'marketplace'
      ? 'food'
      : tags.tourism === 'museum'
        ? 'indoor_backup'
        : 'sightseeing';

  const region = mapLocationToRegion(
    tags['addr:city'],
    tags['addr:full'] ?? tags['addr:district'],
    lat,
    lng
  );

  return classifySpotDeterministic({
    id: `osm-${el.type}-${el.id}`,
    region,
    name: rawName,
    description: [tags.cuisine, tags.amenity, tags.tourism, tags.natural, tags.description]
      .filter(Boolean)
      .join(' '),
    categoryHint,
    lat,
    lng,
    closedDays,
    isIndoorHint: tags.tourism === 'museum' || tags.amenity === 'cafe',
    wheelchairAndStrollerFriendly: tags.wheelchair === 'yes',
    source: 'osm',
    hoursVerified,
  });
}

export function normalizeTdxV2Spot(item: TdxTourismSpotInput): CuratedSpot | null {
  const id = item.ScenicSpotID?.trim();
  const name = item.ScenicSpotName?.trim();
  const lat = item.Position?.PositionLat;
  const lng = item.Position?.PositionLon;
  if (
    !id ||
    !name ||
    typeof lat !== 'number' ||
    typeof lng !== 'number' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng)
  ) {
    return null;
  }

  const region = mapLocationToRegion(item.City, item.Address, lat, lng);
  return classifySpotDeterministic({
    id: `tdx-pool-${id}`,
    region,
    name,
    description: [item.Description, item.DescriptionDetail, item.TicketInfo]
      .filter(Boolean)
      .join(' '),
    lat,
    lng,
    source: 'tdx_v2',
    hoursVerified: false,
  });
}

// ============================================================================
// 4. Rate-Limited TDX Fetcher (>= 15s interval + HTTP 429 Backoff)
// ============================================================================

export async function fetchTdxTourismBatch(options: {
  clientId: string;
  clientSecret: string;
  endpoints?: string[];
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
  nowFn?: () => number;
  maxRetries?: number;
}): Promise<TdxTourismSpotInput[]> {
  const fetchFn = options.fetchFn ?? fetch;
  const sleepFn =
    options.sleepFn ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const nowFn = options.nowFn ?? (() => Date.now());
  const maxRetries = options.maxRetries ?? 3;
  const endpoints = options.endpoints ?? [
    '/basic/v2/Tourism/ScenicSpot?$select=ScenicSpotID,ScenicSpotName,Description,City,Address,TicketInfo,Position&$top=200&$format=JSON',
  ];

  const tokenResp = await fetchFn(TDX_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: options.clientId.trim(),
      client_secret: options.clientSecret.trim(),
    }).toString(),
  });
  if (!tokenResp.ok) {
    throw new Error(`TDX OAuth 取得失敗 (HTTP ${tokenResp.status})`);
  }
  const tokenBody = (await tokenResp.json()) as { access_token?: string };
  if (!tokenBody.access_token) {
    throw new Error('TDX OAuth 回傳缺少 access_token');
  }

  const collected: TdxTourismSpotInput[] = [];
  let lastRequestAt: number | null = null;

  for (const path of endpoints) {
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      if (lastRequestAt !== null) {
        const remaining = MIN_TDX_INTERVAL_MS - (nowFn() - lastRequestAt);
        if (remaining > 0) {
          await sleepFn(remaining);
        }
      }

      lastRequestAt = nowFn();
      const resp = await fetchFn(`${TDX_API_BASE}${path}`, {
        headers: {
          Authorization: `Bearer ${tokenBody.access_token}`,
          Accept: 'application/json',
        },
      });

      if (resp.status === 429 && attempt < maxRetries) {
        const retryAfterHeader = resp.headers.get('Retry-After');
        const retryAfterMs =
          retryAfterHeader && /^\d+$/.test(retryAfterHeader.trim())
            ? Number(retryAfterHeader.trim()) * 1000
            : 0;
        const backoffMs = Math.max(
          MIN_TDX_INTERVAL_MS,
          retryAfterMs,
          MIN_TDX_INTERVAL_MS * Math.pow(2, attempt)
        );
        await sleepFn(backoffMs);
        continue;
      }

      if (!resp.ok) {
        throw new Error(`TDX Tourism 請求失敗 (HTTP ${resp.status})`);
      }

      const items = (await resp.json()) as TdxTourismSpotInput[];
      if (Array.isArray(items)) {
        collected.push(...items);
      }
      break;
    }
  }

  return collected;
}

// ============================================================================
// 4b. Rate-Limited OpenStreetMap Overpass Fetcher (with User-Agent)
// ============================================================================

export interface OsmRegionBbox {
  region: RegionCode;
  south: number;
  west: number;
  north: number;
  east: number;
  limit: number;
}

export const OSM_TAIWAN_REGION_BBOXES: OsmRegionBbox[] = [
  { region: 'penghu', south: 23.18, west: 119.38, north: 23.75, east: 119.72, limit: 80 },
  { region: 'xiaoliuqiu', south: 22.31, west: 120.34, north: 22.37, east: 120.41, limit: 60 },
  { region: 'taipei', south: 24.98, west: 121.48, north: 25.15, east: 121.62, limit: 120 },
  { region: 'tainan', south: 22.92, west: 120.13, north: 23.06, east: 120.26, limit: 120 },
  { region: 'hualien_taitung', south: 22.72, west: 121.08, north: 24.06, east: 121.66, limit: 120 },
  { region: 'kinmen', south: 24.39, west: 118.22, north: 24.53, east: 118.48, limit: 60 },
  { region: 'matsu', south: 26.13, west: 119.90, north: 26.25, east: 120.04, limit: 50 },
  { region: 'green_island', south: 22.63, west: 121.46, north: 22.69, east: 121.52, limit: 50 },
  { region: 'orchid_island', south: 22.00, west: 121.50, north: 22.09, east: 121.60, limit: 50 },
];

export function buildOverpassQueryForBbox(box: OsmRegionBbox): string {
  const bbox = `${box.south},${box.west},${box.north},${box.east}`;
  return [
    '[out:json][timeout:25];',
    '(',
    `  node["name"]["amenity"~"^(restaurant|cafe|marketplace)$"]["opening_hours"](${bbox});`,
    `  node["name"]["natural"="beach"](${bbox});`,
    `  way["name"]["natural"="beach"](${bbox});`,
    `  node["name"]["tourism"~"^(museum|viewpoint|attraction)$"](${bbox});`,
    `  way["name"]["tourism"~"^(museum|viewpoint|attraction)$"](${bbox});`,
    ');',
    `out center ${box.limit};`,
  ].join('\n');
}

export async function fetchOsmOverpassSpots(options?: {
  bboxes?: OsmRegionBbox[];
  endpoint?: string;
  minIntervalMs?: number;
  maxRetries?: number;
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
  nowFn?: () => number;
  onLog?: (msg: string) => void;
}): Promise<OsmOverpassElement[]> {
  const bboxes = options?.bboxes ?? OSM_TAIWAN_REGION_BBOXES;
  const endpoint = options?.endpoint ?? OVERPASS_API_URL;
  const minIntervalMs = Math.max(
    MIN_OVERPASS_INTERVAL_MS,
    options?.minIntervalMs ?? MIN_OVERPASS_INTERVAL_MS
  );
  const maxRetries = options?.maxRetries ?? 2;
  const fetchFn = options?.fetchFn ?? fetch;
  const sleepFn =
    options?.sleepFn ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const nowFn = options?.nowFn ?? (() => Date.now());

  const collected: OsmOverpassElement[] = [];
  let lastRequestAt: number | null = null;

  for (const box of bboxes) {
    const query = buildOverpassQueryForBbox(box);

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      if (lastRequestAt !== null) {
        const remaining = minIntervalMs - (nowFn() - lastRequestAt);
        if (remaining > 0) {
          await sleepFn(remaining);
        }
      }

      lastRequestAt = nowFn();
      const resp = await fetchFn(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'User-Agent': OVERPASS_USER_AGENT,
          Accept: 'application/json',
        },
        body: new URLSearchParams({ data: query }).toString(),
      });

      if ((resp.status === 429 || resp.status === 504) && attempt < maxRetries) {
        const backoffMs = minIntervalMs * Math.pow(2, attempt + 1);
        options?.onLog?.(
          `[overpass] ${box.region} 回傳 HTTP ${resp.status}，等待 ${backoffMs}ms 後重試`
        );
        await sleepFn(backoffMs);
        continue;
      }

      if (!resp.ok) {
        options?.onLog?.(
          `[overpass] ${box.region} 查詢失敗 (HTTP ${resp.status})，略過本區`
        );
        break;
      }

      const body = (await resp.json()) as { elements?: OsmOverpassElement[] };
      if (Array.isArray(body.elements)) {
        collected.push(...body.elements);
        options?.onLog?.(
          `[overpass] ${box.region} 取得 ${body.elements.length} 筆原始 OSM 節點`
        );
      }
      break;
    }
  }

  return collected;
}

// ============================================================================
// 5. Built-in Government Open Data & OSM Taiwan Multi-Region Seed Dataset
// ============================================================================

export const GOV_OPEN_SEED_SPOTS: GovOpenSpotInput[] = [
  // 國家森林遊樂區（農業部林業及自然保育署「台灣山林悠遊網」各園區官方票價頁）
  {
    id: 'gov-forest-alishan',
    name: '阿里山國家森林遊樂區',
    region: 'other_tw',
    lat: 23.5105,
    lng: 120.8035,
    description: '國家森林遊樂區步道神木觀日出門票',
    closedDays: [],
    officialPriceTwd: 200,
    officialUrl: 'https://recreation.forest.gov.tw/Forest/RA?typ_id=0500001',
    wheelchairAndStrollerFriendly: true,
    stayMinutes: 240,
    tips: '本國籍持身分證優惠全票 200 元（一般全票 300 元），園區內有電動遊園車接駁。',
  },
  {
    id: 'gov-forest-taipingshan',
    name: '太平山國家森林遊樂區',
    region: 'other_tw',
    lat: 24.4963,
    lng: 121.5349,
    description: '國家森林遊樂區蹦蹦車步道門票',
    closedDays: [],
    officialPriceTwd: 150,
    officialUrl: 'https://recreation.forest.gov.tw/Forest/RA?typ_id=0100001',
    wheelchairAndStrollerFriendly: false,
    stayMinutes: 240,
    tips: '非假日全票 150 元、假日 200 元；見晴懷古步道午後常起霧。',
  },
  {
    id: 'gov-forest-chihnan',
    name: '池南國家森林遊樂區',
    region: 'hualien_taitung',
    lat: 23.9242,
    lng: 121.5094,
    description: '花蓮國家森林遊樂區林業陳列館步道門票',
    closedDays: [],
    officialPriceTwd: 40,
    officialUrl: 'https://recreation.forest.gov.tw/Forest/RA?typ_id=0800002',
    wheelchairAndStrollerFriendly: true,
    stayMinutes: 120,
    tips: '鄰近鯉魚潭，非假日全票 40 元、假日 50 元，室內林業館可當雨備。',
  },
  {
    id: 'gov-forest-zhiben',
    name: '知本國家森林遊樂區',
    region: 'hualien_taitung',
    lat: 22.6887,
    lng: 120.9927,
    description: '台東國家森林遊樂區好漢坡步道溫泉泡腳池門票',
    closedDays: [],
    officialPriceTwd: 80,
    officialUrl: 'https://recreation.forest.gov.tw/Forest/RA?typ_id=0700001',
    wheelchairAndStrollerFriendly: true,
    stayMinutes: 150,
    tips: '非假日全票 80 元、假日 100 元，設有溫泉泡腳池與室內遊客中心。',
  },
  {
    id: 'gov-forest-kenting',
    name: '墾丁國家森林遊樂區',
    region: 'other_tw',
    lat: 21.9652,
    lng: 120.8136,
    description: '高位珊瑚礁熱帶林步道觀海樓門票',
    closedDays: [],
    officialPriceTwd: 100,
    officialUrl: 'https://recreation.forest.gov.tw/Forest/RA?typ_id=0600002',
    wheelchairAndStrollerFriendly: false,
    stayMinutes: 150,
    tips: '非假日全票 100 元、假日 150 元，觀海樓室內可遠眺三面海域。',
  },
  // 公立博物館與室內館舍（未附官方票價頁深層連結，統一標記 estimated_by_category）
  {
    id: 'gov-museum-npm',
    name: '國立故宮博物院北部院區',
    region: 'taipei',
    lat: 25.1024,
    lng: 121.5485,
    categoryHint: 'indoor_backup',
    description: '公立博物館室內展館歷史文物門票',
    closedDays: [1],
    wheelchairAndStrollerFriendly: true,
    stayMinutes: 150,
    tips: '週一休館；普通參觀券約 350 元，國人憑身分證優惠票約 150 元，出發前請查官網最新票價。',
  },
  {
    id: 'gov-museum-ntm',
    name: '國立臺灣博物館本館',
    region: 'taipei',
    lat: 25.0428,
    lng: 121.515,
    categoryHint: 'indoor_backup',
    description: '博物館室內展館歷史建築門票',
    closedDays: [1],
    wheelchairAndStrollerFriendly: true,
    stayMinutes: 90,
    tips: '週一休館；本館與古生物館聯票估計約 30 元，實際票價請以館方公告為準。',
  },
  {
    id: 'gov-museum-tmm',
    name: '臺南市美術館二館',
    region: 'tainan',
    lat: 22.9901,
    lng: 120.2007,
    categoryHint: 'indoor_backup',
    description: '美術館室內展館空調門票',
    closedDays: [1],
    wheelchairAndStrollerFriendly: true,
    stayMinutes: 110,
    tips: '週一休館；普通票估計約 150 元，全館無障礙動線完整，午後避暑與雨天首選。',
  },
  {
    id: 'gov-museum-nmth',
    name: '國立臺灣歷史博物館',
    region: 'tainan',
    lat: 23.0593,
    lng: 120.2351,
    categoryHint: 'indoor_backup',
    description: '博物館室內展館歷史常設展門票',
    closedDays: [1],
    wheelchairAndStrollerFriendly: true,
    stayMinutes: 120,
    tips: '週一休館；一般全票估計約 100 元，兒童廳適合親子放電。',
  },
  {
    id: 'gov-museum-penghu-living',
    name: '澎湖生活博物館（政府公開資訊整理）',
    region: 'penghu',
    lat: 23.5653,
    lng: 119.5802,
    categoryHint: 'indoor_backup',
    description: '澎湖博物館室內展館海洋文化門票',
    closedDays: [4],
    wheelchairAndStrollerFriendly: true,
    stayMinutes: 90,
    tips: '週四休館；全票估計約 80 元，東北季風或停航時最佳室內備案。',
  },
  {
    id: 'gov-museum-nmp-taitung',
    name: '國立臺灣史前文化博物館',
    region: 'hualien_taitung',
    lat: 22.7623,
    lng: 121.0937,
    categoryHint: 'indoor_backup',
    description: '台東博物館室內展館考古文化門票',
    closedDays: [1],
    wheelchairAndStrollerFriendly: true,
    stayMinutes: 120,
    tips: '週一休館；本館展示廳全票估計約 80 元，全館冷氣無障礙設施齊全。',
  },
  {
    id: 'gov-museum-kinmen-guningtou',
    name: '古寧頭戰史館',
    region: 'kinmen',
    lat: 24.4876,
    lng: 118.3137,
    categoryHint: 'indoor_backup',
    description: '金門國家公園室內展館歷史文化',
    closedDays: [],
    wheelchairAndStrollerFriendly: true,
    stayMinutes: 75,
    tips: '金門國家公園轄管免門票室內展館，介紹古寧頭戰役歷史與大型油畫。',
  },
  {
    id: 'gov-museum-matsu-folklore',
    name: '馬祖民俗文物館',
    region: 'matsu',
    lat: 26.1538,
    lng: 119.9478,
    categoryHint: 'indoor_backup',
    description: '南竿博物館室內展館閩東文化門票',
    closedDays: [1],
    wheelchairAndStrollerFriendly: true,
    stayMinutes: 75,
    tips: '週一休館；濃霧或風浪偏大無法出海時很適合安排，實際票價請查館方公告。',
  },
  {
    id: 'gov-museum-green-island-park',
    name: '白色恐怖綠島紀念園區',
    region: 'green_island',
    lat: 22.6746,
    lng: 121.4959,
    categoryHint: 'indoor_backup',
    description: '綠島室內展館歷史文化人權博物館',
    closedDays: [],
    wheelchairAndStrollerFriendly: true,
    stayMinutes: 90,
    tips: '國家人權博物館轄管免門票園區，展間有空調且動線平緩，可作綠島室內雨備。',
  },
  // 全台觀光夜市清單（政府開放資料，價位依類別推估標記 estimated_by_category）
  {
    id: 'gov-nightmarket-ningxia',
    name: '寧夏觀光夜市',
    region: 'taipei',
    lat: 25.0558,
    lng: 121.5153,
    categoryHint: 'food',
    description: '台北觀光夜市小吃芋丸蚵仔煎豆花',
    closedDays: [],
    wheelchairAndStrollerFriendly: true,
    stayMinutes: 75,
    tips: '傍晚 17:30 後陸續開攤，建議避開週六 19:30 最尖峰時段。',
  },
  {
    id: 'gov-nightmarket-raohe',
    name: '饒河街觀光夜市',
    region: 'taipei',
    lat: 25.0509,
    lng: 121.5775,
    categoryHint: 'food',
    description: '台北觀光夜市胡椒餅小吃藥燉排骨',
    closedDays: [],
    wheelchairAndStrollerFriendly: true,
    stayMinutes: 80,
    tips: '捷運松山站步行 3 分鐘即達，單條直路動線單純。',
  },
  {
    id: 'gov-nightmarket-garden',
    name: '台南花園夜市',
    region: 'tainan',
    lat: 23.0108,
    lng: 120.2001,
    categoryHint: 'food',
    description: '台南觀光夜市小吃二師兄滷味冰店',
    closedDays: [1, 2, 3, 5],
    wheelchairAndStrollerFriendly: true,
    stayMinutes: 90,
    tips: '每週四、六、日營業，其餘天數休市。',
  },
  {
    id: 'gov-nightmarket-dongdamen',
    name: '花蓮東大門國際觀光夜市',
    region: 'hualien_taitung',
    lat: 23.9746,
    lng: 121.6119,
    categoryHint: 'food',
    description: '花蓮觀光夜市小吃原住民一條街烤玉米',
    closedDays: [],
    wheelchairAndStrollerFriendly: true,
    stayMinutes: 90,
    tips: '腹地寬敞平坦，推嬰兒車或輪椅逛夜市非常輕鬆。',
  },
  {
    id: 'gov-nightmarket-taitung',
    name: '台東觀光夜市（正氣路）',
    region: 'hualien_taitung',
    lat: 22.7544,
    lng: 121.1496,
    categoryHint: 'food',
    description: '台東觀光夜市小吃烤肉刈包冰店',
    closedDays: [0, 1, 2, 3],
    wheelchairAndStrollerFriendly: true,
    stayMinutes: 75,
    tips: '每週四、五、六營業，鄰近鐵花村音樂聚落。',
  },
  // 離島與本島常見付費體驗（確定性規則標記 paid_experience + estimated_by_category）
  {
    id: 'gov-exp-penghu-snorkel',
    name: '澎湖七美月鯉灣浮潛體驗',
    region: 'penghu',
    lat: 23.2046,
    lng: 119.4316,
    description: '澎湖珊瑚礁海域浮潛體驗教練導覽',
    closedDays: [],
    wheelchairAndStrollerFriendly: false,
    stayMinutes: 120,
    tips: '實際價格依店家與季節微調，須配合海象黃綠燈成行。',
  },
  {
    id: 'gov-exp-xlq-turtle-snorkel',
    name: '小琉球花瓶岩海龜浮潛體驗',
    region: 'xiaoliuqiu',
    lat: 22.3563,
    lng: 120.3814,
    description: '小琉球浮潛看綠蠵龜含裝備與水下攝影',
    closedDays: [],
    wheelchairAndStrollerFriendly: false,
    stayMinutes: 110,
    tips: '禁止觸摸海龜並建議使用海洋友善防曬乳。',
  },
  {
    id: 'gov-exp-hualien-whale',
    name: '花蓮港賞鯨豚生態航程',
    region: 'hualien_taitung',
    lat: 23.9917,
    lng: 121.6305,
    description: '花蓮海域賞鯨船航程解說',
    closedDays: [],
    wheelchairAndStrollerFriendly: false,
    stayMinutes: 150,
    tips: '4 至 10 月海象較穩，易暈船者建議提早 30 分鐘服藥。',
  },
  {
    id: 'gov-exp-orchid-diving',
    name: '蘭嶼八代灣體驗潛水',
    region: 'orchid_island',
    lat: 22.0238,
    lng: 121.5592,
    description: '蘭嶼清澈海域體驗潛水一對一教練',
    closedDays: [],
    wheelchairAndStrollerFriendly: false,
    stayMinutes: 150,
    tips: '潛水後 18 小時內不宜搭乘飛機，請排在前兩天。',
  },
  {
    id: 'gov-exp-green-island-sup',
    name: '綠島石朗海域 SUP 立槳日出團',
    region: 'green_island',
    lat: 22.6525,
    lng: 121.4743,
    description: '綠島石朗灣 SUP 立槳體驗',
    closedDays: [],
    wheelchairAndStrollerFriendly: false,
    stayMinutes: 120,
    tips: '清晨風浪最小，請依教練指示穿著救生衣。',
  },
];

// NOTE: 尚未透過 Overpass API 實抓前，不寫死虛構的 OSM 節點資料；
// normalizeOsmElement 與 parseOsmClosedDays 保留供後續實接 Overpass 時呼叫。

// ============================================================================
// 6. Pool Builder & Deduplication
// ============================================================================

const PRICE_SOURCE_PRIORITY: Record<PriceSource, number> = {
  official: 3,
  curated: 2,
  estimated_by_category: 1,
  google_price_level: 1,
  web_search: 1,
  user_input: 1,
};

const SOURCE_PRIORITY: Record<CuratedSpot['source'], number> = {
  curated: 5,
  gov_open: 4,
  tdx_v2: 3,
  osm: 2,
  google_places: 1,
  web_search: 1,
  user_input: 1,
};

function sanitizeImportedSpot(spot: CuratedSpot): CuratedSpot {
  const parsed = CuratedSpotSchema.parse(spot);
  const cleanedName = cleanDisplayName(parsed.name);

  if (parsed.priceSource === 'official' && !isVerifiedOfficialPriceUrl(parsed.priceSourceUrl)) {
    const { priceSourceUrl: _droppedUrl, ...rest } = parsed;
    return CuratedSpotSchema.parse({
      ...rest,
      name: cleanedName,
      priceSource: 'estimated_by_category',
    });
  }

  return cleanedName === parsed.name
    ? parsed
    : CuratedSpotSchema.parse({ ...parsed, name: cleanedName });
}

function shouldPreferCandidate(existing: CuratedSpot, candidate: CuratedSpot): boolean {
  const existingPriceRank = PRICE_SOURCE_PRIORITY[existing.priceSource ?? 'curated'];
  const candidatePriceRank = PRICE_SOURCE_PRIORITY[candidate.priceSource ?? 'curated'];
  if (candidatePriceRank !== existingPriceRank) {
    return candidatePriceRank > existingPriceRank;
  }
  return SOURCE_PRIORITY[candidate.source] > SOURCE_PRIORITY[existing.source];
}

function normalizeSpotNameKey(region: RegionCode, name: string): string {
  return `${region}:${name.replace(/[\s（）()\-_・]/g, '').toLowerCase()}`;
}

export function buildSpotPool(options?: {
  curatedSpots?: CuratedSpot[];
  govOpenSpots?: GovOpenSpotInput[];
  osmElements?: OsmOverpassElement[];
  tdxSpots?: TdxTourismSpotInput[];
  extraSpots?: CuratedSpot[];
}): CuratedSpot[] {
  const curated = options?.curatedSpots ?? CURATED_SPOTS;
  const govInputs = options?.govOpenSpots ?? GOV_OPEN_SEED_SPOTS;
  const osmInputs = options?.osmElements ?? [];
  const tdxInputs = options?.tdxSpots ?? [];
  const extraInputs = options?.extraSpots ?? [];

  const allCandidates: CuratedSpot[] = [
    ...curated.map((spot) => sanitizeImportedSpot(spot)),
    ...govInputs.map((item) => normalizeGovOpenSpot(item)),
    ...extraInputs.map((spot) => sanitizeImportedSpot(spot)),
  ];

  for (const item of tdxInputs) {
    const normalized = normalizeTdxV2Spot(item);
    if (normalized) allCandidates.push(normalized);
  }
  for (const el of osmInputs) {
    const normalized = normalizeOsmElement(el);
    if (normalized) allCandidates.push(normalized);
  }

  // Deduplicate by (region, normalizedName), preferring official/curated priceSource then source priority
  const deduped = new Map<string, CuratedSpot>();
  for (const spot of allCandidates) {
    const key = normalizeSpotNameKey(spot.region, spot.name);
    const existing = deduped.get(key);
    if (!existing || shouldPreferCandidate(existing, spot)) {
      deduped.set(key, spot);
    }
  }

  const finalList = Array.from(deduped.values()).sort((a, b) =>
    a.region === b.region
      ? a.id.localeCompare(b.id)
      : a.region.localeCompare(b.region)
  );

  // Full schema validation before export
  return z.array(CuratedSpotSchema).parse(finalList);
}

export async function writeSpotPoolFile(options?: {
  outputPath?: string;
  tdxSpots?: TdxTourismSpotInput[];
  osmElements?: OsmOverpassElement[];
}): Promise<CuratedSpot[]> {
  const spots = buildSpotPool({
    tdxSpots: options?.tdxSpots,
    osmElements: options?.osmElements,
  });

  const outputPath =
    options?.outputPath ?? resolve(process.cwd(), 'data/static/spots-pool.json');
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(spots, null, 2)}\n`, 'utf-8');
  return spots;
}

const isCliEntry =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCliEntry) {
  (async () => {
    let tdxSpots: TdxTourismSpotInput[] = [];
    let osmElements: OsmOverpassElement[] = [];
    const clientId = process.env.TDX_CLIENT_ID?.trim();
    const clientSecret = process.env.TDX_CLIENT_SECRET?.trim();

    if (process.argv.includes('--live-tdx') && clientId && clientSecret) {
      console.log('[spot-pool] 開始以 >= 15 秒限流抓取 TDX 觀光 V2.1...');
      tdxSpots = await fetchTdxTourismBatch({ clientId, clientSecret });
    }

    if (process.argv.includes('--live-osm')) {
      console.log('[spot-pool] 開始以限速與 User-Agent 查詢 OSM Overpass...');
      osmElements = await fetchOsmOverpassSpots({
        onLog: (msg) => console.log(msg),
      });
    }

    const spots = await writeSpotPoolFile({ tdxSpots, osmElements });
    console.log(
      `[spot-pool] 已驗證並輸出 ${spots.length} 筆靜態資料池景點至 data/static/spots-pool.json`
    );
  })().catch((err) => {
    console.error('[spot-pool] 產出靜態資料池失敗：', err);
    process.exitCode = 1;
  });
}
