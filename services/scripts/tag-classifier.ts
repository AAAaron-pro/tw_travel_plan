import type { CuratedSpot, RegionCode, SpotTag } from '../../schema/trip';

export type EntityRegionCode = Exclude<RegionCode, 'other_tw'>;

export const MAINLAND_AND_PENGHU_REGIONS: ReadonlyArray<EntityRegionCode> = [
  'taipei',
  'new_taipei',
  'keelung',
  'taoyuan',
  'hsinchu',
  'miaoli',
  'taichung',
  'changhua',
  'nantou',
  'yunlin',
  'chiayi',
  'tainan',
  'kaohsiung',
  'pingtung',
  'yilan',
  'hualien_taitung',
  'penghu',
];

export const SMALL_ISLAND_REGIONS: ReadonlyArray<EntityRegionCode> = [
  'kinmen',
  'matsu',
  'xiaoliuqiu',
  'green_island',
  'orchid_island',
];

export const ALL_22_REGIONS: ReadonlyArray<EntityRegionCode> = [
  ...MAINLAND_AND_PENGHU_REGIONS,
  ...SMALL_ISLAND_REGIONS,
];

export interface GeoBounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

// 各區合理經緯度範圍（涵蓋鄉鎮離島誤差緩衝，擋掉座標填反、填 0 或落到別縣市的異常資料）
export const REGION_BBOX: Record<EntityRegionCode, GeoBounds> = {
  taipei: { minLat: 24.95, maxLat: 25.22, minLng: 121.45, maxLng: 121.68 },
  new_taipei: { minLat: 24.65, maxLat: 25.32, minLng: 121.25, maxLng: 122.05 },
  keelung: { minLat: 25.04, maxLat: 25.22, minLng: 121.62, maxLng: 121.84 },
  taoyuan: { minLat: 24.58, maxLat: 25.14, minLng: 120.97, maxLng: 121.50 },
  hsinchu: { minLat: 24.42, maxLat: 24.96, minLng: 120.86, maxLng: 121.42 },
  miaoli: { minLat: 24.28, maxLat: 24.75, minLng: 120.60, maxLng: 121.28 },
  taichung: { minLat: 23.99, maxLat: 24.46, minLng: 120.44, maxLng: 121.48 },
  changhua: { minLat: 23.78, maxLat: 24.22, minLng: 120.22, maxLng: 120.69 },
  nantou: { minLat: 23.43, maxLat: 24.26, minLng: 120.60, maxLng: 121.37 },
  yunlin: { minLat: 23.48, maxLat: 23.86, minLng: 120.10, maxLng: 120.75 },
  chiayi: { minLat: 23.20, maxLat: 23.66, minLng: 120.10, maxLng: 120.97 },
  tainan: { minLat: 22.86, maxLat: 23.44, minLng: 120.00, maxLng: 120.68 },
  kaohsiung: { minLat: 22.46, maxLat: 23.48, minLng: 120.15, maxLng: 121.06 },
  pingtung: { minLat: 21.88, maxLat: 22.90, minLng: 120.34, maxLng: 120.92 },
  yilan: { minLat: 24.30, maxLat: 24.99, minLng: 121.30, maxLng: 122.02 },
  hualien_taitung: { minLat: 22.25, maxLat: 24.40, minLng: 120.72, maxLng: 121.80 },
  penghu: { minLat: 23.16, maxLat: 23.82, minLng: 119.30, maxLng: 119.76 },
  kinmen: { minLat: 24.34, maxLat: 24.55, minLng: 118.18, maxLng: 118.52 },
  matsu: { minLat: 25.92, maxLat: 26.40, minLng: 119.88, maxLng: 120.55 },
  xiaoliuqiu: { minLat: 22.31, maxLat: 22.38, minLng: 120.34, maxLng: 120.41 },
  green_island: { minLat: 22.62, maxLat: 22.70, minLng: 121.45, maxLng: 121.53 },
  orchid_island: { minLat: 21.99, maxLat: 22.10, minLng: 121.48, maxLng: 121.62 },
};

export function normalizeTwText(value: string | null | undefined): string {
  return (value ?? '').replace(/臺/g, '台').trim();
}

export function isCoordInRegion(region: RegionCode, lat: unknown, lng: unknown): lat is number {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0 || lng === 0) return false;
  if (region === 'other_tw') {
    return lat >= 21.7 && lat <= 26.5 && lng >= 118.0 && lng <= 122.2;
  }
  const b = REGION_BBOX[region];
  return lat >= b.minLat && lat <= b.maxLat && lng >= b.minLng && lng <= b.maxLng;
}

export function mapTaiwanRegion(city: string | null | undefined, town: string | null | undefined): EntityRegionCode | null {
  const c = normalizeTwText(city);
  const t = normalizeTwText(town);

  if (c === '台北市') return 'taipei';
  if (c === '新北市') return 'new_taipei';
  if (c === '基隆市') return 'keelung';
  if (c === '桃園市') return 'taoyuan';
  if (c === '新竹市' || c === '新竹縣') return 'hsinchu';
  if (c === '苗栗縣') return 'miaoli';
  if (c === '台中市') return 'taichung';
  if (c === '彰化縣') return 'changhua';
  if (c === '南投縣') return 'nantou';
  if (c === '雲林縣') return 'yunlin';
  if (c === '嘉義市' || c === '嘉義縣') return 'chiayi';
  if (c === '台南市') return 'tainan';
  if (c === '高雄市') return 'kaohsiung';
  if (c === '屏東縣') return t === '琉球鄉' ? 'xiaoliuqiu' : 'pingtung';
  if (c === '宜蘭縣') return 'yilan';
  if (c === '台東縣') {
    if (t === '綠島鄉') return 'green_island';
    if (t === '蘭嶼鄉') return 'orchid_island';
    return 'hualien_taitung';
  }
  if (c === '花蓮縣') return 'hualien_taitung';
  if (c === '澎湖縣') return 'penghu';
  if (c === '金門縣') return 'kinmen';
  if (c === '連江縣') return 'matsu';
  return null;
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
  return normalizeTwText(name)
    .normalize('NFKC')
    .replace(/【[^】]*】/g, '')
    .replace(/（[^）]*）/g, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(
      /^(?:(?:台北市|新北市|基隆市|桃園市|新竹縣|新竹市|苗栗縣|台中市|彰化縣|南投縣|雲林縣|嘉義縣|嘉義市|台南市|高雄市|屏東縣|宜蘭縣|花蓮縣|台東縣|澎湖縣|金門縣|連江縣|台北|新北|基隆|桃園|新竹|苗栗|台中|彰化|南投|雲林|嘉義|台南|高雄|屏東|宜蘭|花蓮|台東|澎湖|金門|馬祖|綠島|蘭嶼|小琉球|琉球)[\u4e00-\u9fff]{0,2}(?:縣|市|鄉|鎮|區)?)\s*[:：]\s*/,
      ''
    )
    // 僅在無冒號前綴後仍保有足夠名稱（避免把「金門縣立」「台北101」截斷）時剝除常見地區／離島前綴
    .replace(/^(?:綠島|蘭嶼|小琉球|澎湖|金門|馬祖|宜蘭|花蓮|台東)(?![縣市鄉鎮區立])/u, (match, _offset, full) => {
      const rest = full.slice(match.length).trim();
      return rest.length >= 3 ? '' : match;
    })
    .trim();
}

// 給使用者看的名稱：拿掉「彰化：」這類縣市前綴，資料裡的底線分隔改成「・」
export function cleanDisplayName(name: string): string {
  const noPrefix = name.replace(/^[\u4e00-\u9fff]{2,4}[:：]\s*(?=\S{2,})/u, '');
  return noPrefix.replace(/\s*[_ˍ]+\s*/g, '・').trim();
}

export function normalizeSpotCoreName(name: string): string {
  return stripSpotNamePrefix(name)
    .toLowerCase()
    .replace(/[\s\-_—–・·•()（）[\]【】「」『』、,，。.!！?？/／:：~～&＆+＋'"“”‘’]/g, '');
}

export function nameBigramSimilarity(a: string, b: string): number {
  const s1 = normalizeSpotCoreName(a);
  const s2 = normalizeSpotCoreName(b);
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  if (s1.length < 2 || s2.length < 2) return 0;
  const bigrams = (s: string): Map<string, number> => {
    const map = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i += 1) {
      const bg = s.slice(i, i + 2);
      map.set(bg, (map.get(bg) ?? 0) + 1);
    }
    return map;
  };
  const b1 = bigrams(s1);
  const b2 = bigrams(s2);
  let overlap = 0;
  for (const [k, c1] of b1.entries()) {
    const c2 = b2.get(k);
    if (c2) overlap += Math.min(c1, c2);
  }
  return (2 * overlap) / (s1.length - 1 + (s2.length - 1));
}

function extractCompoundParts(name: string): string[] {
  return stripSpotNamePrefix(name)
    .split(/[、與及／/]/)
    .map((part) => normalizeSpotCoreName(part))
    .filter((part) => part.length >= 3);
}

const SCENIC_BASE_SUFFIX_RE =
  /(?:國家森林遊樂區|森林遊樂區|風景特定區|風景區|遊憩區|生態園區|文化園區|園區|瀑布群?|步道|觀景台|親水公園|公園|沙灘|海灘|溫泉區|溫泉)$/;

function stripScenicBaseSuffix(coreName: string): string {
  const stripped = coreName.replace(SCENIC_BASE_SUFFIX_RE, '');
  return stripped.length >= 3 ? stripped : coreName;
}

/**
 * 跨來源去重：
 * 1. 同地區且正規化核心名稱（去縣市前綴、括號附註、全半形差異）互相包含（或複合名稱切片長度 >= 3 互相包含）→ 重複
 * 2. 同地區、同類別且距離 < 800m，剝除常見景區後綴（如「瀑布」「風景區」「步道」）後剩餘地名核心相同且長度 >= 3 → 重複（例：五峰旗瀑布 vs 五峰旗風景區）
 * 3. 同地區且距離 < maxDistanceMeters（預設 150m）且名稱 bigram 相似度 >= 0.45 → 重複
 * 4. 同地區、同 category 且距離 < min(maxDistanceMeters, 25m) → 重複（保留密集街區 25m 以上之不同店家）
 */
export function isCrossSourceDuplicate(
  a: Pick<CuratedSpot, 'region' | 'name' | 'category' | 'lat' | 'lng'>,
  b: Pick<CuratedSpot, 'region' | 'name' | 'category' | 'lat' | 'lng'>,
  maxDistanceMeters = 150
): boolean {
  if (a.region !== b.region) return false;

  const cleanA = normalizeSpotCoreName(a.name);
  const cleanB = normalizeSpotCoreName(b.name);
  if (cleanA && cleanB) {
    if (Math.min(cleanA.length, cleanB.length) >= 2 && (cleanA.includes(cleanB) || cleanB.includes(cleanA))) {
      return true;
    }
    const partsA = extractCompoundParts(a.name);
    const partsB = extractCompoundParts(b.name);
    if (partsA.some((p) => cleanB.includes(p)) || partsB.some((p) => cleanA.includes(p))) {
      return true;
    }
  }

  const dist = haversineMeters(a.lat, a.lng, b.lat, b.lng);
  if (a.category === b.category && dist < 800 && cleanA && cleanB) {
    const stemA = stripScenicBaseSuffix(cleanA);
    const stemB = stripScenicBaseSuffix(cleanB);
    if (stemA.length >= 3 && stemA === stemB && (stemA !== cleanA || stemB !== cleanB)) {
      return true;
    }
  }

  if (dist < maxDistanceMeters && nameBigramSimilarity(a.name, b.name) >= 0.45) {
    return true;
  }
  // 僅在極近距離（< 25m 且同類別）才視作同一座標重複釘點，避免「松山慈祐宮」吞掉相鄰的「饒河街觀光夜市」
  if (a.category === b.category && dist < Math.min(maxDistanceMeters, 25)) {
    return true;
  }
  return false;
}

const GENERIC_UNNAMED_RE =
  /^(?:咖啡廳|咖啡館|咖啡店|咖啡屋|咖啡|牛肉麵店?|小吃店?|小吃部|麵店|麵攤|餐廳|餐館|早餐店|早午餐店?|冰店|冰品店|飲料店|手搖飲|茶館|茶坊|茶行|麵包店|烘焙坊|便當店|火鍋店|燒烤店|素食店?|海鮮餐廳|海產店|熱炒店?|快炒店|水果店|甜點店|蛋糕店|豆花店|公園|涼亭|觀景台|觀景平台|步道|公車站|雜貨店|書店|商店|市場|菜市場|黃昏市場|夜市|超市|超商|便利商店|民宿|飯店|旅館|旅社|旅店|cafe|café|coffee|coffee\s*shop|restaurant|bakery|park|viewpoint|shop|store|market)$/i;

export function isGenericUnnamedSpot(name: string): boolean {
  const cleaned = normalizeTwText(name).normalize('NFKC').trim();
  if (!cleaned) return true;
  // 只剝除明確的「縣市＋冒號」或「縣／市／鄉／鎮／區＋空白」前綴，絕不吃掉「羅東觀光夜市」「泰安溫泉區」「太武山風景區」等字尾含市/區的地標
  const stripped = cleaned
    .replace(/^(?:[\u4e00-\u9fff]{2,4}(?:縣|市|鄉|鎮|區))(?:\s*[:：]\s*|\s+)/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!stripped) return false;
  return GENERIC_UNNAMED_RE.test(stripped);
}

const HERITAGE_OR_TOURISM_EXCEPTION_RE =
  /古蹟|古厝|歷史建築|州廳|郡役所|官舍|日式宿舍|舊址|舊倉庫|文物館|博物館|紀念館|故事館|科學教育館|防災科學教育館|休閒農場|觀光工廠|文創|美術館|圖書館|園區|演藝廳|展覽館|文化館|遊客中心|風景區/;

const NON_ATTRACTION_RE =
  /社區發展協會|發展協會|農會|漁會|水利會|信用合作社|商業銀行|合作金庫|第一銀行|土地銀行|台灣銀行|華南銀行|彰化銀行|兆豐銀行|國泰世華|玉山銀行|富邦銀行|銀行|分行|辦事處|有限公司|股份有限公司|區公所|鄉公所|鎮公所|市公所|縣政府|市政府|市議會|縣議會|派出所|警察局|分局|消防局|消防隊|衛生所|醫院|診所|郵局|戶政事務所|地政事務所|稅捐|國稅局|地方法院|檢察署|監獄|看守所|公墓|墓園|納骨塔|靈骨塔|殯儀館|火葬場|資源回收|垃圾場|焚化爐|變電所|公廁|廁所|停車場|服務區|加油站|高鐵.{0,6}站|轉運站|客運站|轉運中心/;

export function isNonAttractionEntity(name: string, opts?: { isHeritage?: boolean }): boolean {
  const normalized = normalizeTwText(name).normalize('NFKC').trim();
  if (!normalized) return true;
  if (!NON_ATTRACTION_RE.test(normalized)) return false;
  // 具明確觀光／古蹟價值的例外保留（例如「合作金庫銀行台中分行(原名：台中州立圖書館)」、「新竹市政府(新竹州廳)」、「新屋農會倉庫」仍依一般規則）
  if (opts?.isHeritage) return false;
  if (/鄧麗君|紀念/.test(normalized) && /墓園/.test(normalized)) return false;
  if (/農會/.test(normalized)) {
    return !/休閒農場|觀光工廠|古蹟|歷史建築|博物館|文化館|故事館/.test(normalized);
  }
  return !HERITAGE_OR_TOURISM_EXCEPTION_RE.test(normalized);
}

export type SpotOrigin = 'curated' | 'tourism' | 'moa_farm' | 'boch' | 'osm';

export interface PopularityInput {
  name: string;
  origin: SpotOrigin;
  category: CuratedSpot['category'];
  source: CuratedSpot['source'];
  crossSourceCount?: number;
  hasMatchedOsmWiki?: boolean;
  hasMatchedNationalMonument?: boolean;
  attractionClasses?: Array<number | string>;
  imageCount?: number;
  hasTrafficInfo?: boolean;
  hasParkingOrFacilities?: boolean;
  hasWebsite?: boolean;
  descriptionLength?: number;
  hoursVerified?: boolean;
  hasFeeOrOfficialPrice?: boolean;
  assetsClassifyCode?: string;
  osmHasWikidataOrWikipedia?: boolean;
  osmTourism?: string;
  tagCount?: number;
}

const HIGH_SIGNAL_ATTR_CLASSES = new Set([10, 16, 20, 22, 23]);
const MID_SIGNAL_ATTR_CLASSES = new Set([2, 3, 5, 6, 11, 12, 24]);
const MONUMENT_LOW_DRAW_RE = /(?:墓|墳|納骨|靈骨|碑|塚|塔|宗祠|家廟|公廳|牌坊|祖厝)/;
const MONUMENT_DRAW_EXCEPTION_RE = /博物館|紀念館|公園|老街/;
// 家族祠堂不分來源都降分（觀光署也收錄不少，例如「邱姓河南堂忠實第」），以免壓過一般景點
const ANCESTRAL_HALL_RE = /宗祠|公祠|家廟|祖厝|公廳|祠堂|.姓.{0,3}堂|萬善|同歸|塚/;
const TOMB_PENALTY_RE = /墓|墳|納骨|靈骨/;

/**
 * 依可驗證之資料訊號計算景點熱門程度（0–100 整數），不硬編碼地標名稱。
 * 公式詳見 data/curated/README.md。
 */
export function computeSpotPopularity(input: PopularityInput): number {
  let score = 0;
  const isDesignatedMonument = Boolean(
    input.assetsClassifyCode?.startsWith('1.1') ||
      input.hasMatchedNationalMonument
  );

  if (input.origin === 'curated' || input.source === 'curated' || input.source === 'tdx_v2') {
    score = 80;
  } else if (input.category === 'food') {
    score = 20;
  } else if (input.origin === 'tourism') {
    score = 50;
  } else if (input.origin === 'moa_farm') {
    score = 42;
  } else if (input.origin === 'osm') {
    score = 35;
  } else if (input.origin === 'boch') {
    if (input.assetsClassifyCode === '1.1.1') score = 36;
    else if (input.assetsClassifyCode?.startsWith('1.1')) score = 28;
    else score = 22;

    if (MONUMENT_LOW_DRAW_RE.test(input.name) && !MONUMENT_DRAW_EXCEPTION_RE.test(input.name)) {
      score -= 10;
    }
  }

  const isAncestralPenalty =
    ANCESTRAL_HALL_RE.test(input.name) &&
    !MONUMENT_DRAW_EXCEPTION_RE.test(input.name);
  const isTombPenalty =
    TOMB_PENALTY_RE.test(input.name) &&
    !isDesignatedMonument &&
    !MONUMENT_DRAW_EXCEPTION_RE.test(input.name);
  if (score < 80 && (isAncestralPenalty || isTombPenalty)) {
    score -= 25;
  }

  // 跨來源交叉驗證加成（最強的客觀顯著性訊號）
  if ((input.crossSourceCount ?? 1) >= 2) score += 12;
  if (input.hasMatchedOsmWiki) score += 12;
  if (input.hasMatchedNationalMonument) score += 8;

  // 觀光署結構化分類訊號
  const attrCodes = (input.attractionClasses ?? []).map((c) => Number(c));
  // 名稱有「溫泉」比照溫泉類別（觀光署部分溫泉區分類碼不是 10，例如烏來溫泉）
  if (attrCodes.some((c) => HIGH_SIGNAL_ATTR_CLASSES.has(c)) || (input.category !== 'food' && /溫泉/.test(input.name))) score += 10;
  else if (attrCodes.some((c) => MID_SIGNAL_ATTR_CLASSES.has(c))) score += 6;
  else if (attrCodes.includes(14)) score += 2; // 觀光工廠屬商業體驗據點，避免壓過自然與文化地標

  // 欄位完整度加分上限 12 分（避免填寫表單特別齊全的觀光工廠壓過自然景觀／老街／國定古蹟）
  let completeness = 0;
  const imgCnt = input.imageCount ?? 0;
  if (imgCnt >= 3) completeness += 4;
  else if (imgCnt >= 2) completeness += 2;
  if (input.hasTrafficInfo) completeness += 3;
  if (input.hasParkingOrFacilities) completeness += 2;
  if (input.hasWebsite) completeness += 4;
  const descLen = input.descriptionLength ?? 0;
  if (descLen >= 150) completeness += 4;
  else if (descLen >= 40) completeness += 2;
  if (input.hoursVerified) completeness += 3;
  if (input.hasFeeOrOfficialPrice) completeness += 2;
  score += Math.min(12, completeness);

  // OSM 顯著性訊號
  if (input.osmHasWikidataOrWikipedia) score += 18;
  if (
    input.osmTourism === 'attraction' ||
    input.osmTourism === 'museum' ||
    input.osmTourism === 'theme_park' ||
    input.osmTourism === 'zoo' ||
    input.osmTourism === 'aquarium'
  ) {
    score += 8;
  } else if (input.osmTourism === 'viewpoint') {
    score += 5;
  }

  // 多標籤豐富度
  const tc = input.tagCount ?? 0;
  if (tc >= 4) score += 4;
  else if (tc >= 2) score += 2;

  return Math.max(0, Math.min(100, Math.round(score)));
}

export interface TagClassifyInput {
  name: string;
  description?: string;
  category: CuratedSpot['category'];
  source: CuratedSpot['source'];
  attractionClasses?: Array<number | string>;
  cuisineClasses?: Array<number | string>;
  osmTags?: Record<string, string>;
  isIndoor?: boolean;
  isLeisureFarm?: boolean;
  wheelchairAndStrollerFriendly?: boolean;
  estimatedCostTwd?: number;
  priceSource?: CuratedSpot['priceSource'];
  existingTags?: SpotTag[];
}

const ATTRACTION_CLASS_TAG_MAP: Record<number, SpotTag[]> = {
  2: ['culture_history', 'nature_walk'],
  3: ['culture_history'],
  4: ['temple', 'culture_history'],
  5: ['culture_history'],
  6: ['shopping'],
  7: ['relax'],
  8: ['scenic'],
  9: ['family', 'relax'],
  10: ['hot_spring', 'relax'],
  11: ['scenic'],
  12: ['scenic'],
  13: ['relax'],
  14: ['diy_experience', 'family'],
  15: ['relax', 'easy_walk'],
  16: ['nature_walk', 'scenic', 'paid_experience'],
  17: ['nature_walk', 'relax'],
  18: ['culture_history'],
  19: ['family', 'relax'],
  20: ['family', 'paid_experience'],
  21: ['family', 'relax'],
  22: ['old_street', 'culture_history'],
  23: ['culture_history', 'scenic'],
  24: ['nature_walk', 'scenic'],
  25: ['culture_history', 'indoor_ac'],
  26: ['nature_walk', 'family'],
  27: ['family', 'easy_walk', 'free_spot'],
};

const CUISINE_CLASS_TAG_MAP: Record<number, SpotTag[]> = {
  1: ['meal'],
  2: ['meal'],
  3: ['meal'],
  4: ['meal'],
  5: ['meal'],
  96: ['meal'],
  97: ['meal'],
  98: ['meal'],
  99: ['meal'],
  100: ['street_food', 'meal'],
  101: ['afternoon_tea'],
  102: ['afternoon_tea'],
  103: ['afternoon_tea'],
  104: ['meal'],
  105: ['meal'],
  106: ['meal'],
  107: ['seafood', 'meal'],
  108: ['meal'],
  109: ['meal'],
  110: ['meal'],
  111: ['meal'],
  112: ['meal'],
  113: ['street_food', 'meal'],
  114: ['street_food', 'meal'],
  115: ['souvenir'],
  116: ['souvenir', 'afternoon_tea'],
  200: ['meal'],
  201: ['meal'],
  204: ['souvenir'],
};

// 僅比對「名稱」的嚴格關鍵字，避免簡介寫「鄰近夜市／老街／博物館／媽祖廟」導致誤標
const NAME_ONLY_KEYWORD_RULES: ReadonlyArray<{ tag: SpotTag; pattern: RegExp }> = [
  { tag: 'night_market', pattern: /夜市/ },
  { tag: 'old_street', pattern: /老街|老聚落/ },
  { tag: 'exhibition', pattern: /美術館|展覽館|藝術中心|藝文中心|藝廊|畫廊|文創園|藝術特區/ },
  { tag: 'temple', pattern: /(?:廟|(?<!故)宮|寺|祠|壇|庵|教堂|天主堂|教會|佛陀|大佛|媽祖|關帝|孔廟|孔子廟|聖母廟|大殿|祖師廟|城隍廟|福德祠|土地公)/ },
  { tag: 'indoor_ac', pattern: /博物館|美術館|展覽館|文化館|紀念館|文物館|遊客中心|科學館|故事館|水族館|百貨|購物中心|商場|圖書館|藝文中心|觀光工廠|演藝廳/ },
  { tag: 'hot_spring', pattern: /溫泉|冷泉|泡湯|湯屋|風呂|湯圍|地熱|地熱谷|冷水坑/ },
];

// 比對「名稱＋簡介」但排除過度寬鬆的單字，減少雜訊
const TEXT_KEYWORD_RULES: ReadonlyArray<{ tag: SpotTag; pattern: RegExp; skipForFood?: boolean }> = [
  // 吃
  { tag: 'afternoon_tea', pattern: /咖啡|cafe|café|coffee|下午茶|甜點|蛋糕|烘焙|冰品|豆花|剉冰|茶屋|茶館|茶樓|早午餐|brunch|冰店|冰室|手搖|霜淇淋|gelato|bakery/i },
  { tag: 'seafood', pattern: /海鮮|漁港|魚市|生魚片|海產|活蝦|螃蟹|龍蝦|鮮蚵|蚵仔|小卷|海味|海膽/ },
  { tag: 'street_food', pattern: /小吃|肉圓|牛肉麵|滷肉飯|碗粿|雞肉飯|廣東粥|麵線|臭豆腐|蚵仔煎|米粉|米糕|擔仔麵|小籠包|胡椒餅|鹽酥雞|鹹酥雞|潤餅|蔥油餅|刈包|饅頭|豆漿|飯糰|滷味|湯包|水餃|餛飩/ },
  { tag: 'meal', pattern: /餐廳|餐館|食堂|料理|火鍋|燒肉|牛排|拉麵|壽司|鐵板燒|合菜|土雞城|簡餐|義大利麵|義式|泰式|日式|韓式|美式|素食|蔬食|便當|熱炒|私廚|餐酒館/ },
  // 買
  { tag: 'souvenir', pattern: /伴手禮|名產|特產|餅舖|糕餅|禮盒|蜜餞|茶葉|酒廠|貢糖|太陽餅|鳳梨酥|肉鬆|牛舌餅/ },
  { tag: 'shopping', pattern: /商圈|百貨|購物|商場|outlet|文創園區|市集|免稅|書店|選物|商城/i },
  // 看
  { tag: 'ocean_view', pattern: /海景|海岸|海邊|海蝕|濱海|海灣|海堤|跨海|海洋|漁港|礁岩|燈塔|岬角|海天|看海|無敵海景|望海/ },
  { tag: 'beach', pattern: /沙灘|海灘|海水浴場|戲水|浮潛|潛水|潮間帶|衝浪|玩水|水上活動|白沙/ },
  { tag: 'night_view', pattern: /夜景|夕陽|日落|星空|賞星|觀星|銀河|藍眼淚|夜間|夜遊|晚霞|霓虹/ },
  { tag: 'photo_spot', pattern: /網美|打卡|IG|美拍|彩繪村|裝置藝術|天空步道|彩虹橋|景觀橋/i },
  { tag: 'scenic', pattern: /觀景台|眺望|風景|絕景|美景|瀑布|峽谷|斷崖|湖畔|潭|水庫|山巒|雲海|日出|夕照|濕地|花海|落羽松|櫻花|秘境/ },
  // 玩
  { tag: 'culture_history', pattern: /古蹟|古厝|砲台|炮台|砲陣地|坑道|戰地|眷村|洋樓|故居|書院|遺跡|遺址|歷史|紀念|博物|美術館|文物|檔案|鐵道|火車站|故事館|藝術館|老宅|城門|燈塔|鹽場|百年/i, skipForFood: true },
  { tag: 'nature_walk', pattern: /步道|登山|森林|生態|瀑布|國家公園|自然保護|溪谷|縱谷|巨木|神木|賞鳥|濕地|植物園|林場|山區|古道|親山|峽谷|海岸線/ },
  { tag: 'diy_experience', pattern: /DIY|手作體驗|觀光工廠|採果體驗|陶藝體驗|染布體驗|捏陶|烘焙體驗/i },
  { tag: 'family', pattern: /親子|兒童|共融|動物園|水族館|遊樂園|主題樂園|牧場|休閒農場|農園|農場|草原|生態池|科學館|遊戲場/ },
  { tag: 'relax', pattern: /公園|綠地|廣場|花園|草地|湖濱|河濱|親水|散步|休憩|慢活|泡茶|咖啡|茶園|莊園|景觀餐廳|露營|野餐/ },
  // 條件
  { tag: 'easy_walk', pattern: /無障礙|平坦|平緩|木棧道|輪椅|推車|共融|河濱公園|親子步道|老少咸宜/ },
];

export function classifySpotTags(input: TagClassifyInput): SpotTag[] {
  const tags = new Set<SpotTag>(input.existingTags ?? []);
  const name = normalizeTwText(input.name);
  const desc = normalizeTwText(input.description);
  const text = `${name} ${desc}`;

  // 1. 觀光署結構化分類碼
  for (const rawCode of input.attractionClasses ?? []) {
    const code = Number(rawCode);
    for (const t of ATTRACTION_CLASS_TAG_MAP[code] ?? []) tags.add(t);
  }
  for (const rawCode of input.cuisineClasses ?? []) {
    const code = Number(rawCode);
    for (const t of CUISINE_CLASS_TAG_MAP[code] ?? []) tags.add(t);
  }

  // 2. OSM 結構化標籤
  const ot = input.osmTags ?? {};
  const amenity = ot.amenity ?? '';
  const tourism = ot.tourism ?? '';
  const shop = ot.shop ?? '';
  const leisure = ot.leisure ?? '';
  const natural = ot.natural ?? '';
  const historic = ot.historic ?? '';
  const religion = ot.religion ?? '';

  if (amenity === 'cafe' || amenity === 'ice_cream' || shop === 'bakery' || shop === 'pastry' || shop === 'confectionery' || shop === 'tea' || shop === 'coffee') {
    tags.add('afternoon_tea');
    if (amenity === 'cafe') tags.add('relax');
  }
  if (amenity === 'restaurant') tags.add('meal');
  if (amenity === 'fast_food' || amenity === 'food_court') tags.add('street_food');
  if (amenity === 'marketplace') tags.add('shopping');
  if (amenity === 'place_of_worship' || religion) tags.add('temple');
  if (amenity === 'arts_centre' || amenity === 'library') {
    tags.add('culture_history');
    tags.add('indoor_ac');
  }
  if (tourism === 'viewpoint') {
    tags.add('scenic');
    tags.add('photo_spot');
  }
  if (tourism === 'attraction') {
    tags.add('photo_spot');
    tags.add('scenic');
  }
  if (tourism === 'museum' || tourism === 'gallery') {
    tags.add('culture_history');
    tags.add('indoor_ac');
  }
  if (tourism === 'theme_park' || tourism === 'zoo' || tourism === 'aquarium') {
    tags.add('family');
    tags.add('paid_experience');
  }
  if (tourism === 'artwork') tags.add('photo_spot');
  if (shop === 'gift' || shop === 'deli') tags.add('souvenir');
  if (shop === 'mall' || shop === 'department_store' || shop === 'books' || shop === 'clothes' || shop === 'variety_store') {
    tags.add('shopping');
    if (shop === 'mall' || shop === 'department_store') tags.add('indoor_ac');
  }
  if (leisure === 'park' || leisure === 'garden') {
    tags.add('relax');
    tags.add('free_spot');
  }
  if (leisure === 'playground') {
    tags.add('family');
    tags.add('easy_walk');
    tags.add('free_spot');
  }
  if (leisure === 'nature_reserve') tags.add('nature_walk');
  if (natural === 'beach') {
    tags.add('beach');
    tags.add('ocean_view');
  }
  if (natural === 'peak' || natural === 'cliff' || natural === 'waterfall' || natural === 'spring') {
    tags.add('scenic');
    tags.add('nature_walk');
  }
  if (historic) tags.add('culture_history');

  // 3. 來源先驗
  if (input.isLeisureFarm) {
    tags.add('family');
    tags.add('relax');
  }

  // 4. 關鍵字補齊（區分僅比對名稱與比對名稱＋簡介，避免描述提到鄰近地點或單字誤標）
  for (const rule of NAME_ONLY_KEYWORD_RULES) {
    if (rule.pattern.test(name)) tags.add(rule.tag);
  }
  for (const rule of TEXT_KEYWORD_RULES) {
    if (rule.skipForFood && input.category === 'food') continue;
    if (rule.pattern.test(text)) tags.add(rule.tag);
  }

  // 5. 屬性推導
  if (input.isIndoor || input.category === 'indoor_backup') tags.add('indoor_ac');
  if (input.wheelchairAndStrollerFriendly) tags.add('easy_walk');
  if (input.priceSource === 'official' && input.estimatedCostTwd === 0) tags.add('free_spot');
  if (input.estimatedCostTwd !== undefined && input.estimatedCostTwd >= 250 && input.category !== 'food') {
    tags.add('paid_experience');
  }
  if (ot.fee === 'no') tags.add('free_spot');
  if (ot.fee === 'yes') tags.add('paid_experience');

  // 若有「海景」且名稱／描述含景觀詞，補上美景
  if (tags.has('ocean_view') || tags.has('beach')) {
    if (input.category !== 'food' || /景觀|看海|海景|海邊|咖啡/.test(text)) {
      tags.add('scenic');
    }
  }

  // 嚴格守則：只有 category === 'food' 才能標註 meal、street_food、afternoon_tea
  if (input.category !== 'food') {
    tags.delete('meal');
    tags.delete('street_food');
    tags.delete('afternoon_tea');
  }

  // 單一店家不是夜市；標成夜市會被排到晚上，也不算正餐
  if (input.source !== 'curated' && !/夜市/.test(name) && tags.delete('night_market')) {
    if (!tags.has('afternoon_tea')) tags.add('meal');
  }

  // 保底：每筆至少 1 個標籤
  if (tags.size === 0) {
    if (input.category === 'food') tags.add('meal');
    else if (input.category === 'indoor_backup') tags.add('indoor_ac');
    else tags.add('scenic');
  }

  // 移除「餐飲卻被誤標付費體驗」等明顯不搭組合
  if (input.category === 'food' && tags.has('paid_experience') && !/體驗|DIY|觀光工廠|入場/.test(text)) {
    tags.delete('paid_experience');
  }
  // 避免餐廳因描述提到「老宅」等字被誤歸為 culture_history（保留名稱本身寫明歷史文化者）
  if (input.category === 'food' && tags.has('culture_history') && !/老街|古蹟|古厝|歷史|文物|故事館|文化館|書院|洋樓|百年/.test(name)) {
    tags.delete('culture_history');
  }
  // 美食類若同時完全沒吃喝標籤，依關鍵字或預設補上 meal
  if (
    input.category === 'food' &&
    !tags.has('meal') &&
    !tags.has('street_food') &&
    !tags.has('afternoon_tea') &&
    !tags.has('night_market') &&
    !tags.has('seafood') &&
    !tags.has('souvenir')
  ) {
    tags.add('meal');
  }

  // 固定輸出順序方便 diff 與測試
  const ORDERED_TAGS: SpotTag[] = [
    'meal',
    'street_food',
    'afternoon_tea',
    'night_market',
    'seafood',
    'shopping',
    'souvenir',
    'old_street',
    'scenic',
    'photo_spot',
    'night_view',
    'ocean_view',
    'relax',
    'nature_walk',
    'beach',
    'family',
    'diy_experience',
    'water_sports',
    'adventure',
    'exhibition',
    'culture_history',
    'temple',
    'hot_spring',
    'indoor_ac',
    'easy_walk',
    'free_spot',
    'paid_experience',
  ];

  return ORDERED_TAGS.filter((t) => tags.has(t));
}
