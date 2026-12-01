/**
 * TDX 靜態預抓資料讀取與代理快取服務
 * 遵守 Option C 混合高可用：前端嚴禁包含 TDX Client Secret
 */
import routesData from '../data/static/routes.json';
import holidaysData from '../data/static/holidays.json';

export interface TdxStationTimetable {
  stationId: string;
  stationName: string;
  trainNo: string;
  departureTime: string;
  destinationName: string;
}

export function getStaticRoutesData() {
  return routesData;
}

export function getStaticHolidaysData() {
  return holidaysData;
}

export async function fetchHsrTimetableFallback(): Promise<TdxStationTimetable[]> {
  return [
    { stationId: '0990', stationName: '南港', trainNo: '0105', departureTime: '06:15', destinationName: '左營' },
    { stationId: '1000', stationName: '台北', trainNo: '0109', departureTime: '07:11', destinationName: '左營' },
    { stationId: '1030', stationName: '台中', trainNo: '0813', departureTime: '08:36', destinationName: '左營' },
  ];
}
