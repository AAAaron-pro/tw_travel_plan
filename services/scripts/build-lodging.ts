/**
 * 把觀光署「旅館民宿 - 觀光資訊資料庫」（data.gov.tw/dataset/7780）整理成每區一檔的旅宿名單。
 * 用法：先下載並解壓 Hotel-json.zip，再於專案根目錄執行（把路徑換成 HotelList.json 的位置）：
 * node -e "import('vite').then(v=>v.runnerImport('./services/scripts/build-lodging.ts')).then(r=>r.module.writeLodgingFiles('路徑'))"
 */
import fs from 'node:fs';
import path from 'node:path';
import type { LodgingPlace, RegionCode } from '../../schema/trip';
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

export function toLodgingPlace(raw: RawHotel): { region: RegionCode; place: LodgingPlace } | null {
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
      ...(website && /^https?:\/\/\S+$/.test(website) && URL.canParse(website) ? { website } : {}),
    },
  };
}

export function buildLodgingByRegion(hotels: RawHotel[]): Map<RegionCode, LodgingPlace[]> {
  const byRegion = new Map<RegionCode, Map<string, LodgingPlace>>();
  for (const raw of hotels) {
    const hit = toLodgingPlace(raw);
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

export function writeLodgingFiles(file: string): void {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as Record<string, unknown>;
  const hotels = Object.values(raw).find(Array.isArray) as RawHotel[];
  const outDir = path.resolve(process.cwd(), 'data/lodging');
  fs.mkdirSync(outDir, { recursive: true });
  for (const [region, places] of buildLodgingByRegion(hotels)) {
    const rows = places.map((p) => JSON.stringify(p)).join(',\n');
    fs.writeFileSync(path.join(outDir, `lodging-${region}.json`), `[\n${rows}\n]\n`, 'utf8');
    console.log(region, places.length);
  }
}
