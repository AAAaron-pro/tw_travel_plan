import { distanceKm, WALK_NOTE } from '../../engine/planner';
import type { LegOptionKind } from '../../engine/legOptions';
import type { CuratedSpot, TransportLeg } from '../../schema/trip';
import { TRANSPORT_LABELS } from '../constants/labels';

const TRAVEL_MODE: Partial<Record<TransportLeg['mode'], string>> = {
  taiwan_tourist_shuttle: 'transit',
  hsr: 'transit',
  tra: 'transit',
  rental_car: 'driving',
  scooter: 'driving',
  youbike: 'bicycling',
};

export const isWalk = (leg: TransportLeg) => leg.discountNotes.includes(WALK_NOTE);

/** 走路、公車，或「台鐵自強 408 次」 */
export const legLabel = (leg: TransportLeg) => {
  if (isWalk(leg)) return '走路';
  if (!leg.train) return TRANSPORT_LABELS[leg.mode];
  const { trainType, trainNo } = leg.train;
  return `${leg.mode === 'tra' && trainType !== '台鐵' ? '台鐵' : ''}${trainType} ${trainNo} 次`;
};

/** 開 Google 地圖查這一段怎麼走；飛機和船查不到，不給連結 */
export function legDirectionsUrl(leg: TransportLeg, from?: CuratedSpot, to?: CuratedSpot): string | null {
  const mode = TRAVEL_MODE[leg.mode];
  if (!mode) return null;
  const point = (spot: CuratedSpot | undefined, name: string) => (spot ? `${spot.lat},${spot.lng}` : name);
  const query = new URLSearchParams({
    api: '1',
    origin: point(from, leg.from),
    destination: point(to, leg.to),
    travelmode: isWalk(leg) ? 'walking' : mode,
  });
  return `https://www.google.com/maps/dir/?${query}`;
}

/** 經緯度，或車站這類直接用名字查的地方 */
export type Place = { lat: number; lng: number } | string;
type NavigateMode = 'walking' | 'bicycling' | 'transit' | 'driving';
const placeText = (place: Place) => (typeof place === 'string' ? place : `${place.lat},${place.lng}`);

/** 從現在的位置導航過去：不給起點，Google 地圖就用手機定位 */
export const navigateUrl = (to: Place, travelmode: NavigateMode) =>
  `https://www.google.com/maps/dir/?${new URLSearchParams({ api: '1', destination: placeText(to), travelmode })}`;

/** 放在頁面裡的 Google 路線圖；網站沒設定金鑰時不顯示 */
export function routeMapUrl(from: Place, to: Place, mode: NavigateMode): string | null {
  const key = import.meta.env.VITE_GOOGLE_MAPS_EMBED_KEY?.trim();
  if (!key) return null;
  return `https://www.google.com/maps/embed/v1/directions?${new URLSearchParams({
    key, origin: placeText(from), destination: placeText(to), mode, language: 'zh-TW', region: 'TW',
  })}`;
}

/** 這一段用哪種方式導航；火車、船、飛機是搭到站，之後看當地有沒有租車 */
export const navigateMode = (leg: TransportLeg | undefined, localModes: TransportLeg['mode'][]) => {
  if (leg && isWalk(leg)) return 'walking';
  if (leg?.mode === 'youbike') return 'bicycling';
  return localModes.some((m) => m === 'rental_car' || m === 'scooter') ? 'driving' : 'transit';
};

const OPTION_TRAVEL_MODE: Record<LegOptionKind, string> = {
  walk: 'walking',
  youbike: 'bicycling',
  transit: 'transit',
  taxi: 'driving',
};
export const LEG_OPTION_LABELS: Record<LegOptionKind, string> = {
  walk: '走路',
  youbike: 'YouBike',
  transit: '大眾運輸',
  taxi: '計程車',
};
export const optionDirectionsUrl = (kind: LegOptionKind, from: CuratedSpot, to: CuratedSpot) =>
  `https://www.google.com/maps/dir/?${new URLSearchParams({
    api: '1',
    origin: `${from.lat},${from.lng}`,
    destination: `${to.lat},${to.lng}`,
    travelmode: OPTION_TRAVEL_MODE[kind],
  })}`;

/** 高鐵、台鐵官網，查時刻和訂票用 */
export const RAIL_SITE: Partial<Record<TransportLeg['mode'], { label: string; url: string }>> = {
  hsr: { label: '高鐵官網訂票', url: 'https://www.thsrc.com.tw/' },
  tra: { label: '台鐵官網訂票', url: 'https://www.railway.gov.tw/' },
};

const FAR_BUS_KM = 10;

/** 沒有公車班次資料，兩站離得遠時先提醒 */
export const isFarByBus = (leg: TransportLeg, from?: CuratedSpot, to?: CuratedSpot) =>
  leg.mode === 'taiwan_tourist_shuttle' && Boolean(from && to) && distanceKm(from!, to!) >= FAR_BUS_KM;
