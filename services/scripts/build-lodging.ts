/**
 * 把觀光署「旅館民宿 - 觀光資訊資料庫」（data.gov.tw/dataset/7780）整理成每區一檔的旅宿名單。
 * 用法：先下載並解壓 Hotel-json.zip，再於專案根目錄執行（把路徑換成 HotelList.json 的位置）：
 * node -e "import('vite').then(v=>v.runnerImport('./services/scripts/build-lodging.ts')).then(r=>r.module.writeLodgingFiles('路徑'))"
 */
import fs from 'node:fs';
import path from 'node:path';
import { distanceKm } from '../../engine/planner';
import type { CuratedSpot, LodgingFeature, LodgingPlace, RegionCode } from '../../schema/trip';
import { isValidTaiwanCoord, mapRegion, normalizeText } from './build-gov-open-spots';

export type RawHotel = {
  HotelName: string;
  PositionLat?: number | null;
  PositionLon?: number | null;
  HotelClasses?: number[] | null;
  HotelStars?: number | null;
  TaiwanHost?: number | null;
  PostalAddress?: { City?: string | null; Town?: string | null } | null;
  ServiceStatus?: number | null;
  TotalRooms?: number | null;
  LowestPrice?: number | null;
  CeilingPrice?: number | null;
  Description?: string | null;
  ServiceInfo?: string | null;
  WebsiteURL?: string | null;
};

const MAINLAND_CITY_REGIONS: Record<string, RegionCode> = {
  新北市: 'new_taipei',
  基隆市: 'keelung',
  桃園市: 'taoyuan',
  新竹縣: 'hsinchu',
  新竹市: 'hsinchu',
  苗栗縣: 'miaoli',
  台中市: 'taichung',
  彰化縣: 'changhua',
  南投縣: 'nantou',
  雲林縣: 'yunlin',
  嘉義縣: 'chiayi',
  嘉義市: 'chiayi',
  高雄市: 'kaohsiung',
  屏東縣: 'pingtung',
  宜蘭縣: 'yilan',
};

// 登記房價有 5 元、69 萬元這類誤植，超出範圍的不採用
const MIN_PRICE = 500;
const MAX_PRICE = 60000;
const HOMESTAY_CLASS = 4;

const INTRO_MAX = 60;

const HAS_FACT =
  /\d+\s*(分|公尺|公里|米|坪|樓|層|間|人)|步行|鄰近|緊鄰|附近|靠近|對面|旁|中心|包棟|老屋|老宅|古厝|百年|三合院|木造|獨棟|海景|山景|夜景|田園|稻田|庭院|花園|露台|頂樓|電梯|親子|早餐|廚房|溫泉|泳池|烤肉|星空|溜滑梯/;
const IS_BOAST = /房型價格|平日.*假日|全世界|全台最|第一品牌|最便宜|最高品質|頂級總統/;

/** 挑業者介紹裡第一句有講實際內容的（位置、建築、設備）；只有形容詞就不收 */
export function lodgingIntro(text: string | null | undefined): string | undefined {
  const plain = (text ?? '')
    .replace(/<[^>]*>|&nbsp;|\p{Extended_Pictographic}|\uFE0F/gu, ' ')
    .replace(/\s+/g, ' ');
  const sentence = plain
    .split(/[。！!；~～]+|\.{2,}|…+/)
    .map((part) => part.replace(/^[\s，、,.)）」』]+|[\s，、,.]+$/g, ''))
    .find((part) => part.length >= 12 && HAS_FACT.test(part) && !IS_BOAST.test(part));
  if (!sentence || sentence.length <= INTRO_MAX) return sentence;
  const head = sentence.slice(0, INTRO_MAX);
  const cut = Math.max(...['，', ',', '、', ' '].map((mark) => head.lastIndexOf(mark)));
  return `${head.slice(0, cut >= 20 ? cut : INTRO_MAX - 1)}…`;
}

// 挑對選房有差的設施，越前面越優先
const AMENITIES: Array<[RegExp, string]> = [
  [/溫泉設施/, '溫泉'],
  [/游泳池/, '泳池'],
  [/兒童遊樂設施/, '兒童遊樂區'],
  [/寵物友善/, '寵物友善'],
  [/無障礙客房/, '無障礙客房'],
  [/接送服務/, '接送'],
  [/停車場/, '停車場'],
  [/餐廳/, '餐廳'],
  [/自助洗衣/, '自助洗衣'],
];
const MAX_AMENITIES = 4;

// 只認得出「這間就是這樣」的寫法；「開車 15 分可到老街」「膠囊咖啡機」不算
const FEATURE_PATTERNS: Array<[LodgingFeature, RegExp]> = [
  ['溫泉', /溫泉設施|湯屋|泡湯|溫泉(旅館|飯店|會館|酒店|民宿|渡假|度假|浴|池|套房|客房|山莊|SPA)/i],
  ['海景', /海景|看海|面海|望海|觀海|面向.{0,4}海/],
  ['山林田園', /山景|田園|稻田|茶園|梯田|雲海|山林|果園|森林(中|裡|環繞)/],
  ['老屋', /老屋|老宅|古厝|三合院|四合院|日式(老|建築|宿舍)|洋樓|百年.{0,3}(老|古|建)/],
  ['設計感', /設計(旅|酒|飯|風|師|感)|文創|工業風|北歐風|極簡風|藝術(旅|酒|飯)/],
  ['親子', /親子(?!丼)|溜滑梯|球池|兒童遊(戲|樂)|遊戲室|沙坑|戲水池/],
  ['寵物友善', /寵物友善|(歡迎|可).{0,4}(寵物|毛小孩|毛孩)/],
  ['包棟', /包棟|整棟|villa/i],
  ['泳池', /泳池/],
  ['青年旅館', /背包客(棧|房|民宿|國際|旅)|青年旅|青旅|膠囊(旅|房|飯)|床位|hostel/i],
  ['汽車旅館', /汽車旅館|motel/i],
];
const WALK_KM = 0.6;
type Point = { lat: number; lng: number };
export type Nearby = { stations: Point[]; markets: Point[] };

export function lodgingFeatures(text: string, at: Point, nearby: Nearby): LodgingFeature[] {
  const isNear = (points: Point[]) => points.some((p) => distanceKm(at, p) <= WALK_KM);
  return [
    ...FEATURE_PATTERNS.filter(([, pattern]) => pattern.test(text)).map(([feature]) => feature),
    ...(isNear(nearby.stations) ? (['走路到車站'] as const) : []),
    ...(isNear(nearby.markets) ? (['走路到夜市老街'] as const) : []),
  ];
}

export function toLodgingPlace(raw: RawHotel, nearby: Nearby = { stations: [], markets: [] }): { region: RegionCode; place: LodgingPlace } | null {
  const city = normalizeText(raw.PostalAddress?.City);
  const town = normalizeText(raw.PostalAddress?.Town);
  const region = mapRegion(city, town) ?? MAINLAND_CITY_REGIONS[city];
  const { PositionLat: lat, PositionLon: lng, LowestPrice: low, TotalRooms: rooms } = raw;
  const name = raw.HotelName?.replace(/\s+/g, ' ').trim();
  if (!region || !name || !town || !rooms || raw.ServiceStatus !== 1) return null;
  if (!isValidTaiwanCoord(lat, lng) || !low || low < MIN_PRICE || low > MAX_PRICE) return null;
  const high = raw.CeilingPrice ?? low;
  const intro = lodgingIntro(raw.Description);
  const amenities = AMENITIES.filter(([pattern]) => pattern.test(raw.ServiceInfo ?? ''))
    .map(([, label]) => label)
    .slice(0, MAX_AMENITIES);
  const website = raw.WebsiteURL?.trim();
  const features = lodgingFeatures(
    [name, raw.Description, raw.ServiceInfo].join(' '),
    { lat, lng: Number(lng) },
    nearby,
  );
  return {
    region,
    place: {
      name,
      city,
      town,
      lat: Number(lat.toFixed(4)),
      lng: Number(Number(lng).toFixed(4)),
      kind: raw.HotelClasses?.includes(HOMESTAY_CLASS) ? 'homestay' : 'hotel',
      rooms,
      lowTwd: low,
      highTwd: high >= low && high <= MAX_PRICE ? high : low,
      ...(raw.HotelStars ? { stars: raw.HotelStars } : {}),
      ...(raw.TaiwanHost ? { taiwanHost: true } : {}),
      ...(intro ? { intro } : {}),
      ...(amenities.length > 0 ? { amenities } : {}),
      ...(features.length > 0 ? { features } : {}),
      ...(website && /^https?:\/\/\S+$/.test(website) && URL.canParse(website) ? { website } : {}),
    },
  };
}

export function buildLodgingByRegion(hotels: RawHotel[], nearby?: Nearby): Map<RegionCode, LodgingPlace[]> {
  const byRegion = new Map<RegionCode, Map<string, LodgingPlace>>();
  for (const raw of hotels) {
    const hit = toLodgingPlace(raw, nearby);
    if (!hit) continue;
    const places = byRegion.get(hit.region) ?? new Map<string, LodgingPlace>();
    byRegion.set(hit.region, places);
    const key = `${hit.place.town}|${hit.place.name}`;
    if (!places.has(key)) places.set(key, hit.place);
  }
  return new Map(
    [...byRegion].map(([region, places]) => [
      region,
      [...places.values()].sort((a, b) => (a.town + a.name < b.town + b.name ? -1 : 1)),
    ]),
  );
}

const STATIONS_QUERY =
  '[out:json][timeout:60];node["railway"="station"]["station"!="miniature"]["disused"!="yes"](21.8,119.9,25.4,122.1);out;';

async function fetchStations(): Promise<Point[]> {
  const res = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'osm-station-lookup/1.0' },
    body: `data=${encodeURIComponent(STATIONS_QUERY)}`,
    signal: AbortSignal.timeout(70_000),
  });
  if (!res.ok) throw new Error(`車站查不到：HTTP ${res.status}`);
  const { elements } = (await res.json()) as { elements: Array<{ lat: number; lon: number }> };
  if (elements.length < 200) throw new Error(`車站只查到 ${elements.length} 個，稍後再跑`);
  return elements.map((e) => ({ lat: e.lat, lng: e.lon }));
}

const readMarkets = (): Point[] =>
  fs
    .readdirSync('data/regions')
    .filter((f) => f.endsWith('.json'))
    .flatMap((f) => JSON.parse(fs.readFileSync(path.join('data/regions', f), 'utf8')) as CuratedSpot[])
    .filter((s) => /夜市|老街/.test(s.name) && s.tags?.some((t) => t === 'night_market' || t === 'old_street'));

export async function writeLodgingFiles(file: string): Promise<void> {
  const nearby = { stations: await fetchStations(), markets: readMarkets() };
  const raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as Record<string, unknown>;
  const hotels = Object.values(raw).find(Array.isArray) as RawHotel[];
  const outDir = path.resolve(process.cwd(), 'data/lodging');
  fs.mkdirSync(outDir, { recursive: true });
  for (const [region, places] of buildLodgingByRegion(hotels, nearby)) {
    const rows = places.map((p) => JSON.stringify(p)).join(',\n');
    fs.writeFileSync(path.join(outDir, `lodging-${region}.json`), `[\n${rows}\n]\n`, 'utf8');
    console.log(region, places.length);
  }
}
