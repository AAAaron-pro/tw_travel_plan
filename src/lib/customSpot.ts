import type { CuratedSpot, RegionCode, SpotTag } from '../../schema/trip';
import { WEEKDAY_NAMES } from '../constants/labels';

export const SPOT_KINDS = ['美食', '小吃', '咖啡點心', '夜市', '景點', '體驗活動', '展覽'] as const;
export type SpotKind = (typeof SPOT_KINDS)[number];

// 沒有資料時先用同類的常見值，表單會帶出來讓使用者改
const KIND_DEFAULTS: Record<SpotKind, Pick<CuratedSpot, 'category' | 'stayMinutes' | 'estimatedCostTwd' | 'isIndoor'> & { tags: SpotTag[] }> = {
  美食: { category: 'food', stayMinutes: 60, estimatedCostTwd: 300, isIndoor: true, tags: ['meal'] },
  小吃: { category: 'food', stayMinutes: 40, estimatedCostTwd: 100, isIndoor: false, tags: ['street_food'] },
  咖啡點心: { category: 'food', stayMinutes: 60, estimatedCostTwd: 200, isIndoor: true, tags: ['afternoon_tea'] },
  夜市: { category: 'sightseeing', stayMinutes: 90, estimatedCostTwd: 250, isIndoor: false, tags: ['night_market'] },
  景點: { category: 'sightseeing', stayMinutes: 90, estimatedCostTwd: 0, isIndoor: false, tags: ['scenic'] },
  體驗活動: { category: 'sightseeing', stayMinutes: 120, estimatedCostTwd: 800, isIndoor: true, tags: ['diy_experience'] },
  展覽: { category: 'sightseeing', stayMinutes: 90, estimatedCostTwd: 200, isIndoor: true, tags: ['exhibition'] },
};
export const kindDefaults = (kind: SpotKind) => KIND_DEFAULTS[kind];

export function spotKind(spot: CuratedSpot): SpotKind {
  const has = (tag: SpotTag) => Boolean(spot.tags?.includes(tag));
  if (has('night_market')) return '夜市';
  if (spot.category === 'food') {
    if (has('street_food')) return '小吃';
    return has('afternoon_tea') && !has('meal') ? '咖啡點心' : '美食';
  }
  if (has('exhibition')) return '展覽';
  return spot.isActivity ? '體驗活動' : '景點';
}

const NAME_RULES: Array<[RegExp, SpotKind]> = [
  [/夜市/, '夜市'],
  [/陶藝|金工|藍染|手作|DIY|烘焙教室|攀岩|衝浪|SUP|獨木舟|潛水|浮潛|泛舟|飛行傘|密室|卡丁車|體驗/i, '體驗活動'],
  [/美術館|藝廊|畫廊|特展|展覽/, '展覽'],
  [/咖啡|甜點|蛋糕|豆花|冰店|冰品|剉冰|茶館|茶屋|烘焙|coffee|cafe|café/i, '咖啡點心'],
  [/小吃|粿|肉圓|碗糕|鹹粥|米糕|意麵|擔仔麵|蚵仔|滷肉飯|雞肉飯|鹽酥雞|臭豆腐|肉粽|飯糰|早餐|攤/, '小吃'],
  [/餐廳|食堂|火鍋|燒肉|牛排|拉麵|牛肉麵|壽司|居酒屋|海產|海鮮|小館|料理|羊肉|鴨肉|熱炒|麵店|飯店$/, '美食'],
];

/** 先看地圖上登記的類型，沒有再從名稱猜；都看不出來當景點 */
export function guessKind(name: string, osm?: { category?: string; type?: string }): SpotKind {
  const byName = NAME_RULES.find(([rule]) => rule.test(name))?.[1];
  const type = osm?.type ?? '';
  if (/^(cafe|ice_cream|bakery|confectionery|pastry|tea)$/.test(type)) return '咖啡點心';
  if (type === 'fast_food') return '小吃';
  if (/^(restaurant|bar|pub|food_court)$/.test(type)) return byName === '小吃' ? '小吃' : '美食';
  if (/^(gallery|arts_centre)$/.test(type)) return '展覽';
  return byName ?? '景點';
}

const DAY_CODES = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

/** 只認「We-Mo 05:00-12:00」這類寫法；看不懂就回傳 undefined，不亂猜 */
export function closedDaysFromHours(hours: string | undefined): number[] | undefined {
  if (!hours) return undefined;
  const open = new Set<number>();
  for (const rule of hours.split(';').map((r) => r.trim()).filter(Boolean)) {
    if (/^PH\b/.test(rule)) continue;
    const match = rule.match(/^([A-Z][a-z](?:[-,\s]+[A-Z][a-z])*)?\s*(\d{1,2}:\d{2}.*|off|closed)$/);
    if (!match) return undefined;
    const days = new Set<number>();
    for (const part of (match[1] ?? 'Mo-Su').split(/\s*,\s*/)) {
      const [from, to = from] = part.split('-').map((d) => DAY_CODES.indexOf(d.trim()));
      if (from < 0 || to < 0) return undefined;
      for (let d = from; ; d = (d + 1) % 7) {
        days.add(d);
        if (d === to) break;
      }
    }
    const isOff = /^(off|closed)$/.test(match[2]);
    for (const d of days) {
      if (isOff) open.delete(d);
      else open.add(d);
    }
  }
  return open.size === 0 ? undefined : [0, 1, 2, 3, 4, 5, 6].filter((d) => !open.has(d));
}

// 行政區代碼對到我們的分區；離島鄉鎮另外看
const ISO_REGIONS: Record<string, RegionCode> = {
  'TW-TPE': 'taipei', 'TW-NWT': 'new_taipei', 'TW-KEE': 'keelung', 'TW-TAO': 'taoyuan',
  'TW-HSZ': 'hsinchu', 'TW-HSQ': 'hsinchu', 'TW-MIA': 'miaoli', 'TW-TXG': 'taichung',
  'TW-CHA': 'changhua', 'TW-NAN': 'nantou', 'TW-YUN': 'yunlin', 'TW-CYI': 'chiayi',
  'TW-CYQ': 'chiayi', 'TW-TNN': 'tainan', 'TW-KHH': 'kaohsiung', 'TW-PIF': 'pingtung',
  'TW-ILA': 'yilan', 'TW-HUA': 'hualien_taitung', 'TW-TTT': 'hualien_taitung',
  'TW-PEN': 'penghu', 'TW-KIN': 'kinmen', 'TW-LIE': 'matsu',
};
const ISLAND_TOWNS: Array<[RegExp, RegionCode]> = [
  [/琉球鄉/, 'xiaoliuqiu'],
  [/綠島鄉/, 'green_island'],
  [/蘭嶼鄉/, 'orchid_island'],
];

export interface FoundPlace {
  label: string;
  lat: number;
  lng: number;
  region?: RegionCode;
  area?: string;
  kind?: SpotKind;
  closedDays?: number[];
  hours?: string;
  /** 只知道在哪個鄉鎮 */
  approx?: boolean;
}

/** 「22.99, 120.20」或 Google 地圖的完整網址；分享用的短網址不含座標，讀不到 */
export function parseCoords(text: string): { lat: number; lng: number } | null {
  const match =
    text.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) ??
    text.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) ??
    text.match(/(?:^|[=(\s])(\d{2}\.\d+)\s*,\s*(\d{3}\.\d+)/);
  if (!match) return null;
  const [lat, lng] = [Number(match[1]), Number(match[2])];
  return lat > 21 && lat < 27 && lng > 118 && lng < 123 ? { lat, lng } : null;
}

type RawPlace = {
  lat?: string;
  lon?: string;
  name?: string;
  display_name?: string;
  category?: string;
  type?: string;
  address?: Record<string, string>;
  extratags?: Record<string, string> | null;
};

/** 使用者按了才查，一次一筆（OpenStreetMap Nominatim 的使用規範） */
export async function lookupPlace(query: string): Promise<FoundPlace[]> {
  const params = new URLSearchParams({
    format: 'jsonv2',
    limit: '5',
    countrycodes: 'tw',
    'accept-language': 'zh-TW',
    addressdetails: '1',
    extratags: '1',
    q: query,
  });
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`查地點失敗 ${res.status}`);
  const rows: unknown = await res.json();
  if (!Array.isArray(rows)) return [];
  return (rows as RawPlace[]).flatMap((row) => {
    const [lat, lng] = [Number(row.lat), Number(row.lon)];
    if (!row.lat || !row.lon || !Number.isFinite(lat) || !Number.isFinite(lng)) return [];
    const address = row.address ?? {};
    const area = address.suburb ?? address.town ?? address.city_district ?? address.township ?? address.village;
    const label = (row.display_name ?? row.name ?? query).replaceAll('臺', '台');
    const hours = row.extratags?.opening_hours;
    return [
      {
        label,
        lat,
        lng,
        region:
          ISLAND_TOWNS.find(([town]) => town.test(label))?.[1] ??
          ISO_REGIONS[address['ISO3166-2-lvl4'] ?? ''],
        area,
        kind: guessKind(row.name ?? '', row),
        closedDays: closedDaysFromHours(hours),
        hours: hours?.replace(/\b(Su|Mo|Tu|We|Th|Fr|Sa)\b/g, (d) => `週${WEEKDAY_NAMES[DAY_CODES.indexOf(d)]}`),
      },
    ];
  });
}

export function buildCustomSpot(draft: {
  name: string;
  kind: SpotKind;
  region: RegionCode;
  place: FoundPlace;
  stayMinutes: number;
  costTwd: number;
  closedDays: number[];
}): CuratedSpot {
  const { name, kind, region, place, stayMinutes, costTwd, closedDays } = draft;
  const { tags, ...defaults } = KIND_DEFAULTS[kind];
  return {
    ...defaults,
    id: `user-${region}-${name}`,
    region,
    name,
    lat: place.lat,
    lng: place.lng,
    stayMinutes,
    closedDays,
    wheelchairAndStrollerFriendly: false,
    estimatedCostTwd: costTwd,
    source: 'user_input',
    priceSource: 'user_input',
    hoursVerified: false,
    tags,
    ...(place.area ? { area: place.area } : {}),
    ...(kind === '體驗活動' || kind === '展覽' ? { isActivity: true } : {}),
    tips: [
      '你自己加的地方，我們沒有營業時間，出發前先確認。',
      place.approx && '地圖位置只抓到鄉鎮，前後的交通時間會不準。',
    ]
      .filter(Boolean)
      .join('\n'),
  };
}
