import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CuratedSpotSchema, type CuratedSpot, type RegionCode, type SpotTag } from '../../schema/trip';
import { PENGHU_SPOTS } from '../../data/curated/penghu';
import { XIAOLIUQIU_SPOTS } from '../../data/curated/xiaoliuqiu';
import { TAINAN_SPOTS } from '../../data/curated/tainan';
import { HUALIEN_TAITUNG_SPOTS } from '../../data/curated/hualien_taitung';
import { TAIPEI_SPOTS } from '../../data/curated/taipei';
import { OTHER_ISLANDS_SPOTS } from '../../data/curated/islands_other';
import { isFreeTicket, parseClosedDays } from './parse-open-time';
import {
  ALL_22_REGIONS,
  MAINLAND_AND_PENGHU_REGIONS,
  REGION_BBOX,
  SMALL_ISLAND_REGIONS,
  classifySpotTags,
  haversineMeters,
  isCoordInRegion,
  isCrossSourceDuplicate,
  mapTaiwanRegion,
  normalizeTwText,
  type EntityRegionCode,
} from './tag-classifier';

const TOURISM_ATTR_URL = 'https://data.gov.tw/dataset/7777';
const TOURISM_REST_URL = 'https://data.gov.tw/dataset/7779';
const MOA_FARM_URL = 'https://data.moa.gov.tw/Service/OpenData/ODwsv/ODwsvQualityFarm.aspx';
const BOCH_MONUMENT_URL = 'https://data.boch.gov.tw/opendata/v2/assetsCase/1.1.json';
const BOCH_HISTORIC_URL = 'https://data.boch.gov.tw/opendata/v2/assetsCase/1.2.json';
const OVERPASS_ENDPOINTS = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
];
const OVERPASS_USER_AGENT = 'tw-trip-planner/1.0 (+https://github.com/AAAaron-pro/tw_travel_plan)';

const DEFAULT_TOURISM_RAW_DIR = path.join(
  process.env.LOCALAPPDATA ?? '',
  'Temp',
  'tw-gov-open-spots',
  'extracted'
);
const DEFAULT_EXTRA_RAW_DIR = path.join(process.env.LOCALAPPDATA ?? '', 'Temp', 'tw-spot-tags-raw');
const REGIONS_OUT_DIR = path.resolve(process.cwd(), 'data/regions');
const SPOTS_POOL_PATH = path.resolve(process.cwd(), 'data/static/spots-pool.json');

// 優先向 Overpass 補抓餐飲／咖啡／商店／景點偏少的地區，讓本島與離島都具備多元類別
const OSM_FETCH_REGIONS: EntityRegionCode[] = [
  'keelung',
  'taipei',
  'new_taipei',
  'yilan',
  'kaohsiung',
  'pingtung',
  'penghu',
  'kinmen',
  'matsu',
  'xiaoliuqiu',
  'green_island',
  'orchid_island',
];

const REGION_FALLBACK_AREA: Record<EntityRegionCode, string> = {
  taipei: '台北市',
  new_taipei: '新北市',
  keelung: '基隆市',
  taoyuan: '桃園市',
  hsinchu: '新竹',
  miaoli: '苗栗縣',
  taichung: '台中市',
  changhua: '彰化縣',
  nantou: '南投縣',
  yunlin: '雲林縣',
  chiayi: '嘉義',
  tainan: '台南市',
  kaohsiung: '高雄市',
  pingtung: '屏東縣',
  yilan: '宜蘭縣',
  hualien_taitung: '花東',
  penghu: '澎湖縣',
  kinmen: '金門縣',
  matsu: '連江縣',
  xiaoliuqiu: '琉球鄉',
  green_island: '綠島鄉',
  orchid_island: '蘭嶼鄉',
};

const EXCLUDED_KEYWORDS_RE =
  /公廁|廁所|停車場|服務區|加油站|暫停開放|暫時關閉|已歇業|歇業|已停業|停業|不對外開放|不開放參觀/;
const INDOOR_NAME_RE =
  /博物館|美術館|展覽館|文化館|紀念館|遊客中心|文物館|故事館|科學館|水族館|百貨|購物中心|商場|圖書館|藝文中心|觀光工廠|演藝廳/;

const WEEKDAY_EN_MAP: Record<string, number> = {
  Sunday: 0,
  Monday: 1,
  Tuesday: 2,
  Wednesday: 3,
  Thursday: 4,
  Friday: 5,
  Saturday: 6,
};

type RawServiceTimeEntry = {
  Name?: string | null;
  ServiceDays?: string[] | null;
  EffectiveDate?: string | null;
  ExpireDate?: string | null;
};

type RawAttraction = {
  AttractionID: string;
  AttractionName: string;
  Description?: string | null;
  PositionLat?: number | null;
  PositionLon?: number | null;
  AttractionClasses?: Array<number | string> | null;
  PostalAddress?: { City?: string | null; Town?: string | null } | null;
  ServiceTimeInfo?: string | null;
  ServiceStatus?: number | null;
  FeeInfo?: string | null;
  WebsiteURL?: string | null;
};

type RawRestaurant = {
  RestaurantID: string;
  RestaurantName: string;
  Description?: string | null;
  PositionLat?: number | null;
  PositionLon?: number | null;
  CuisineClasses?: Array<number | string> | null;
  PostalAddress?: { City?: string | null; Town?: string | null } | null;
  ServiceTimeInfo?: string | null;
  ServiceStatus?: number | null;
  WebsiteURL?: string | null;
};

type RawMoaFarm = {
  FarmNm_CH?: string | null;
  Feature_CH?: string | null;
  County?: string | null;
  Township?: string | null;
  Address_CH?: string | null;
  WebURL?: string | null;
  Latitude?: string | number | null;
  Longitude?: string | number | null;
};

type RawBochAsset = {
  caseId: string;
  caseName: string;
  assetsTypes?: Array<{ code?: string; name?: string }> | null;
  pastHistory?: string | null;
  addresses?: Array<{ cityName?: string; distName?: string; address?: string }> | null;
  latitude?: number | null;
  longitude?: number | null;
  openUpTime?: string | null;
  openVisitType?: string | number | null;
  isOpenVisit?: boolean | null;
  isCharge?: boolean | null;
  caseUrl?: string | null;
};

type RawOsmElement = {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
};

export type ExclusionCounters = {
  outsideRegions: number;
  inactiveOrClosed: number;
  emptyOrExcludedName: number;
  invalidCoord: number;
  duplicateNameOrSameCatDist: number;
  notSelectedQuota: number;
};

export type RegionSourceBreakdown = {
  curated: number;
  tourism: number;
  moa_farm: number;
  boch: number;
  osm: number;
};

type OriginTag = keyof RegionSourceBreakdown;

type CandidateRecord = {
  spot: CuratedSpot;
  origin: OriginTag;
  priority: number; // 0=curated, 1=tourism, 2=moa_farm, 3=boch, 4=osm
  score: number;
};

function loadJsonFile<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '')) as T;
}

function isValidHttpUrl(url: string | null | undefined): string | undefined {
  const trimmed = (url ?? '').trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname) {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function truncateTips(text: string | null | undefined, maxLen = 60): string | undefined {
  if (!text) return undefined;
  const cleaned = text
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return undefined;
  const firstSentenceMatch = /^[^。！？!?]+[。！？!?]?/.exec(cleaned);
  const candidate = (firstSentenceMatch?.[0] ?? cleaned).trim();
  if (!candidate) return undefined;
  if (candidate.length <= maxLen) return candidate;
  return `${candidate.slice(0, maxLen - 1).trimEnd()}…`;
}

function parseStructuredServiceTimes(entries: RawServiceTimeEntry[] | undefined): {
  closedDays: number[];
  hoursVerified: boolean;
} {
  if (!entries || entries.length === 0) return { closedDays: [], hoursVerified: false };
  const closedSet = new Set<number>();
  const openSet = new Set<number>();
  let hasClosedLabel = false;
  let hasSeasonal = false;

  for (const e of entries) {
    if (e.EffectiveDate || e.ExpireDate) {
      hasSeasonal = true;
      continue;
    }
    const days = (e.ServiceDays ?? [])
      .map((d) => WEEKDAY_EN_MAP[d])
      .filter((n): n is number => n !== undefined);
    if ((e.Name ?? '').includes('公休') || (e.Name ?? '').includes('休館')) {
      hasClosedLabel = true;
      for (const d of days) closedSet.add(d);
    } else {
      for (const d of days) openSet.add(d);
    }
  }

  if (hasClosedLabel && closedSet.size > 0) {
    return { closedDays: [...closedSet].sort((a, b) => a - b), hoursVerified: true };
  }
  if (!hasSeasonal && openSet.size > 0 && openSet.size <= 7) {
    const inferred: number[] = [];
    for (let d = 0; d <= 6; d += 1) if (!openSet.has(d)) inferred.push(d);
    return { closedDays: inferred, hoursVerified: true };
  }
  return { closedDays: [], hoursVerified: false };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// 都會區預設查核心熱區 bbox，避免大範圍 Overpass 逾時
const OSM_QUERY_BBOX_OVERRIDE: Partial<Record<EntityRegionCode, { minLat: number; minLng: number; maxLat: number; maxLng: number }>> = {
  taipei: { minLat: 25.00, minLng: 121.49, maxLat: 25.13, maxLng: 121.62 },
  new_taipei: { minLat: 24.92, minLng: 121.38, maxLat: 25.25, maxLng: 121.92 },
  kaohsiung: { minLat: 22.55, minLng: 120.24, maxLat: 22.75, maxLng: 120.42 },
};

async function fetchOsmForRegion(region: EntityRegionCode, cacheDir: string): Promise<RawOsmElement[]> {
  const cachePath = path.join(cacheDir, 'osm', `${region}.json`);
  if (fs.existsSync(cachePath)) {
    const cached = loadJsonFile<{ elements?: RawOsmElement[] }>(cachePath);
    if (Array.isArray(cached.elements) && cached.elements.length > 0) {
      return cached.elements;
    }
  }

  const b = OSM_QUERY_BBOX_OVERRIDE[region] ?? REGION_BBOX[region];
  const bbox = `${b.minLat},${b.minLng},${b.maxLat},${b.maxLng}`;
  // 採索引友善的精確比對 node 查詢（避免 regex 與大型 way/relation 計算 center 逾時）
  const query = `[out:json][timeout:30];(
node["amenity"="cafe"]["name"](${bbox});
node["amenity"="restaurant"]["name"](${bbox});
node["shop"="bakery"]["name"](${bbox});
node["shop"="gift"]["name"](${bbox});
node["tourism"="viewpoint"]["name"](${bbox});
node["tourism"="attraction"]["name"](${bbox});
node["tourism"="museum"]["name"](${bbox});
node["leisure"="park"]["name"](${bbox});
node["natural"="beach"]["name"](${bbox});
);out 400;`;

  for (let attempt = 0; attempt < OVERPASS_ENDPOINTS.length; attempt += 1) {
    const endpoint = OVERPASS_ENDPOINTS[attempt];
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 35_000);
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'User-Agent': OVERPASS_USER_AGENT,
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (resp.ok) {
        const json = (await resp.json()) as { elements?: RawOsmElement[] };
        const elements = Array.isArray(json.elements) ? json.elements : [];
        fs.mkdirSync(path.dirname(cachePath), { recursive: true });
        fs.writeFileSync(cachePath, JSON.stringify({ region, fetchedAt: new Date().toISOString(), elements }), 'utf8');
        console.log(`[OSM] ${region}: fetched ${elements.length} elements via ${new URL(endpoint).host}`);
        await sleep(3200);
        return elements;
      }
      console.warn(`[OSM] ${region}: HTTP ${resp.status} from ${new URL(endpoint).host}`);
    } catch (err) {
      console.warn(`[OSM] ${region}: error from ${new URL(endpoint).host}:`, (err as Error).message);
    }
    await sleep(3500);
  }
  console.warn(`[OSM] ${region}: all Overpass endpoints failed, will rely on local fallback if available`);
  return [];
}

function estimateCostForCategory(category: CuratedSpot['category']): number {
  if (category === 'food') return 250;
  if (category === 'indoor_backup') return 50;
  return 100;
}

function inferCategoryFromOsm(tags: Record<string, string>): { category: CuratedSpot['category']; isIndoor: boolean } {
  const amenity = tags.amenity ?? '';
  const tourism = tags.tourism ?? '';
  const shop = tags.shop ?? '';
  if (
    amenity === 'cafe' ||
    amenity === 'restaurant' ||
    amenity === 'fast_food' ||
    amenity === 'food_court' ||
    amenity === 'ice_cream' ||
    shop === 'bakery' ||
    shop === 'pastry' ||
    shop === 'confectionery' ||
    shop === 'tea' ||
    shop === 'coffee'
  ) {
    return { category: 'food', isIndoor: false };
  }
  if (
    tourism === 'museum' ||
    tourism === 'gallery' ||
    tourism === 'aquarium' ||
    amenity === 'arts_centre' ||
    amenity === 'library' ||
    shop === 'mall' ||
    shop === 'department_store'
  ) {
    return { category: 'indoor_backup', isIndoor: true };
  }
  return { category: 'sightseeing', isIndoor: false };
}

function pickNearestArea(
  lat: number,
  lng: number,
  townAnchors: Array<{ lat: number; lng: number; town: string }>,
  fallback: string
): string {
  let bestDist = Infinity;
  let bestTown = '';
  for (const a of townAnchors) {
    const d = haversineMeters(lat, lng, a.lat, a.lng);
    if (d < bestDist) {
      bestDist = d;
      bestTown = a.town;
    }
  }
  return bestTown && bestDist <= 20_000 ? bestTown : fallback;
}

function selectDiverseRegionSpots(
  region: EntityRegionCode,
  candidates: CandidateRecord[],
  targetMax: number,
  counters: ExclusionCounters
): { selected: CuratedSpot[]; breakdown: RegionSourceBreakdown } {
  const curated = candidates.filter((c) => c.origin === 'curated');
  const others = candidates.filter((c) => c.origin !== 'curated');

  // 非手工精選依來源優先序＋資訊完整度排序
  others.sort((a, b) => a.priority - b.priority || b.score - a.score || a.spot.id.localeCompare(b.spot.id));

  const picked: CandidateRecord[] = [];
  const usedIds = new Set<string>();

  const dupBefore = counters.duplicateNameOrSameCatDist;
  const tryPick = (cand: CandidateRecord, allowSkipDup = true): boolean => {
    if (usedIds.has(cand.spot.id)) return false;
    if (allowSkipDup) {
      // 同類別距離閾值設為 60m（名稱包含與複合切片仍完全攔截），避免基隆廟口／馬公市區等密集街區合法店家被誤殺
      const dup = picked.some((p) => isCrossSourceDuplicate(cand.spot, p.spot, 60));
      if (dup) {
        counters.duplicateNameOrSameCatDist += 1;
        return false;
      }
    }
    usedIds.add(cand.spot.id);
    picked.push(cand);
    return true;
  };

  // 1. 57 筆手工精選全部保留，最優先、不被覆蓋
  for (const c of curated) tryPick(c, false);

  // 2. 分類分桶並按配額挑選，確保餐飲／室內／景點均衡
  const sightseeingPool = others.filter((c) => c.spot.category === 'sightseeing');
  const foodPool = others.filter((c) => c.spot.category === 'food');
  const indoorPool = others.filter((c) => c.spot.category === 'indoor_backup');

  const isSmallIsland = SMALL_ISLAND_REGIONS.includes(region);
  const effectiveMax = isSmallIsland ? 350 : targetMax;

  // 若為本島+澎湖（目標 340），先保底多元配額（景點 180、餐飲 100、室內 45），再補到 effectiveMax
  const quotaSight = isSmallIsland ? effectiveMax : Math.round(effectiveMax * 0.54);
  const quotaFood = isSmallIsland ? effectiveMax : Math.round(effectiveMax * 0.30);
  const quotaIndoor = isSmallIsland ? effectiveMax : Math.max(30, effectiveMax - quotaSight - quotaFood);

  // 第一輪：在每個分類內優先補齊稀有／高價值多元標籤（afternoon_tea, night_market, seafood, old_street, souvenir, hot_spring, diy_experience, beach, night_view, family）
  const pickFromPool = (pool: CandidateRecord[], limit: number) => {
    let added = 0;
    // 先確保各來源都能進場：Tourism 之外保留少量 MOA 農場／BOCH 古蹟／OSM 咖啡餐廳配額
    for (const item of pool) {
      if (picked.length >= effectiveMax || added >= limit) break;
      if (tryPick(item)) added += 1;
    }
  };

  // 優先各取前幾筆多樣性：MOA 農場與 OSM 咖啡廳在排序上低於觀光署，因此在「food / sightseeing」內交錯挑出
  const interleaveDiversified = (pool: CandidateRecord[], maxTake: number): CandidateRecord[] => {
    const byOrigin: Record<OriginTag, CandidateRecord[]> = {
      curated: [],
      tourism: [],
      moa_farm: [],
      boch: [],
      osm: [],
    };
    for (const c of pool) byOrigin[c.origin].push(c);

    const ordered: CandidateRecord[] = [];
    // 優先確保文化資產與休閒農場與 OSM 多元店家都有代表，但不壓過觀光署主體
    const capTourism = Math.round(maxTake * 0.72);
    const capMoa = Math.min(byOrigin.moa_farm.length, Math.max(12, Math.round(maxTake * 0.1)));
    const capBoch = Math.min(byOrigin.boch.length, Math.max(25, Math.round(maxTake * 0.16)));
    const capOsm = Math.min(byOrigin.osm.length, Math.max(35, Math.round(maxTake * 0.25)));

    ordered.push(...byOrigin.tourism.slice(0, capTourism));
    ordered.push(...byOrigin.moa_farm.slice(0, capMoa));
    ordered.push(...byOrigin.boch.slice(0, capBoch));
    ordered.push(...byOrigin.osm.slice(0, capOsm));

    // 後面補上剩餘候選
    ordered.push(...byOrigin.tourism.slice(capTourism));
    ordered.push(...byOrigin.moa_farm.slice(capMoa));
    ordered.push(...byOrigin.boch.slice(capBoch));
    ordered.push(...byOrigin.osm.slice(capOsm));
    return ordered;
  };

  if (isSmallIsland) {
    pickFromPool([...sightseeingPool, ...foodPool, ...indoorPool], effectiveMax);
  } else {
    pickFromPool(interleaveDiversified(foodPool, quotaFood), quotaFood);
    pickFromPool(interleaveDiversified(indoorPool, quotaIndoor), quotaIndoor);
    pickFromPool(interleaveDiversified(sightseeingPool, quotaSight), quotaSight);

    // 若某些類別不足導致未達目標數，從全部剩餘候選補齊
    if (picked.length < effectiveMax) {
      const remaining = [...sightseeingPool, ...foodPool, ...indoorPool].filter((c) => !usedIds.has(c.spot.id));
      for (const item of remaining) {
        if (picked.length >= effectiveMax) break;
        tryPick(item);
      }
    }
  }

  const dupAdded = counters.duplicateNameOrSameCatDist - dupBefore;
  counters.notSelectedQuota += Math.max(0, candidates.length - picked.length - dupAdded);

  const breakdown: RegionSourceBreakdown = { curated: 0, tourism: 0, moa_farm: 0, boch: 0, osm: 0 };
  for (const p of picked) breakdown[p.origin] += 1;

  // 排序穩定化（手工精選在前，其餘依類別與 id）
  picked.sort((a, b) => {
    if (a.origin === 'curated' && b.origin !== 'curated') return -1;
    if (a.origin !== 'curated' && b.origin === 'curated') return 1;
    return a.spot.category.localeCompare(b.spot.category) || a.spot.id.localeCompare(b.spot.id);
  });

  return { selected: picked.map((p) => p.spot), breakdown };
}

function generateRegionsIndexTs(counts: Record<RegionCode, number>): string {
  const entries = ALL_22_REGIONS.map(
    (r) => `  ${r}: () => import('./${r}.json').then((m) => m.default as CuratedSpot[]),`
  ).join('\n');
  const countLines = (Object.keys(counts) as RegionCode[])
    .map((r) => `  ${r}: ${counts[r]},`)
    .join('\n');

  return `// 本檔由 services/scripts/build-all-regions.ts 自動產生，請勿手動修改。
// 各區景點資料採動態 import() 懶載入，避免主 JS bundle 膨脹超過 250 KB gzip。
import type { CuratedSpot, RegionCode } from '../../schema/trip';

const REGION_LOADERS: Partial<Record<RegionCode, () => Promise<CuratedSpot[]>>> = {
${entries}
};

export const REGION_SPOT_COUNTS: Record<RegionCode, number> = {
${countLines}
};

const regionCache = new Map<RegionCode, CuratedSpot[]>();

export async function loadSpotsByRegion(region: RegionCode): Promise<CuratedSpot[]> {
  const cached = regionCache.get(region);
  if (cached) return cached;
  const loader = REGION_LOADERS[region];
  if (!loader) return [];
  const loaded = await loader();
  regionCache.set(region, loaded);
  return loaded;
}

export function clearRegionSpotCache(): void {
  regionCache.clear();
}
`;
}

export async function runBuildAllRegions(options?: { skipNetwork?: boolean }): Promise<void> {
  const tourismDir = DEFAULT_TOURISM_RAW_DIR;
  const extraDir = DEFAULT_EXTRA_RAW_DIR;
  fs.mkdirSync(REGIONS_OUT_DIR, { recursive: true });
  fs.mkdirSync(path.join(extraDir, 'osm'), { recursive: true });

  const counters: ExclusionCounters = {
    outsideRegions: 0,
    inactiveOrClosed: 0,
    emptyOrExcludedName: 0,
    invalidCoord: 0,
    duplicateNameOrSameCatDist: 0,
    notSelectedQuota: 0,
  };

  const candidatesByRegion = new Map<EntityRegionCode, CandidateRecord[]>();
  const townAnchorsByRegion = new Map<EntityRegionCode, Array<{ lat: number; lng: number; town: string }>>();
  const allAnchors: Array<{ lat: number; lng: number; region: EntityRegionCode; town: string }> = [];
  for (const r of ALL_22_REGIONS) {
    candidatesByRegion.set(r, []);
    townAnchorsByRegion.set(r, []);
  }

  const pushAnchor = (region: EntityRegionCode, lat: number, lng: number, town: string | null | undefined) => {
    const cleanTown = normalizeTwText(town);
    if (cleanTown) {
      townAnchorsByRegion.get(region)!.push({ lat, lng, town: cleanTown });
      allAnchors.push({ lat, lng, region, town: cleanTown });
    }
  };

  const globalSeenIds = new Set<string>();
  const pushCandidate = (region: EntityRegionCode, record: CandidateRecord) => {
    if (globalSeenIds.has(record.spot.id)) return;
    globalSeenIds.add(record.spot.id);
    candidatesByRegion.get(region)!.push(record);
  };

  // --- Source 0: 57 筆手工精選（最優先，保留原本 id 與核心欄位，補齊 tags / area）---
  const curatedAll: CuratedSpot[] = [
    ...PENGHU_SPOTS,
    ...XIAOLIUQIU_SPOTS,
    ...TAINAN_SPOTS,
    ...HUALIEN_TAITUNG_SPOTS,
    ...TAIPEI_SPOTS,
    ...OTHER_ISLANDS_SPOTS,
  ];

  // 先載入觀光署 JSON，以建立各地區座標 → 鄉鎮市區對照表
  const attrData = loadJsonFile<{ Attractions: RawAttraction[] }>(path.join(tourismDir, 'AttractionList.json'));
  const restData = loadJsonFile<{ Restaurants: RawRestaurant[] }>(path.join(tourismDir, 'RestaurantList.json'));
  const attrTimeMap = new Map<string, RawServiceTimeEntry[]>();
  const restTimeMap = new Map<string, RawServiceTimeEntry[]>();
  const attrFeeMap = new Map<string, Array<{ Price?: number | null; Name?: string | null }>>();

  const attrTimePath = path.join(tourismDir, 'AttractionServiceTimeList.json');
  if (fs.existsSync(attrTimePath)) {
    const raw = loadJsonFile<{ AttractionServiceTimes: Array<{ AttractionID: string; ServiceTimes?: RawServiceTimeEntry[] }> }>(attrTimePath);
    for (const item of raw.AttractionServiceTimes) if (item.ServiceTimes) attrTimeMap.set(item.AttractionID, item.ServiceTimes);
  }
  const restTimePath = path.join(tourismDir, 'RestaurantServiceTimeList.json');
  if (fs.existsSync(restTimePath)) {
    const raw = loadJsonFile<{ RestaurantServiceTimes: Array<{ RestaurantID: string; ServiceTimes?: RawServiceTimeEntry[] }> }>(restTimePath);
    for (const item of raw.RestaurantServiceTimes) if (item.ServiceTimes) restTimeMap.set(item.RestaurantID, item.ServiceTimes);
  }
  const attrFeePath = path.join(tourismDir, 'AttractionFeeList.json');
  if (fs.existsSync(attrFeePath)) {
    const raw = loadJsonFile<{ AttractionFees: Array<{ AttractionID: string; Fees?: Array<{ Price?: number | null; Name?: string | null }> }> }>(attrFeePath);
    for (const item of raw.AttractionFees) if (item.Fees) attrFeeMap.set(item.AttractionID, item.Fees);
  }

  for (const a of attrData.Attractions) {
    const region = mapTaiwanRegion(a.PostalAddress?.City, a.PostalAddress?.Town);
    if (region && isCoordInRegion(region, a.PositionLat, a.PositionLon)) {
      pushAnchor(region, a.PositionLat, a.PositionLon as number, a.PostalAddress?.Town);
    }
  }
  for (const r of restData.Restaurants) {
    const region = mapTaiwanRegion(r.PostalAddress?.City, r.PostalAddress?.Town);
    if (region && isCoordInRegion(region, r.PositionLat, r.PositionLon)) {
      pushAnchor(region, r.PositionLat, r.PositionLon as number, r.PostalAddress?.Town);
    }
  }

  for (const spot of curatedAll) {
    const region = spot.region as EntityRegionCode;
    const area =
      spot.area ??
      pickNearestArea(spot.lat, spot.lng, townAnchorsByRegion.get(region) ?? [], REGION_FALLBACK_AREA[region]);
    const tags = classifySpotTags({
      name: spot.name,
      description: spot.tips,
      category: spot.category,
      source: spot.source,
      isIndoor: spot.isIndoor,
      wheelchairAndStrollerFriendly: spot.wheelchairAndStrollerFriendly,
      estimatedCostTwd: spot.estimatedCostTwd,
      priceSource: spot.priceSource,
      existingTags: spot.tags,
    });
    const enriched = CuratedSpotSchema.parse({ ...spot, area, tags });
    pushCandidate(region, { spot: enriched, origin: 'curated', priority: 0, score: 1000 });
  }

  // --- Source 1: 交通部觀光署 V2.1 景點 + 餐飲 ---
  for (const raw of attrData.Attractions) {
    const region = mapTaiwanRegion(raw.PostalAddress?.City, raw.PostalAddress?.Town);
    if (!region) {
      counters.outsideRegions += 1;
      continue;
    }
    if (raw.ServiceStatus !== 1) {
      counters.inactiveOrClosed += 1;
      continue;
    }
    const name = normalizeTwText(raw.AttractionName);
    if (!name || EXCLUDED_KEYWORDS_RE.test(name)) {
      counters.emptyOrExcludedName += 1;
      continue;
    }
    if (!isCoordInRegion(region, raw.PositionLat, raw.PositionLon)) {
      counters.invalidCoord += 1;
      continue;
    }

    const isIndoor = INDOOR_NAME_RE.test(name);
    const category: CuratedSpot['category'] = isIndoor ? 'indoor_backup' : 'sightseeing';
    let closedDays: number[] = [];
    let hoursVerified = false;
    const parsedTime = parseClosedDays(raw.ServiceTimeInfo);
    if (parsedTime.confident) {
      closedDays = parsedTime.closedDays;
      hoursVerified = true;
    } else {
      const st = parseStructuredServiceTimes(attrTimeMap.get(raw.AttractionID));
      closedDays = st.closedDays;
      hoursVerified = st.hoursVerified;
    }

    const freeCheck = isFreeTicket(raw.FeeInfo);
    let isFree = freeCheck === true;
    if (!isFree && freeCheck === null && !(raw.FeeInfo ?? '').trim()) {
      const fees = attrFeeMap.get(raw.AttractionID);
      if (fees && fees.length > 0 && fees.every((f) => f.Price === 0 && (f.Name ?? '').includes('免費'))) {
        isFree = true;
      }
    }
    const officialUrl = isValidHttpUrl(raw.WebsiteURL);
    const priceSource: CuratedSpot['priceSource'] = isFree ? 'official' : 'estimated_by_category';
    const estimatedCostTwd = isFree ? 0 : estimateCostForCategory(category);
    const priceSourceUrl = isFree ? officialUrl ?? TOURISM_ATTR_URL : undefined;
    const tips = truncateTips(raw.Description, 60);
    const area = normalizeTwText(raw.PostalAddress?.Town) || REGION_FALLBACK_AREA[region];
    const tags = classifySpotTags({
      name,
      description: raw.Description ?? undefined,
      category,
      source: 'gov_open',
      attractionClasses: raw.AttractionClasses ?? [],
      isIndoor,
      estimatedCostTwd,
      priceSource,
    });

    const spot = CuratedSpotSchema.parse({
      id: `gov-${raw.AttractionID.trim()}`,
      region,
      name,
      category,
      lat: raw.PositionLat,
      lng: raw.PositionLon,
      stayMinutes: isIndoor ? 70 : 75,
      closedDays,
      isIndoor,
      wheelchairAndStrollerFriendly: false,
      estimatedCostTwd,
      source: 'gov_open',
      area,
      tags,
      sourceUrl: officialUrl ?? TOURISM_ATTR_URL,
      ...(tips ? { tips } : {}),
      priceSource,
      ...(priceSourceUrl ? { priceSourceUrl } : {}),
      hoursVerified,
    });

    const score =
      (tips ? 20 : 0) +
      (officialUrl ? 15 : 0) +
      (hoursVerified ? 20 : 0) +
      (priceSource === 'official' ? 15 : 0) +
      Math.min(12, tags.length * 3);
    pushCandidate(region, { spot, origin: 'tourism', priority: 1, score });
  }

  for (const raw of restData.Restaurants) {
    const region = mapTaiwanRegion(raw.PostalAddress?.City, raw.PostalAddress?.Town);
    if (!region) {
      counters.outsideRegions += 1;
      continue;
    }
    if (raw.ServiceStatus !== 1) {
      counters.inactiveOrClosed += 1;
      continue;
    }
    const name = normalizeTwText(raw.RestaurantName);
    if (!name || EXCLUDED_KEYWORDS_RE.test(name)) {
      counters.emptyOrExcludedName += 1;
      continue;
    }
    if (!isCoordInRegion(region, raw.PositionLat, raw.PositionLon)) {
      counters.invalidCoord += 1;
      continue;
    }

    let closedDays: number[] = [];
    let hoursVerified = false;
    const parsedTime = parseClosedDays(raw.ServiceTimeInfo);
    if (parsedTime.confident) {
      closedDays = parsedTime.closedDays;
      hoursVerified = true;
    } else {
      const st = parseStructuredServiceTimes(restTimeMap.get(raw.RestaurantID));
      closedDays = st.closedDays;
      hoursVerified = st.hoursVerified;
    }

    const officialUrl = isValidHttpUrl(raw.WebsiteURL);
    const tips = truncateTips(raw.Description, 60);
    const area = normalizeTwText(raw.PostalAddress?.Town) || REGION_FALLBACK_AREA[region];
    const tags = classifySpotTags({
      name,
      description: raw.Description ?? undefined,
      category: 'food',
      source: 'gov_open',
      cuisineClasses: raw.CuisineClasses ?? [],
      estimatedCostTwd: 250,
      priceSource: 'estimated_by_category',
    });

    const spot = CuratedSpotSchema.parse({
      id: `gov-${raw.RestaurantID.trim()}`,
      region,
      name,
      category: 'food',
      lat: raw.PositionLat,
      lng: raw.PositionLon,
      stayMinutes: 60,
      closedDays,
      isIndoor: false,
      wheelchairAndStrollerFriendly: false,
      estimatedCostTwd: 250,
      source: 'gov_open',
      area,
      tags,
      sourceUrl: officialUrl ?? TOURISM_REST_URL,
      ...(tips ? { tips } : {}),
      priceSource: 'estimated_by_category',
      hoursVerified,
    });

    const score =
      (tips ? 20 : 0) +
      (officialUrl ? 15 : 0) +
      (hoursVerified ? 20 : 0) +
      Math.min(12, tags.length * 3);
    pushCandidate(region, { spot, origin: 'tourism', priority: 1, score });
  }

  // --- Source 2: 農業部農村水保署「休閒農場名錄」 ---
  const moaPath = path.join(extraDir, 'moa_farms.json');
  if (fs.existsSync(moaPath)) {
    const farms = loadJsonFile<RawMoaFarm[]>(moaPath);
    farms.forEach((raw, idx) => {
      const region = mapTaiwanRegion(raw.County, raw.Township);
      if (!region) {
        counters.outsideRegions += 1;
        return;
      }
      const name = normalizeTwText(raw.FarmNm_CH);
      if (!name || EXCLUDED_KEYWORDS_RE.test(name)) {
        counters.emptyOrExcludedName += 1;
        return;
      }
      const lat = Number(raw.Latitude);
      const lng = Number(raw.Longitude);
      if (!isCoordInRegion(region, lat, lng)) {
        counters.invalidCoord += 1;
        return;
      }
      const feature = raw.Feature_CH ?? '';
      if (/暫停一日遊|已歇業|暫停開放|停止營業/.test(feature.slice(0, 80))) {
        counters.inactiveOrClosed += 1;
        return;
      }
      const area = normalizeTwText(raw.Township) || REGION_FALLBACK_AREA[region];
      const tips = truncateTips(feature, 60);
      const url = isValidHttpUrl(raw.WebURL) ?? MOA_FARM_URL;
      const tags = classifySpotTags({
        name,
        description: feature,
        category: 'sightseeing',
        source: 'gov_open',
        isLeisureFarm: true,
        estimatedCostTwd: 150,
        priceSource: 'estimated_by_category',
      });

      const spot = CuratedSpotSchema.parse({
        id: `moa-farm-${region}-${idx + 1}`,
        region,
        name,
        category: 'sightseeing',
        lat,
        lng,
        stayMinutes: 90,
        closedDays: [],
        isIndoor: false,
        wheelchairAndStrollerFriendly: false,
        estimatedCostTwd: 150,
        source: 'gov_open',
        area,
        tags,
        sourceUrl: url,
        ...(tips ? { tips } : {}),
        priceSource: 'estimated_by_category',
        hoursVerified: false,
      });

      pushCandidate(region, {
        spot,
        origin: 'moa_farm',
        priority: 2,
        score: (tips ? 20 : 0) + (isValidHttpUrl(raw.WebURL) ? 15 : 0) + tags.length * 3,
      });
    });
  }

  // --- Source 3: 文化部文化資產局 OpenData v2 (古蹟 + 歷史建築) ---
  const bochFiles: Array<{ file: string; url: string }> = [
    { file: 'boch_monuments.json', url: BOCH_MONUMENT_URL },
    { file: 'boch_historic.json', url: BOCH_HISTORIC_URL },
  ];
  for (const bf of bochFiles) {
    const filePath = path.join(extraDir, bf.file);
    if (!fs.existsSync(filePath)) continue;
    const assets = loadJsonFile<RawBochAsset[]>(filePath);
    for (const raw of assets) {
      const addr = raw.addresses?.[0];
      const region = mapTaiwanRegion(addr?.cityName, addr?.distName);
      if (!region) {
        counters.outsideRegions += 1;
        continue;
      }
      // 明確標示不開放參觀者排除
      if (String(raw.openVisitType) === '4' || raw.isOpenVisit === false) {
        counters.inactiveOrClosed += 1;
        continue;
      }
      const name = normalizeTwText(raw.caseName);
      if (!name || EXCLUDED_KEYWORDS_RE.test(name)) {
        counters.emptyOrExcludedName += 1;
        continue;
      }
      if (!isCoordInRegion(region, raw.latitude, raw.longitude)) {
        counters.invalidCoord += 1;
        continue;
      }

      const typeNames = (raw.assetsTypes ?? []).map((t) => t.name ?? '').filter(Boolean).join(' ');
      const isIndoor = INDOOR_NAME_RE.test(name);
      const category: CuratedSpot['category'] = isIndoor ? 'indoor_backup' : 'sightseeing';
      const parsedTime = parseClosedDays(raw.openUpTime);
      const area = normalizeTwText(addr?.distName) || REGION_FALLBACK_AREA[region];
      const tips = truncateTips(raw.pastHistory, 60);
      const url = isValidHttpUrl(raw.caseUrl) ?? bf.url;
      const isExplicitlyFree = raw.isCharge === false;
      const bochInitialTags: SpotTag[] = /寺|廟|教堂|宗教/.test(typeNames)
        ? ['culture_history', 'temple']
        : ['culture_history'];
      const tags = classifySpotTags({
        name,
        description: `${typeNames} ${raw.pastHistory ?? ''}`,
        category,
        source: 'gov_open',
        isIndoor,
        estimatedCostTwd: isExplicitlyFree ? 0 : estimateCostForCategory(category),
        priceSource: isExplicitlyFree ? 'official' : 'estimated_by_category',
        existingTags: bochInitialTags,
      });

      const spot = CuratedSpotSchema.parse({
        id: `boch-${raw.caseId.trim()}`,
        region,
        name,
        category,
        lat: raw.latitude,
        lng: raw.longitude,
        stayMinutes: 45,
        closedDays: parsedTime.closedDays,
        isIndoor,
        wheelchairAndStrollerFriendly: false,
        estimatedCostTwd: isExplicitlyFree ? 0 : estimateCostForCategory(category),
        source: 'gov_open',
        area,
        tags,
        sourceUrl: url,
        ...(tips ? { tips } : {}),
        priceSource: isExplicitlyFree ? 'official' : 'estimated_by_category',
        ...(isExplicitlyFree ? { priceSourceUrl: url } : {}),
        hoursVerified: parsedTime.confident,
      });

      const openBonus = String(raw.openVisitType) === '1' ? 25 : String(raw.openVisitType) === '2' ? 10 : 0;
      pushCandidate(region, {
        spot,
        origin: 'boch',
        priority: 3,
        score: openBonus + (parsedTime.confident ? 15 : 0) + (tips ? 10 : 0) + tags.length * 2,
      });
    }
  }

  // --- Source 4: OpenStreetMap Overpass API（即時快取＋分區核心熱區補充）＋既有 spots-pool.json 備援 ---
  const EXTRA_OSM_CACHE_FILES: Partial<Record<EntityRegionCode, string[]>> = {
    keelung: ['keelung_core.json'],
    yilan: ['yilan_core.json'],
    pingtung: ['pingtung_city.json', 'pingtung_kenting.json'],
  };

  for (const region of OSM_FETCH_REGIONS) {
    const cachePath = path.join(extraDir, 'osm', `${region}.json`);
    let elements: RawOsmElement[] = [];
    if (fs.existsSync(cachePath)) {
      const cached = loadJsonFile<{ elements?: RawOsmElement[] }>(cachePath);
      elements = Array.isArray(cached.elements) ? cached.elements : [];
    } else if (!options?.skipNetwork) {
      elements = await fetchOsmForRegion(region, extraDir);
    }

    for (const extraFile of EXTRA_OSM_CACHE_FILES[region] ?? []) {
      const extraPath = path.join(extraDir, 'osm', extraFile);
      if (fs.existsSync(extraPath)) {
        const cached = loadJsonFile<{ elements?: RawOsmElement[] }>(extraPath);
        if (Array.isArray(cached.elements)) elements = [...elements, ...cached.elements];
      }
    }

    for (const el of elements) {
      const ot = el.tags ?? {};
      const name = normalizeTwText(ot['name:zh-Hant'] ?? ot['name:zh'] ?? ot.name);
      if (!name || EXCLUDED_KEYWORDS_RE.test(name)) {
        counters.emptyOrExcludedName += 1;
        continue;
      }
      const rawLat = el.lat ?? el.center?.lat;
      const rawLng = el.lon ?? el.center?.lon;
      if (!isCoordInRegion(region, rawLat, rawLng)) {
        counters.invalidCoord += 1;
        continue;
      }
      const lat = rawLat;
      const lng = rawLng as number;
      // 跨縣市邊界防護：先看 addr:city，再看距離最近的觀光署座標點是否屬於同一區
      const addrCity = ot['addr:city'];
      const addrTown = ot['addr:district'] ?? ot['addr:town'];
      if (addrCity) {
        const mappedCityRegion = mapTaiwanRegion(addrCity, addrTown);
        if (mappedCityRegion && mappedCityRegion !== region) {
          counters.outsideRegions += 1;
          continue;
        }
      } else if (allAnchors.length > 0) {
        let nearestRegion: EntityRegionCode | null = null;
        let nearestDist = Infinity;
        for (const anc of allAnchors) {
          const d = haversineMeters(lat, lng, anc.lat, anc.lng);
          if (d < nearestDist) {
            nearestDist = d;
            nearestRegion = anc.region;
          }
        }
        if (nearestRegion && nearestRegion !== region) {
          counters.outsideRegions += 1;
          continue;
        }
      }
      const { category, isIndoor } = inferCategoryFromOsm(ot);
      const areaRaw = ot['addr:district'] ?? ot['addr:suburb'] ?? ot['addr:town'] ?? '';
      const area =
        normalizeTwText(areaRaw) ||
        pickNearestArea(lat, lng, townAnchorsByRegion.get(region) ?? [], REGION_FALLBACK_AREA[region]);
      const isFree = ot.fee === 'no';
      const url = `https://www.openstreetmap.org/${el.type}/${el.id}`;
      const tags = classifySpotTags({
        name,
        description: [ot.cuisine, ot.description, ot.tourism, ot.amenity, ot.shop].filter(Boolean).join(' '),
        category,
        source: 'osm',
        osmTags: ot,
        isIndoor,
        estimatedCostTwd: isFree ? 0 : estimateCostForCategory(category),
        priceSource: isFree ? 'official' : 'estimated_by_category',
      });

      const spot = CuratedSpotSchema.parse({
        id: `osm-${el.type}-${el.id}`,
        region,
        name,
        category,
        lat,
        lng,
        stayMinutes: category === 'food' ? 60 : isIndoor ? 70 : 50,
        closedDays: [],
        isIndoor,
        wheelchairAndStrollerFriendly: ot.wheelchair === 'yes',
        estimatedCostTwd: isFree ? 0 : estimateCostForCategory(category),
        source: 'osm',
        area,
        tags,
        sourceUrl: url,
        priceSource: isFree ? 'official' : 'estimated_by_category',
        ...(isFree ? { priceSourceUrl: url } : {}),
        hoursVerified: false,
      });

      const diversityScore =
        (ot.amenity === 'cafe' ? 25 : 0) +
        (ot.shop === 'bakery' || ot.shop === 'gift' ? 18 : 0) +
        (ot.tourism === 'viewpoint' || ot.tourism === 'museum' ? 20 : 0) +
        (ot.opening_hours ? 8 : 0) +
        tags.length * 3;
      pushCandidate(region, { spot, origin: 'osm', priority: 4, score: diversityScore });
    }
  }

  // 既有 data/static/spots-pool.json 內真實 OSM 紀錄備援（同樣經過跨縣市座標歸屬防護）
  if (fs.existsSync(SPOTS_POOL_PATH)) {
    const pool = loadJsonFile<CuratedSpot[]>(SPOTS_POOL_PATH);
    for (const s of pool) {
      if (s.source !== 'osm') continue;
      if (s.region === 'other_tw') continue;
      const region = s.region as EntityRegionCode;
      if (!isCoordInRegion(region, s.lat, s.lng)) continue;
      if (allAnchors.length > 0) {
        let nearestRegion: EntityRegionCode | null = null;
        let nearestDist = Infinity;
        for (const anc of allAnchors) {
          const d = haversineMeters(s.lat, s.lng, anc.lat, anc.lng);
          if (d < nearestDist) {
            nearestDist = d;
            nearestRegion = anc.region;
          }
        }
        if (nearestRegion && nearestRegion !== region) {
          counters.outsideRegions += 1;
          continue;
        }
      }
      const area =
        s.area ??
        pickNearestArea(s.lat, s.lng, townAnchorsByRegion.get(region) ?? [], REGION_FALLBACK_AREA[region]);
      const tags = classifySpotTags({
        name: s.name,
        description: s.tips,
        category: s.category,
        source: 'osm',
        isIndoor: s.isIndoor,
        wheelchairAndStrollerFriendly: s.wheelchairAndStrollerFriendly,
        estimatedCostTwd: s.estimatedCostTwd,
        priceSource: s.priceSource,
        existingTags: s.tags,
      });
      const validated = CuratedSpotSchema.parse({ ...s, area, tags });
      pushCandidate(region, { spot: validated, origin: 'osm', priority: 4, score: 10 + tags.length * 2 });
    }
  }

  // --- 輸出各區 JSON 與統計報告 ---
  const counts: Record<RegionCode, number> = {
    penghu: 0,
    xiaoliuqiu: 0,
    taipei: 0,
    new_taipei: 0,
    keelung: 0,
    taoyuan: 0,
    hsinchu: 0,
    miaoli: 0,
    taichung: 0,
    changhua: 0,
    nantou: 0,
    yunlin: 0,
    chiayi: 0,
    tainan: 0,
    kaohsiung: 0,
    pingtung: 0,
    yilan: 0,
    hualien_taitung: 0,
    kinmen: 0,
    matsu: 0,
    green_island: 0,
    orchid_island: 0,
    other_tw: 0,
  };

  const tagCounts: Record<string, number> = {};
  let totalSpots = 0;
  let totalTagSum = 0;
  const allSelected: CuratedSpot[] = [];

  console.log('\n=== 各地區產出統計 ===');
  for (const region of ALL_22_REGIONS) {
    const cands = candidatesByRegion.get(region) ?? [];
    const { selected, breakdown } = selectDiverseRegionSpots(region, cands, 340, counters);
    counts[region] = selected.length;
    totalSpots += selected.length;
    allSelected.push(...selected);

    for (const s of selected) {
      for (const t of s.tags ?? []) {
        tagCounts[t] = (tagCounts[t] ?? 0) + 1;
        totalTagSum += 1;
      }
    }

    const outPath = path.join(REGIONS_OUT_DIR, `${region}.json`);
    fs.writeFileSync(outPath, JSON.stringify(selected), 'utf8');
    const sizeKb = (fs.statSync(outPath).size / 1024).toFixed(1);
    const catS = selected.filter((x) => x.category === 'sightseeing').length;
    const catF = selected.filter((x) => x.category === 'food').length;
    const catI = selected.filter((x) => x.category === 'indoor_backup').length;
    const okMark = MAINLAND_AND_PENGHU_REGIONS.includes(region)
      ? selected.length >= 300
        ? 'OK'
        : 'LOW!'
      : 'ISLAND';

    console.log(
      `${region.padEnd(16)} total=${String(selected.length).padStart(3)} [${okMark}] ` +
        `cat(S:${catS}/F:${catF}/I:${catI}) ` +
        `src(cur:${breakdown.curated}/tdm:${breakdown.tourism}/moa:${breakdown.moa_farm}/boch:${breakdown.boch}/osm:${breakdown.osm}) ` +
        `size=${sizeKb}KB`
    );
  }

  fs.writeFileSync(path.join(REGIONS_OUT_DIR, 'index.ts'), generateRegionsIndexTs(counts), 'utf8');

  console.log(`\n總筆數: ${totalSpots} | 平均每筆標籤數: ${(totalTagSum / Math.max(1, totalSpots)).toFixed(2)}`);
  console.log('排除／去重統計:', counters);
  console.log('\n=== 各標籤筆數 ===');
  for (const [tag, cnt] of Object.entries(tagCounts).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${tag.padEnd(18)} ${cnt}`);
  }

  // 固定間隔抽樣 15 筆供人工檢查標籤合理性
  console.log('\n=== 人工抽查樣本（15 筆）===');
  const step = Math.max(1, Math.floor(allSelected.length / 15));
  for (let i = 0; i < 15 && i * step < allSelected.length; i += 1) {
    const s = allSelected[i * step];
    console.log(
      `#${i + 1} [${s.region}/${s.area}] (${s.category}/${s.source}) ${s.name} -> tags=[${(s.tags ?? []).join(', ')}]`
    );
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const skipNetwork = process.argv.includes('--skip-network');
  runBuildAllRegions({ skipNetwork }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
