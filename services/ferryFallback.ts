/**
 * 離島民營與公營船班雙層備援資料庫
 * 針對小琉球、澎湖、綠島、蘭嶼、馬祖、金門航線，提供官方即時確認連結
 */
import ferryData from '../data/static/ferry-fallback.json';
import type { RegionCode } from '../schema/trip';

export interface FerryRouteInfo {
  routeId: string;
  region: RegionCode;
  name: string;
  operator: string;
  departureHarbor: string;
  arrivalHarbor: string;
  estimatedMinutes: number;
  dailyDepartures: string[];
  sourceUrl: string;
  ticketPriceAdultOneWayTwd: number;
  ticketPriceChildOneWayTwd: number;
  ticketPriceSeniorOneWayTwd: number;
}

export const ferryFallbackRoutes: FerryRouteInfo[] = ferryData as FerryRouteInfo[];

export function getFerryRoutesByRegion(region: RegionCode): FerryRouteInfo[] {
  return ferryFallbackRoutes.filter((route) => route.region === region);
}
