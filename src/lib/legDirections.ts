import { distanceKm } from '../../engine/planner';
import type { CuratedSpot, TransportLeg } from '../../schema/trip';

const TRAVEL_MODE: Partial<Record<TransportLeg['mode'], string>> = {
  taiwan_tourist_shuttle: 'transit',
  hsr: 'transit',
  tra: 'transit',
  rental_car: 'driving',
  scooter: 'driving',
  youbike: 'bicycling',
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
    travelmode: mode,
  });
  return `https://www.google.com/maps/dir/?${query}`;
}

/** 高鐵、台鐵官網，查時刻和訂票用 */
export const RAIL_SITE: Partial<Record<TransportLeg['mode'], { label: string; url: string }>> = {
  hsr: { label: '高鐵官網訂票', url: 'https://www.thsrc.com.tw/' },
  tra: { label: '台鐵官網訂票', url: 'https://www.railway.gov.tw/' },
};

const FAR_BUS_KM = 10;

/** 沒有公車班次資料，兩站離得遠時先提醒 */
export const isFarByBus = (leg: TransportLeg, from?: CuratedSpot, to?: CuratedSpot) =>
  leg.mode === 'taiwan_tourist_shuttle' && Boolean(from && to) && distanceKm(from!, to!) >= FAR_BUS_KM;
