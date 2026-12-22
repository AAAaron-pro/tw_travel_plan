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

export function toLodgingPlace(raw: RawHotel): { region: RegionCode; place: LodgingPlace } | null {
  const city = normalizeText(raw.PostalAddress?.City);
  const town = normalizeText(raw.PostalAddress?.Town);
  const region = mapRegion(city, town) ?? MAINLAND_CITY_REGIONS[city];
  const { PositionLat: lat, PositionLon: lng, LowestPrice: low, TotalRooms: rooms } = raw;
  const name = raw.HotelName?.replace(/\s+/g, ' ').trim();
  if (!region || !name || !town || !rooms || raw.ServiceStatus !== 1) return null;
  if (!isValidTaiwanCoord(lat, lng) || !low || low < MIN_PRICE || low > MAX_PRICE) return null;
  const high = raw.CeilingPrice ?? low;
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
