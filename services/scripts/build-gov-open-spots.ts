import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CuratedSpotSchema, type CuratedSpot, type RegionCode } from '../../schema/trip';
import { PENGHU_SPOTS } from '../../data/curated/penghu';
import { XIAOLIUQIU_SPOTS } from '../../data/curated/xiaoliuqiu';
import { TAINAN_SPOTS } from '../../data/curated/tainan';
import { HUALIEN_TAITUNG_SPOTS } from '../../data/curated/hualien_taitung';
import { TAIPEI_SPOTS } from '../../data/curated/taipei';
import { OTHER_ISLANDS_SPOTS } from '../../data/curated/islands_other';
import { isFreeTicket, parseClosedDays } from './parse-open-time';
import { adultTicketTwd, estimateSpotCost, KNOWN_PRICES } from './spot-cost';
import { estimateStayMinutes } from './stay-time';

export { isFreeTicket, parseClosedDays };

export const ATTRACTION_DATASET_URL = 'https://data.gov.tw/dataset/7777';
export const RESTAURANT_DATASET_URL = 'https://data.gov.tw/dataset/7779';

export const TARGET_REGIONS: RegionCode[] = [
  'penghu',
  'xiaoliuqiu',
  'taipei',
  'tainan',
  'hualien_taitung',
  'kinmen',
  'matsu',
  'green_island',
  'orchid_island',
];

const DEFAULT_RAW_DIR = path.join(
  process.env.LOCALAPPDATA ?? '',
  'Temp',
  'tw-gov-open-spots',
  'extracted'
);

const OUTPUT_FILE = path.resolve(process.cwd(), 'data/curated/gov_open.ts');

const INDOOR_KEYWORDS = ['博物館', '美術館', '展覽館', '文化館', '紀念館', '遊客中心', '文物館'];
const EXCLUDED_KEYWORDS = ['公廁', '廁所', '停車場', '服務區', '加油站', '（暫停開放）', '暫停開放', '暫時關閉', '已歇業', '歇業'];

const WEEKDAY_EN_MAP: Record<string, number> = {
  Sunday: 0,
  Monday: 1,
  Tuesday: 2,
  Wednesday: 3,
  Thursday: 4,
  Friday: 5,
  Saturday: 6,
};

type RawPostalAddress = {
  City?: string | null;
  Town?: string | null;
};

export type RawAttraction = {
  AttractionID: string;
  AttractionName: string;
  Description?: string | null;
  PositionLat?: number | null;
  PositionLon?: number | null;
  AttractionClasses?: Array<number | string> | null;
  PostalAddress?: RawPostalAddress | null;
  ServiceTimeInfo?: string | null;
  ServiceStatus?: number | null;
  IsAccessibleForFree?: number | boolean | null;
  FeeInfo?: string | null;
  WebsiteURL?: string | null;
};

export type RawRestaurant = {
  RestaurantID: string;
  RestaurantName: string;
  Description?: string | null;
  PositionLat?: number | null;
  PositionLon?: number | null;
  CuisineClasses?: Array<number | string> | null;
  PostalAddress?: RawPostalAddress | null;
  ServiceTimeInfo?: string | null;
  ServiceStatus?: number | null;
  WebsiteURL?: string | null;
};

type RawServiceTimeEntry = {
  Name?: string | null;
  ServiceDays?: string[] | null;
  EffectiveDate?: string | null;
  ExpireDate?: string | null;
};

type RawAttractionServiceTimes = {
  AttractionID: string;
  ServiceTimes?: RawServiceTimeEntry[] | null;
};

type RawRestaurantServiceTimes = {
  RestaurantID: string;
  ServiceTimes?: RawServiceTimeEntry[] | null;
};

type RawAttractionFeeEntry = {
  Name?: string | null;
  Price?: number | null;
  Description?: string | null;
  URL?: string | null;
};

type RawAttractionFees = {
  AttractionID: string;
  Fees?: RawAttractionFeeEntry[] | null;
};

export type ClosedDaysResult = {
  closedDays: number[];
  hoursVerified: boolean;
};

export function normalizeText(value: string | null | undefined): string {
  return (value ?? '').replace(/臺/g, '台').trim();
}

export function mapRegion(city: string | null | undefined, town: string | null | undefined): RegionCode | null {
  const c = normalizeText(city);
  const t = normalizeText(town);

  if (c === '澎湖縣') return 'penghu';
  if (c === '屏東縣' && t === '琉球鄉') return 'xiaoliuqiu';
  if (c === '台北市') return 'taipei';
  if (c === '台南市') return 'tainan';
  if (c === '台東縣' && t === '綠島鄉') return 'green_island';
  if (c === '台東縣' && t === '蘭嶼鄉') return 'orchid_island';
  if (c === '花蓮縣' || c === '台東縣') return 'hualien_taitung';
  if (c === '金門縣') return 'kinmen';
  if (c === '連江縣') return 'matsu';
  return null;
}

export function isValidTaiwanCoord(lat: unknown, lng: unknown): lat is number {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat === 0 || lng === 0) return false;
  //涵蓋台灣本島及澎湖、小琉球、綠島、蘭嶼、金門、馬祖
  return lat >= 21.7 && lat <= 26.5 && lng >= 118.0 && lng <= 122.2;
}

export function resolveClosedDays(rawServiceTime: string | null | undefined): ClosedDaysResult {
  const parsed = parseClosedDays(rawServiceTime);
  return { closedDays: parsed.closedDays, hoursVerified: parsed.confident };
}

function parseStructuredServiceTimes(entries: RawServiceTimeEntry[] | null | undefined): ClosedDaysResult {
  if (!entries || entries.length === 0) {
    return { closedDays: [], hoursVerified: false };
  }

  const closedSet = new Set<number>();
  const openSet = new Set<number>();
  let hasClosedLabel = false;
  let hasSeasonalRange = false;

  for (const e of entries) {
    if (e.EffectiveDate || e.ExpireDate) {
      hasSeasonalRange = true;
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
    return { closedDays: Array.from(closedSet).sort((a, b) => a - b), hoursVerified: true };
  }

  if (!hasSeasonalRange && openSet.size > 0 && openSet.size <= 7) {
    const inferredClosed: number[] = [];
    for (let d = 0; d <= 6; d += 1) {
      if (!openSet.has(d)) inferredClosed.push(d);
    }
    return { closedDays: inferredClosed, hoursVerified: true };
  }

  return { closedDays: [], hoursVerified: false };
}

export function isIndoorAttraction(name: string, classLabels: string[] = []): boolean {
  const haystack = `${name} ${classLabels.join(' ')}`;
  return INDOOR_KEYWORDS.some((kw) => haystack.includes(kw));
}

function hasExcludedKeyword(name: string): boolean {
  return EXCLUDED_KEYWORDS.some((kw) => name.includes(kw));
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

export function resolveAttractionPrice(
  feeInfo: string | null | undefined,
  structuredFees: RawAttractionFeeEntry[] | null | undefined,
  websiteUrl: string | null | undefined,
  category: CuratedSpot['category'],
  name = ''
): Pick<CuratedSpot, 'estimatedCostTwd' | 'priceSource' | 'priceSourceUrl'> {
  const feeText = (feeInfo ?? '').trim();
  const freeResult = isFreeTicket(feeText);
  const ticketTwd = adultTicketTwd(feeText);
  let explicitlyFree = ticketTwd === 0;

  if (!explicitlyFree && freeResult === null && !feeText && structuredFees && structuredFees.length > 0) {
    const allZeroFree = structuredFees.every(
      (f) => f.Price === 0 && (f.Name ?? '').includes('免費')
    );
    if (allZeroFree) explicitlyFree = true;
  }

  if (explicitlyFree) {
    const sourceUrl = isValidHttpUrl(websiteUrl) ?? ATTRACTION_DATASET_URL;
    return {
      estimatedCostTwd: 0,
      priceSource: 'official',
      priceSourceUrl: sourceUrl,
    };
  }

  if (ticketTwd !== undefined) {
    return {
      estimatedCostTwd: ticketTwd,
      priceSource: 'official',
      priceSourceUrl: isValidHttpUrl(websiteUrl) ?? ATTRACTION_DATASET_URL,
    };
  }

  const known = KNOWN_PRICES[name];
  if (known) {
    return {
      estimatedCostTwd: known.twd,
      ...(known.url ? { priceSource: 'web_search', priceSourceUrl: known.url } : { priceSource: 'estimated_by_category' }),
    };
  }
  const estimated = category === 'food' ? 250 : estimateSpotCost(name, category === 'indoor_backup' ? 50 : 0);
  return {
    // 只寫「收費入園」沒寫多少錢的，不能當成免費
    estimatedCostTwd: /收費入園|付費搭乘|門票可抵/.test(feeText) ? Math.max(estimated, 100) : estimated,
    priceSource: 'estimated_by_category',
  };
}

export function extractTipSentence(description: string | null | undefined, maxLen = 60): string | undefined {
  if (!description) return undefined;
  const cleaned = description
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

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function stripSpotNamePrefix(name: string): string {
  return normalizeText(name)
    .replace(/【[^】]*】/g, '')
    .replace(/^(?:[\u4e00-\u9fff]{2,5}(?:縣|市|鄉|鎮|區)?)\s*[:：]\s*/, '')
    .trim();
}

function normalizeSpotName(name: string): string {
  return stripSpotNamePrefix(name)
    .toLowerCase()
    .replace(/[\s\-_・·•()（）[\]【】「」『』、,，。.!！?？/／:：~～&＆+＋]/g, '');
}

function extractCompoundParts(name: string): string[] {
  return stripSpotNamePrefix(name)
    .split(/[、與及／/]/)
    .map((part) => normalizeSpotName(part))
    .filter((part) => part.length >= 3);
}

export function isDuplicateSpot(
  candidate: Pick<CuratedSpot, 'region' | 'name' | 'lat' | 'lng'>,
  existing: Pick<CuratedSpot, 'region' | 'name' | 'lat' | 'lng'>,
  maxDistanceMeters = 150
): boolean {
  if (candidate.region !== existing.region) return false;
  const dist = haversineMeters(candidate.lat, candidate.lng, existing.lat, existing.lng);
  if (dist < maxDistanceMeters) return true;

  const cleanA = normalizeSpotName(candidate.name);
  const cleanB = normalizeSpotName(existing.name);
  if (!cleanA || !cleanB) return false;
  if (Math.min(cleanA.length, cleanB.length) >= 2 && (cleanA.includes(cleanB) || cleanB.includes(cleanA))) {
    return true;
  }

  const partsA = extractCompoundParts(candidate.name);
  const partsB = extractCompoundParts(existing.name);
  if (partsA.some((p) => cleanB.includes(p)) || partsB.some((p) => cleanA.includes(p))) {
    return true;
  }
  return false;
}

export type DuplicateRecord = {
  kind: 'existing' | 'within_raw';
  region: RegionCode;
  droppedId: string;
  droppedName: string;
  matchedId: string;
  matchedName: string;
  distanceMeters: number;
};

type CandidateEntry = {
  spot: CuratedSpot;
  qualityScore: number;
};

type ExclusionStats = {
  outsideTargetRegions: number;
  serviceStatusInactive: number;
  excludedKeyword: number;
  invalidCoord: number;
  duplicateExisting: number;
  duplicateWithinRaw: number;
  notSelectedQuota: number;
};

function loadJsonFile<T>(filePath: string): T {
  const content = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  return JSON.parse(content) as T;
}

function scoreCandidate(
  spot: CuratedSpot,
  hasWebsite: boolean,
  descLen: number,
  hasStructuredTime: boolean
): number {
  let score = 0;
  if (spot.tips) score += 20;
  if (descLen >= 40) score += 10;
  if (hasWebsite) score += 15;
  if (spot.hoursVerified) score += 20;
  if (hasStructuredTime) score += 10;
  if (spot.priceSource === 'official') score += 15;
  // 小幅度穩定偏好評選完整命名
  score += Math.min(5, Math.floor(spot.name.length / 3));
  return score;
}

function selectBalancedForRegion(
  entries: CandidateEntry[],
  targetTotal = 20,
  duplicatesOut: DuplicateRecord[] = []
): { selected: CuratedSpot[]; duplicateDropped: number } {
  const buckets: Record<'sightseeing' | 'food' | 'indoor_backup', CandidateEntry[]> = {
    sightseeing: [],
    food: [],
    indoor_backup: [],
  };

  for (const entry of entries) {
    if (entry.spot.category === 'food') buckets.food.push(entry);
    else if (entry.spot.category === 'indoor_backup') buckets.indoor_backup.push(entry);
    else buckets.sightseeing.push(entry);
  }

  for (const key of ['sightseeing', 'food', 'indoor_backup'] as const) {
    buckets[key].sort(
      (a, b) => b.qualityScore - a.qualityScore || a.spot.id.localeCompare(b.spot.id)
    );
  }

  // 目標比例大約 6:2:2（例：20 筆 = 12 景點 + 4 餐飲 + 4 室內）
  const quotas: Record<'sightseeing' | 'food' | 'indoor_backup', number> = {
    sightseeing: Math.round(targetTotal * 0.6),
    food: Math.round(targetTotal * 0.2),
    indoor_backup: targetTotal - Math.round(targetTotal * 0.6) - Math.round(targetTotal * 0.2),
  };

  const picked = new Map<string, CandidateEntry>();
  const droppedIds = new Set<string>();
  let duplicateDropped = 0;

  const tryPick = (item: CandidateEntry): boolean => {
    if (picked.has(item.spot.id) || droppedIds.has(item.spot.id)) return false;
    for (const existing of picked.values()) {
      if (isDuplicateSpot(item.spot, existing.spot)) {
        droppedIds.add(item.spot.id);
        duplicateDropped += 1;
        duplicatesOut.push({
          kind: 'within_raw',
          region: item.spot.region,
          droppedId: item.spot.id,
          droppedName: item.spot.name,
          matchedId: existing.spot.id,
          matchedName: existing.spot.name,
          distanceMeters: Math.round(
            haversineMeters(item.spot.lat, item.spot.lng, existing.spot.lat, existing.spot.lng)
          ),
        });
        return false;
      }
    }
    picked.set(item.spot.id, item);
    return true;
  };

  for (const key of ['sightseeing', 'food', 'indoor_backup'] as const) {
    let addedForBucket = 0;
    for (const item of buckets[key]) {
      if (addedForBucket >= quotas[key]) break;
      if (tryPick(item)) addedForBucket += 1;
    }
  }

  // 若部分離島某類別不足，從同地區其他合規類別補齊至上限（不湊假資料）
  if (picked.size < targetTotal) {
    const leftovers = [...buckets.sightseeing, ...buckets.food, ...buckets.indoor_backup]
      .filter((e) => !picked.has(e.spot.id))
      .sort((a, b) => b.qualityScore - a.qualityScore || a.spot.id.localeCompare(b.spot.id));

    for (const item of leftovers) {
      if (picked.size >= targetTotal) break;
      tryPick(item);
    }
  }

  return {
    selected: Array.from(picked.values())
      .map((e) => e.spot)
      .sort((a, b) => a.category.localeCompare(b.category) || a.id.localeCompare(b.id)),
    duplicateDropped,
  };
}

export function buildGovOpenSpots(rawDir: string): {
  spots: CuratedSpot[];
  duplicates: DuplicateRecord[];
  closedDayChecks: Array<{
    id: string;
    region: RegionCode;
    name: string;
    closedDays: number[];
    hoursVerified: boolean;
    rawServiceTimeInfo: string;
    rawStructuredTimes: string;
  }>;
  stats: {
    rawAttractions: number;
    rawRestaurants: number;
    totalTargetEligibleBeforeSelect: number;
    hoursVerifiedCount: number;
    nonEmptyClosedDaysCount: number;
    exclusions: ExclusionStats;
    perRegion: Record<
      string,
      {
        existing: number;
        added: number;
        total: number;
        sightseeing: number;
        food: number;
        indoor_backup: number;
      }
    >;
  };
} {
  const existingSpots: CuratedSpot[] = [
    ...PENGHU_SPOTS,
    ...XIAOLIUQIU_SPOTS,
    ...TAINAN_SPOTS,
    ...HUALIEN_TAITUNG_SPOTS,
    ...TAIPEI_SPOTS,
    ...OTHER_ISLANDS_SPOTS,
  ];

  const existingByRegion = new Map<RegionCode, CuratedSpot[]>();
  for (const s of existingSpots) {
    const arr = existingByRegion.get(s.region) ?? [];
    arr.push(s);
    existingByRegion.set(s.region, arr);
  }

  const attractionsData = loadJsonFile<{ Attractions: RawAttraction[] }>(
    path.join(rawDir, 'AttractionList.json')
  );
  const restaurantsData = loadJsonFile<{ Restaurants: RawRestaurant[] }>(
    path.join(rawDir, 'RestaurantList.json')
  );

  const attrServiceTimePath = path.join(rawDir, 'AttractionServiceTimeList.json');
  const restServiceTimePath = path.join(rawDir, 'RestaurantServiceTimeList.json');
  const attrFeePath = path.join(rawDir, 'AttractionFeeList.json');

  const attrServiceTimeMap = new Map<string, RawServiceTimeEntry[]>();
  if (fs.existsSync(attrServiceTimePath)) {
    const parsed = loadJsonFile<{ AttractionServiceTimes: RawAttractionServiceTimes[] }>(
      attrServiceTimePath
    );
    for (const item of parsed.AttractionServiceTimes) {
      if (item.ServiceTimes) attrServiceTimeMap.set(item.AttractionID, item.ServiceTimes);
    }
  }

  const restServiceTimeMap = new Map<string, RawServiceTimeEntry[]>();
  if (fs.existsSync(restServiceTimePath)) {
    const parsed = loadJsonFile<{ RestaurantServiceTimes: RawRestaurantServiceTimes[] }>(
      restServiceTimePath
    );
    for (const item of parsed.RestaurantServiceTimes) {
      if (item.ServiceTimes) restServiceTimeMap.set(item.RestaurantID, item.ServiceTimes);
    }
  }

  const attrFeeMap = new Map<string, RawAttractionFeeEntry[]>();
  if (fs.existsSync(attrFeePath)) {
    const parsed = loadJsonFile<{ AttractionFees: RawAttractionFees[] }>(attrFeePath);
    for (const item of parsed.AttractionFees) {
      if (item.Fees) attrFeeMap.set(item.AttractionID, item.Fees);
    }
  }

  const exclusions: ExclusionStats = {
    outsideTargetRegions: 0,
    serviceStatusInactive: 0,
    excludedKeyword: 0,
    invalidCoord: 0,
    duplicateExisting: 0,
    duplicateWithinRaw: 0,
    notSelectedQuota: 0,
  };

  const candidatesByRegion = new Map<RegionCode, CandidateEntry[]>();
  for (const r of TARGET_REGIONS) candidatesByRegion.set(r, []);

  const usedIds = new Set<string>(existingSpots.map((s) => s.id));
  const duplicates: DuplicateRecord[] = [];
  const rawTimeInfoMap = new Map<string, { rawServiceTimeInfo: string; rawStructuredTimes: string }>();
  let totalTargetEligibleBeforeSelect = 0;

  const tryAddCandidate = (
    region: RegionCode,
    spot: CuratedSpot,
    hasWebsite: boolean,
    descLen: number,
    hasStructuredTime: boolean
  ) => {
    const regionExisting = existingByRegion.get(region) ?? [];
    const matchedExisting = regionExisting.find((ex) => isDuplicateSpot(spot, ex));
    if (matchedExisting) {
      exclusions.duplicateExisting += 1;
      duplicates.push({
        kind: 'existing',
        region,
        droppedId: spot.id,
        droppedName: spot.name,
        matchedId: matchedExisting.id,
        matchedName: matchedExisting.name,
        distanceMeters: Math.round(
          haversineMeters(spot.lat, spot.lng, matchedExisting.lat, matchedExisting.lng)
        ),
      });
      return;
    }

    if (usedIds.has(spot.id)) {
      exclusions.duplicateWithinRaw += 1;
      return;
    }

    const regionCandidates = candidatesByRegion.get(region)!;
    const score = scoreCandidate(spot, hasWebsite, descLen, hasStructuredTime);
    usedIds.add(spot.id);
    regionCandidates.push({ spot, qualityScore: score });
    totalTargetEligibleBeforeSelect += 1;
  };

  for (const raw of attractionsData.Attractions) {
    const region = mapRegion(raw.PostalAddress?.City, raw.PostalAddress?.Town);
    if (!region) {
      exclusions.outsideTargetRegions += 1;
      continue;
    }
    if (raw.ServiceStatus !== 1) {
      exclusions.serviceStatusInactive += 1;
      continue;
    }
    const name = normalizeText(raw.AttractionName);
    if (!name || hasExcludedKeyword(name)) {
      exclusions.excludedKeyword += 1;
      continue;
    }
    if (!isValidTaiwanCoord(raw.PositionLat, raw.PositionLon)) {
      exclusions.invalidCoord += 1;
      continue;
    }

    const lat = raw.PositionLat;
    const lng = raw.PositionLon as number;
    const isIndoor = isIndoorAttraction(name);
    const category: CuratedSpot['category'] = isIndoor ? 'indoor_backup' : 'sightseeing';
    const stayMinutes = estimateStayMinutes(name, isIndoor ? 70 : 60);

    let closedResult = resolveClosedDays(raw.ServiceTimeInfo);
    const structuredTimes = attrServiceTimeMap.get(raw.AttractionID);
    if (!closedResult.hoursVerified && structuredTimes) {
      closedResult = parseStructuredServiceTimes(structuredTimes);
    }

    const price = resolveAttractionPrice(
      raw.FeeInfo,
      attrFeeMap.get(raw.AttractionID),
      raw.WebsiteURL,
      category,
      name
    );
    const tips = extractTipSentence(raw.Description, 60);

    const candidateObj: CuratedSpot = {
      id: `gov-${raw.AttractionID.trim()}`,
      region,
      name,
      category,
      lat,
      lng,
      stayMinutes,
      closedDays: closedResult.closedDays,
      isIndoor,
      wheelchairAndStrollerFriendly: false,
      estimatedCostTwd: price.estimatedCostTwd,
      source: 'gov_open',
      ...(tips ? { tips } : {}),
      priceSource: price.priceSource,
      ...(price.priceSourceUrl ? { priceSourceUrl: price.priceSourceUrl } : {}),
      hoursVerified: closedResult.hoursVerified,
    };

    const validated = CuratedSpotSchema.parse(candidateObj);
    rawTimeInfoMap.set(validated.id, {
      rawServiceTimeInfo: (raw.ServiceTimeInfo ?? '').trim(),
      rawStructuredTimes: structuredTimes ? JSON.stringify(structuredTimes) : '',
    });
    tryAddCandidate(
      region,
      validated,
      Boolean(isValidHttpUrl(raw.WebsiteURL)),
      (raw.Description ?? '').trim().length,
      Boolean(structuredTimes && structuredTimes.length > 0)
    );
  }

  for (const raw of restaurantsData.Restaurants) {
    const region = mapRegion(raw.PostalAddress?.City, raw.PostalAddress?.Town);
    if (!region) {
      exclusions.outsideTargetRegions += 1;
      continue;
    }
    if (raw.ServiceStatus !== 1) {
      exclusions.serviceStatusInactive += 1;
      continue;
    }
    const name = normalizeText(raw.RestaurantName);
    if (!name || hasExcludedKeyword(name)) {
      exclusions.excludedKeyword += 1;
      continue;
    }
    if (!isValidTaiwanCoord(raw.PositionLat, raw.PositionLon)) {
      exclusions.invalidCoord += 1;
      continue;
    }

    const lat = raw.PositionLat;
    const lng = raw.PositionLon as number;

    let closedResult = resolveClosedDays(raw.ServiceTimeInfo);
    const structuredTimes = restServiceTimeMap.get(raw.RestaurantID);
    if (!closedResult.hoursVerified && structuredTimes) {
      closedResult = parseStructuredServiceTimes(structuredTimes);
    }

    const tips = extractTipSentence(raw.Description, 60);

    const candidateObj: CuratedSpot = {
      id: `gov-${raw.RestaurantID.trim()}`,
      region,
      name,
      category: 'food',
      lat,
      lng,
      stayMinutes: 60,
      closedDays: closedResult.closedDays,
      isIndoor: false,
      wheelchairAndStrollerFriendly: false,
      estimatedCostTwd: 250,
      source: 'gov_open',
      ...(tips ? { tips } : {}),
      priceSource: 'estimated_by_category',
      hoursVerified: closedResult.hoursVerified,
    };

    const validated = CuratedSpotSchema.parse(candidateObj);
    rawTimeInfoMap.set(validated.id, {
      rawServiceTimeInfo: (raw.ServiceTimeInfo ?? '').trim(),
      rawStructuredTimes: structuredTimes ? JSON.stringify(structuredTimes) : '',
    });
    tryAddCandidate(
      region,
      validated,
      Boolean(isValidHttpUrl(raw.WebsiteURL)),
      (raw.Description ?? '').trim().length,
      Boolean(structuredTimes && structuredTimes.length > 0)
    );
  }

  const finalSpots: CuratedSpot[] = [];
  const perRegion: Record<
    string,
    {
      existing: number;
      added: number;
      total: number;
      sightseeing: number;
      food: number;
      indoor_backup: number;
    }
  > = {};

  for (const region of TARGET_REGIONS) {
    const entries = candidatesByRegion.get(region) ?? [];
    const { selected, duplicateDropped } = selectBalancedForRegion(entries, 20, duplicates);
    exclusions.duplicateWithinRaw += duplicateDropped;
    exclusions.notSelectedQuota += Math.max(0, entries.length - selected.length - duplicateDropped);
    finalSpots.push(...selected);

    const existingCount = (existingByRegion.get(region) ?? []).length;
    perRegion[region] = {
      existing: existingCount,
      added: selected.length,
      total: existingCount + selected.length,
      sightseeing: selected.filter((s) => s.category === 'sightseeing').length,
      food: selected.filter((s) => s.category === 'food').length,
      indoor_backup: selected.filter((s) => s.category === 'indoor_backup').length,
    };
  }

  const hoursVerifiedCount = finalSpots.filter((s) => s.hoursVerified === true).length;
  const nonEmptyClosedDaysCount = finalSpots.filter((s) => s.closedDays.length > 0).length;
  const closedDayChecks = finalSpots
    .filter((s) => s.closedDays.length > 0)
    .map((s) => ({
      id: s.id,
      region: s.region,
      name: s.name,
      closedDays: s.closedDays,
      hoursVerified: Boolean(s.hoursVerified),
      ...(rawTimeInfoMap.get(s.id) ?? { rawServiceTimeInfo: '', rawStructuredTimes: '' }),
    }));

  return {
    spots: finalSpots,
    duplicates,
    closedDayChecks,
    stats: {
      rawAttractions: attractionsData.Attractions.length,
      rawRestaurants: restaurantsData.Restaurants.length,
      totalTargetEligibleBeforeSelect,
      hoursVerifiedCount,
      nonEmptyClosedDaysCount,
      exclusions,
      perRegion,
    },
  };
}

function formatGovOpenTs(spots: CuratedSpot[]): string {
  const header = [
    '// 本檔由 services/scripts/build-gov-open-spots.ts 自動產生，請勿手動修改。',
    '// 資料來源：交通部觀光署「景點 - 觀光資訊資料庫」(https://data.gov.tw/dataset/7777)、',
    '//          「餐飲 - 觀光資訊資料庫」(https://data.gov.tw/dataset/7779)。',
    '// 授權條款：政府資料開放授權條款第 1 版。',
    '',
    "import type { CuratedSpot } from '../../schema/trip';",
    '',
    `export const GOV_OPEN_SPOTS: CuratedSpot[] = ${JSON.stringify(spots, null, 2)};`,
    '',
  ];
  return header.join('\n');
}

function main() {
  const rawDir = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_RAW_DIR;
  if (!fs.existsSync(rawDir)) {
    throw new Error(`找不到原始 JSON 資料夾：${rawDir}`);
  }

  const { spots, duplicates, closedDayChecks, stats } = buildGovOpenSpots(rawDir);
  fs.writeFileSync(OUTPUT_FILE, formatGovOpenTs(spots), 'utf8');

  const verifiedPct = spots.length > 0 ? ((stats.hoursVerifiedCount / spots.length) * 100).toFixed(1) : '0.0';
  const nonEmptyPct = spots.length > 0 ? ((stats.nonEmptyClosedDaysCount / spots.length) * 100).toFixed(1) : '0.0';

  console.log('=== 政府開放資料轉換統計 ===');
  console.log(`原始資料：景點 ${stats.rawAttractions} 筆、餐飲 ${stats.rawRestaurants} 筆`);
  console.log(`候選合規（去重前）：${stats.totalTargetEligibleBeforeSelect} 筆`);
  console.log(`輸出 GOV_OPEN_SPOTS：${spots.length} 筆`);
  console.log(`hoursVerified=true：${stats.hoursVerifiedCount}/${spots.length} (${verifiedPct}%)`);
  console.log(`非空 closedDays：${stats.nonEmptyClosedDaysCount}/${spots.length} (${nonEmptyPct}%)`);
  console.log('\n各地區統計：');
  console.table(stats.perRegion);
  console.log('排除原因統計：');
  console.table(stats.exclusions);
  console.log(`\n移除的重複景點（共 ${duplicates.length} 筆）：`);
  for (const d of duplicates) {
    console.log(`[${d.kind}] ${d.region}: 跳過「${d.droppedName}」(${d.droppedId}) ← 撞到「${d.matchedName}」(${d.matchedId}) ${d.distanceMeters}m`);
  }
  console.log(`\n非空 closedDays 對照（共 ${closedDayChecks.length} 筆）：`);
  for (const c of closedDayChecks) {
    console.log(JSON.stringify(c));
  }
}

const isDirectRun =
  Boolean(process.argv[1]) && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  main();
}
