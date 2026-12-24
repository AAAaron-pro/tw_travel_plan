import curatedRoutes from '../data/curated/routes.json';
import ferryFallback from '../data/ferry-fallback.json';
import {
  countTravelers,
  tripSegments,
  type BudgetBreakdown,
  type IdentityCostShare,
  type IdentityKey,
  type LodgingTier,
  type OriginRegion,
  type RegionCode,
  type TransportPreference,
  type TripInput,
} from '../schema/trip';

export type HolidayRecord = {
  isHoliday?: boolean;
  isWeekend?: boolean;
  name?: string;
};

export type HolidayMap = Record<string, HolidayRecord>;

const IDENTITY_ORDER: IdentityKey[] = [
  'adult',
  'collegeStudent',
  'senior65Plus',
  'child3To12',
  'infantUnder3',
  'disabled',
  'disabledCompanion',
];

const LODGING_BASE_PER_NIGHT: Record<LodgingTier, number> = {
  budget: 1800,
  standard: 3200,
  premium: 5600,
  none: 0,
};

const IDENTITY_DISCOUNT_RATE: Record<IdentityKey, number> = {
  adult: 1.0,
  collegeStudent: 0.85,
  senior65Plus: 0.5,
  child3To12: 0.5,
  infantUnder3: 0.0,
  disabled: 0.5,
  disabledCompanion: 1.0,
};

function toUtcDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function formatUtcDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isHolidayOrWeekendDate(dateStr: string, holidays?: HolidayMap): boolean {
  const entry = holidays?.[dateStr];
  if (entry?.isHoliday || entry?.isWeekend) return true;
  const day = toUtcDate(dateStr).getUTCDay();
  return day === 0 || day === 6;
}

function countHolidayNights(
  startDateStr: string,
  days: number,
  holidays?: HolidayMap,
): { costTwd: number; originalCostTwd: number; holidayNights: number } {
  const nights = Math.max(0, Math.floor(days) - 1);
  let costTwd = 0;
  let originalCostTwd = 0;
  let holidayNights = 0;

  for (let i = 0; i < nights; i++) {
    const cur = new Date(toUtcDate(startDateStr).getTime() + i * 86400000);
    const dateStr = formatUtcDate(cur);
    const isPeak = isHolidayOrWeekendDate(dateStr, holidays);
    if (isPeak) holidayNights += 1;
    costTwd += isPeak ? 1 : 0;
    originalCostTwd += 1;
  }

  return { costTwd, originalCostTwd, holidayNights };
}

export function formatDiscountLabel(rate: number): string {
  const tenths = Math.round(rate * 100) / 10;
  if (Number.isInteger(tenths)) {
    return `${tenths} 折`;
  }
  return `${Math.round(rate * 100)} 折`;
}

export function getHsrEarlyBirdDiscount(daysBeforeDeparture: number): number {
  if (daysBeforeDeparture >= 28) return 0.65;
  if (daysBeforeDeparture >= 8) return 0.8;
  if (daysBeforeDeparture >= 5) return 0.9;
  return 1.0;
}

export function calculateDisabledCompanionFares(
  disabledCount: number,
  companionCount: number,
  baseFareTwd: number,
): {
  eligibleHalfFareCount: number;
  fullFareOverflowCount: number;
  totalFareTwd: number;
} {
  const safeDisabled = Math.max(0, Math.floor(disabledCount));
  const safeCompanion = Math.max(0, Math.floor(companionCount));
  const safeFare = Math.max(0, Math.round(baseFareTwd));
  const eligibleHalfFareCount = Math.min(safeDisabled, safeCompanion);
  const fullFareOverflowCount = Math.max(0, safeCompanion - safeDisabled);
  const halfFareUnit = Math.round(safeFare * 0.5);
  const totalFareTwd =
    eligibleHalfFareCount * halfFareUnit + fullFareOverflowCount * safeFare;

  return {
    eligibleHalfFareCount,
    fullFareOverflowCount,
    totalFareTwd,
  };
}

export function calculateLodgingCost(
  startDate: string,
  days: number,
  lodgingTier: LodgingTier,
  roomCount = 1,
  holidays?: HolidayMap,
): {
  totalLodgingTwd: number;
  originalLodgingTwd: number;
  weekdayShiftSavingHint?: {
    suggestedStartDate: string;
    estimatedSaveTwd: number;
    reason: string;
  };
} {
  const nights = Math.max(0, Math.floor(days) - 1);
  const rooms = Math.max(1, Math.floor(roomCount));
  const basePerRoomNight = LODGING_BASE_PER_NIGHT[lodgingTier] ?? 0;

  if (nights === 0 || basePerRoomNight === 0) {
    return {
      totalLodgingTwd: 0,
      originalLodgingTwd: 0,
    };
  }

  let totalLodgingTwd = 0;
  let originalLodgingTwd = 0;
  let currentHolidayNights = 0;

  for (let i = 0; i < nights; i++) {
    const cur = new Date(toUtcDate(startDate).getTime() + i * 86400000);
    const dateStr = formatUtcDate(cur);
    const isPeak = isHolidayOrWeekendDate(dateStr, holidays);
    const multiplier = isPeak ? 1.35 : 1.0;
    if (isPeak) currentHolidayNights += 1;

    originalLodgingTwd += Math.round(basePerRoomNight * rooms);
    totalLodgingTwd += Math.round(basePerRoomNight * rooms * multiplier);
  }

  let weekdayShiftSavingHint:
    | {
        suggestedStartDate: string;
        estimatedSaveTwd: number;
        reason: string;
      }
    | undefined;

  if (currentHolidayNights > 0) {
    const baseMs = toUtcDate(startDate).getTime();
    let bestCandidate:
      | {
          dateStr: string;
          holidayNights: number;
          costTwd: number;
        }
      | undefined;

    for (let offset = 1; offset <= 14; offset++) {
      const candidateStr = formatUtcDate(new Date(baseMs + offset * 86400000));
      const summary = countHolidayNights(candidateStr, days, holidays);
      if (summary.holidayNights < currentHolidayNights) {
        let candidateLodgingCost = 0;
        for (let i = 0; i < nights; i++) {
          const cur = new Date(toUtcDate(candidateStr).getTime() + i * 86400000);
          const dStr = formatUtcDate(cur);
          const isPeak = isHolidayOrWeekendDate(dStr, holidays);
          candidateLodgingCost += Math.round(
            basePerRoomNight * rooms * (isPeak ? 1.35 : 1.0),
          );
        }
        bestCandidate = {
          dateStr: candidateStr,
          holidayNights: summary.holidayNights,
          costTwd: candidateLodgingCost,
        };
        break;
      }
    }

    if (bestCandidate) {
      const saveTwd = Math.round(totalLodgingTwd - bestCandidate.costTwd);
      if (saveTwd > 0) {
        const reducedNights = currentHolidayNights - bestCandidate.holidayNights;
        weekdayShiftSavingHint = {
          suggestedStartDate: bestCandidate.dateStr,
          estimatedSaveTwd: saveTwd,
          reason: `改從 ${bestCandidate.dateStr} 出發可減少 ${reducedNights} 晚假日／連假房價係數，住宿預估省下 NT$${saveTwd}`,
        };
      }
    }
  }

  return {
    totalLodgingTwd,
    originalLodgingTwd,
    weekdayShiftSavingHint,
  };
}

type RouteFareTable = Record<string, Record<string, number | undefined> | undefined>;
type OriginHubEntry = {
  label?: string;
  hsrStation?: string;
  traStation?: string;
  airport?: string;
  airportCode?: string;
  harbor?: string;
};

const OFFSHORE_REGIONS: ReadonlySet<RegionCode> = new Set([
  'penghu',
  'xiaoliuqiu',
  'kinmen',
  'matsu',
  'green_island',
  'orchid_island',
]);

// 東部與無高鐵直達的本島縣市，去回程與早鳥折扣都不套用高鐵
const NO_HSR_MAINLAND: ReadonlySet<RegionCode> = new Set([
  'hualien_taitung',
  'yilan',
  'keelung',
  'nantou',
]);

export function isOffshoreRegion(region: RegionCode): boolean {
  return OFFSHORE_REGIONS.has(region);
}

export function extractAirportCode(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const match = raw.match(/\(([A-Z]{3})\)/);
  return match ? match[1] : raw.trim() || undefined;
}

function findFerryFallbackRoute(origin: OriginRegion, destination: RegionCode) {
  let targetRouteId: string | undefined;
  switch (destination) {
    case 'penghu':
      targetRouteId =
        origin === 'kaohsiung' || origin === 'pingtung'
          ? 'kaohsiung-magong-penghu-wheel'
          : 'budai-magong-penghu';
      break;
    case 'xiaoliuqiu':
      targetRouteId = 'donggang-xiaoliuqiu-joint';
      break;
    case 'green_island':
      targetRouteId = 'fugang-green-island';
      break;
    case 'orchid_island':
      targetRouteId =
        origin === 'pingtung' || origin === 'kaohsiung'
          ? 'houbihu-orchid-island'
          : 'fugang-orchid-island';
      break;
    case 'matsu':
      targetRouteId = 'keelung-nangan-matsu';
      break;
    default:
      return undefined;
  }
  return ferryFallback.routes.find((r) => r.routeId === targetRouteId);
}

export interface RoundtripTransportResolution {
  mode: TransportPreference;
  originPoint: string;
  roundtripFullFarePerPersonTwd: number;
  oneWayFullFarePerPersonTwd: number | null;
  fareFound: boolean;
  estimatedMinutes: number;
  source: 'tdx_static' | 'ferry_fallback' | 'distance_estimate';
  sourceUrl?: string;
  /** 船班時刻表的去程／回程時刻；有值時排程照表走，不從景點時間反推 */
  outboundTimes?: FerryTimes;
  returnTimes?: FerryTimes;
  /** 船班抵達的港口，目的地當天沒排景點時拿來當起訖點 */
  arrivalPoint?: string;
  /** 無直達路線時的轉乘提示 */
  transferNote?: string;
}

type LatLng = readonly [number, number];

const ORIGIN_COORDS: Record<OriginRegion, LatLng> = {
  taipei_keelung: [25.05, 121.52],
  taoyuan_hsinchu_miaoli: [24.8, 120.97],
  taichung_changhua_nantou: [24.14, 120.68],
  chiayi_yunlin: [23.48, 120.44],
  tainan: [23.0, 120.21],
  kaohsiung: [22.64, 120.3],
  pingtung: [22.67, 120.49],
  yilan_hualien_taitung: [23.99, 121.6],
};

const MAINLAND_COORDS: Partial<Record<RegionCode, LatLng>> = {
  taipei: [25.05, 121.52],
  new_taipei: [25.01, 121.46],
  keelung: [25.13, 121.74],
  taoyuan: [24.99, 121.31],
  hsinchu: [24.8, 120.97],
  miaoli: [24.57, 120.82],
  taichung: [24.14, 120.68],
  changhua: [24.08, 120.54],
  nantou: [23.92, 120.68],
  yunlin: [23.71, 120.54],
  chiayi: [23.48, 120.44],
  tainan: [23.0, 120.21],
  kaohsiung: [22.64, 120.3],
  pingtung: [22.67, 120.49],
  yilan: [24.75, 121.76],
  hualien_taitung: [23.5, 121.4],
};

// 沒有票價資料時，每公里抓 2.5 元估
export const ESTIMATED_FARE_PER_KM = 2.5;
// 從時間反推里程，繞過中央山脈的路線才不會低估
const estimatedFare = (roadMinutes: number) =>
  Math.max(50, Math.round(((Math.max(0, roadMinutes - 15) / 0.95) * ESTIMATED_FARE_PER_KM) / 10) * 10);
// 台中高鐵站往南投的客運，單程抓 200 元
const NANTOU_SHUTTLE_FARE = 200;

export type ArrivalHub = { lat: number; lng: number; station?: string };

// 各運具到目的地的下車點，座標核對自 OpenStreetMap 與 data/regions；沒列的組合就不估接駁
const HSR_HUBS: Partial<Record<RegionCode, ArrivalHub[]>> = {
  taipei: [{ lat: 25.0477, lng: 121.5171, station: '台北' }],
  new_taipei: [{ lat: 25.0143, lng: 121.464, station: '板橋' }],
  taoyuan: [{ lat: 25.013, lng: 121.2149, station: '桃園' }],
  hsinchu: [{ lat: 24.8081, lng: 121.0402, station: '新竹' }],
  miaoli: [{ lat: 24.6055, lng: 120.8255, station: '苗栗' }],
  taichung: [{ lat: 24.1117, lng: 120.6158, station: '台中' }],
  changhua: [{ lat: 23.8739, lng: 120.5748, station: '彰化' }],
  // 南投沒有高鐵站，在台中站轉乘
  nantou: [{ lat: 24.1117, lng: 120.6158, station: '台中' }],
  yunlin: [{ lat: 23.7364, lng: 120.4164, station: '雲林' }],
  chiayi: [{ lat: 23.4592, lng: 120.3238, station: '嘉義' }],
  tainan: [{ lat: 22.9247, lng: 120.2864, station: '台南' }],
  kaohsiung: [{ lat: 22.6871, lng: 120.3077, station: '左營' }],
  // 屏東沒有高鐵站，在左營站轉乘
  pingtung: [{ lat: 22.6871, lng: 120.3077, station: '左營' }],
};
const TRA_HUBS: Partial<Record<RegionCode, ArrivalHub[]>> = {
  taipei: [{ lat: 25.0477, lng: 121.5171, station: '台北' }],
  new_taipei: [{ lat: 25.0143, lng: 121.464, station: '板橋' }],
  keelung: [{ lat: 25.1323, lng: 121.7394, station: '基隆' }],
  taoyuan: [{ lat: 24.9893, lng: 121.3136, station: '桃園' }],
  hsinchu: [{ lat: 24.8017, lng: 120.9694, station: '新竹' }],
  miaoli: [{ lat: 24.5698, lng: 120.8225, station: '苗栗' }],
  taichung: [{ lat: 24.1371, lng: 120.6869, station: '台中' }],
  changhua: [{ lat: 24.0816, lng: 120.5384, station: '彰化' }],
  yunlin: [{ lat: 23.7119, lng: 120.5411, station: '斗六' }],
  chiayi: [{ lat: 23.4792, lng: 120.4412, station: '嘉義' }],
  tainan: [{ lat: 22.9972, lng: 120.2126, station: '台南' }],
  kaohsiung: [{ lat: 22.6394, lng: 120.304, station: '高雄' }],
  pingtung: [{ lat: 22.6689, lng: 120.4864, station: '屏東' }],
  yilan: [{ lat: 24.7546, lng: 121.7583, station: '宜蘭' }],
  // 花東很長，看行程離哪一站近
  hualien_taitung: [{ lat: 23.994, lng: 121.6009, station: '花蓮' }, { lat: 23.3316, lng: 121.3117, station: '玉里' }, { lat: 23.1261, lng: 121.2195, station: '池上' }, { lat: 22.7938, lng: 121.123, station: '台東' }],
};
const AIR_HUBS: Partial<Record<RegionCode, ArrivalHub[]>> = {
  hualien_taitung: [{ lat: 24.0257, lng: 121.6138 }, { lat: 22.7557, lng: 121.1071 }],
  penghu: [{ lat: 23.5688, lng: 119.629 }],
  kinmen: [{ lat: 24.4285, lng: 118.3594 }],
  // 南竿、北竿各有機場
  matsu: [{ lat: 26.1603, lng: 119.9586 }, { lat: 26.2243, lng: 120.0015 }],
  green_island: [{ lat: 22.6734, lng: 121.4664 }],
  orchid_island: [{ lat: 22.0287, lng: 121.5337 }],
};
const FERRY_HUBS: Partial<Record<RegionCode, ArrivalHub[]>> = {
  penghu: [{ lat: 23.5631, lng: 119.5652 }],
  xiaoliuqiu: [{ lat: 22.3528, lng: 120.3843 }],
  matsu: [{ lat: 26.1618, lng: 119.9388 }],
  green_island: [{ lat: 22.659, lng: 121.4746 }],
  orchid_island: [{ lat: 22.0584, lng: 121.5082 }],
};

export function arrivalHubs(mode: TransportPreference, destination: RegionCode): ArrivalHub[] {
  const table = { hsr: HSR_HUBS, tra: TRA_HUBS, domestic_air: AIR_HUBS, ferry: FERRY_HUBS }[
    mode as string
  ];
  return table?.[destination] ?? [];
}

const NORTH: ReadonlySet<string> = new Set(['taipei_keelung', 'taipei', 'new_taipei', 'keelung']);
const EAST: ReadonlySet<string> = new Set(['yilan_hualien_taitung', 'yilan', 'hualien_taitung']);
// 台南以南往花東走南迴，不用繞台北
const SOUTH: ReadonlySet<string> = new Set(['tainan', 'kaohsiung', 'pingtung']);

const straightKm = ([lat1, lng1]: LatLng, [lat2, lng2]: LatLng) =>
  Math.hypot((lat1 - lat2) * 111, (lng1 - lng2) * 101);

/**
 * 本島跨區單程時間，用兩地直線距離估算，中央山脈擋住的西部↔東部改繞台北計算。
 * shortcut: 以縣市中心點估算、不查班表，接上 TDX 即時班次後改用實際時刻
 */
export function estimateMainlandMinutes(
  mode: TransportPreference,
  origin: OriginRegion | RegionCode,
  destination: RegionCode,
): number {
  const from = ORIGIN_COORDS[origin as OriginRegion] ?? MAINLAND_COORDS[origin as RegionCode] ?? ORIGIN_COORDS.taipei_keelung;
  const to = MAINLAND_COORDS[destination];
  if (!to) return 120;
  const crosses = EAST.has(origin) !== EAST.has(destination);
  const west = EAST.has(origin) ? destination : origin;
  const east = EAST.has(origin) ? origin : destination;
  const viaTaipei =
    crosses && !NORTH.has(west) && !(SOUTH.has(west) && east !== 'yilan');
  const taipei = ORIGIN_COORDS.taipei_keelung;
  const km = viaTaipei
    ? straightKm(from, taipei) + straightKm(taipei, to)
    : straightKm(from, to);
  const minutesPerKm = mode === 'hsr' ? 0.32 : mode === 'domestic_air' ? 0.2 : 0.95;
  const overhead = mode === 'domestic_air' ? 50 : 15;
  return Math.max(20, Math.round((overhead + km * minutesPerKm) / 5) * 5);
}

const HARBOR_ORIGIN: Record<string, OriginRegion> = {
  台東: 'yilan_hualien_taitung',
  屏東: 'pingtung',
  高雄: 'kaohsiung',
  嘉義: 'chiayi_yunlin',
  基隆: 'taipei_keelung',
};

type FerryTimes = { departureTime: string; arrivalTime: string };

// shortcut: 不分季節取時刻表第一班去程、最後一班回程，日後要依出發日挑當季班次
function ferryResolution(
  route: NonNullable<ReturnType<typeof findFerryFallbackRoute>>,
  origin: OriginRegion,
): RoundtripTransportResolution {
  const needsTransfer = HARBOR_ORIGIN[route.from.slice(0, 2)] !== origin;
  const back = 'returnSchedules' in route ? route.returnSchedules : undefined;
  const pick = (t?: FerryTimes): FerryTimes | undefined =>
    t ? { departureTime: t.departureTime, arrivalTime: t.arrivalTime } : undefined;
  return {
    mode: 'ferry',
    originPoint: route.from,
    oneWayFullFarePerPersonTwd: route.faresTwd.adultOneWay,
    roundtripFullFarePerPersonTwd: route.faresTwd.adultRoundTrip,
    fareFound: true,
    estimatedMinutes: route.estimatedMinutes,
    source: 'ferry_fallback',
    sourceUrl: route.sourceUrl,
    outboundTimes: pick(route.schedules[0]),
    returnTimes: pick(back?.[back.length - 1]),
    arrivalPoint: route.to,
    ...(needsTransfer
      ? { transferNote: `要先自行到${route.from}搭船，到碼頭的時間與車資沒有算進來` }
      : {}),
  };
}

function resolveOriginLabelForMode(
  hub: OriginHubEntry | undefined,
  origin: OriginRegion,
  mode: TransportPreference,
): string {
  if (mode === 'hsr') return hub?.hsrStation ?? hub?.label ?? origin;
  if (mode === 'tra') return hub?.traStation ?? hub?.label ?? origin;
  if (mode === 'domestic_air') return hub?.airport ?? hub?.label ?? origin;
  if (mode === 'ferry') return hub?.harbor ?? hub?.label ?? origin;
  return hub?.label ?? origin;
}

/** 出發地本來就包含的縣市，不用另外算去回程 */
export const ORIGIN_COVERS: Record<OriginRegion, readonly RegionCode[]> = {
  taipei_keelung: ['taipei', 'new_taipei', 'keelung'],
  taoyuan_hsinchu_miaoli: ['taoyuan', 'hsinchu', 'miaoli'],
  taichung_changhua_nantou: ['taichung', 'changhua', 'nantou'],
  chiayi_yunlin: ['chiayi', 'yunlin'],
  tainan: ['tainan'],
  kaohsiung: ['kaohsiung'],
  pingtung: ['pingtung'],
  yilan_hualien_taitung: ['yilan', 'hualien_taitung'],
};

export function resolveRoundtripTransport(
  origin: OriginRegion,
  destination: RegionCode,
  chosenTransport: readonly TransportPreference[],
): RoundtripTransportResolution {
  // 高雄和屏東的高鐵都在左營站上下車，互相往來只能搭台鐵
  const isSameHsrStation =
    (origin === 'kaohsiung' && destination === 'pingtung') ||
    (origin === 'pingtung' && destination === 'kaohsiung');
  // 宜花東沒有高鐵，和反方向去花東一樣改排台鐵；搭高鐵要先坐車到南港，那段不能漏掉
  const isEastOrigin = origin === 'yilan_hualien_taitung';
  const noHsrNote =
    isEastOrigin && !isOffshoreRegion(destination) && chosenTransport.includes('hsr') && !chosenTransport.includes('tra')
      ? { transferNote: '宜花東沒有高鐵，改排台鐵' }
      : {};
  const preferredTransport = isSameHsrStation || isEastOrigin
    ? chosenTransport.map((m) => (m === 'hsr' ? 'tra' : m))
    : chosenTransport;
  const originHubs = curatedRoutes.originHubs as Record<string, OriginHubEntry | undefined>;
  const airTable = curatedRoutes.domesticAirOneWayFullFareTwd as RouteFareTable;
  const hsrTable = curatedRoutes.hsrOneWayFullFareTwd as RouteFareTable;
  const traTable = curatedRoutes.traOneWayFullFareTwd as RouteFareTable;
  const hub = originHubs[origin];

  if (isOffshoreRegion(destination)) {
    // 第一輪：依旅客勾選順序查有票價表的飛機或船班
    for (const mode of preferredTransport) {
      if (mode === 'domestic_air') {
        const airport = hub?.airportCode ?? extractAirportCode(hub?.airport);
        const oneWay = airport ? airTable[destination]?.[airport] : undefined;
        if (typeof oneWay === 'number' && oneWay > 0) {
          return {
            mode: 'domestic_air',
            originPoint: resolveOriginLabelForMode(hub, origin, 'domestic_air'),
            oneWayFullFarePerPersonTwd: oneWay,
            roundtripFullFarePerPersonTwd: oneWay * 2,
            fareFound: true,
            estimatedMinutes: 90,
            source: 'tdx_static',
          };
        }
      }
      if (mode === 'ferry') {
        const route = findFerryFallbackRoute(origin, destination);
        if (route && route.faresTwd.adultRoundTrip > 0) {
          return ferryResolution(route, origin);
        }
      }
    }

    // 第二輪：小琉球沒有機場，強制走東港船班
    if (destination === 'xiaoliuqiu') {
      const route = findFerryFallbackRoute(origin, 'xiaoliuqiu');
      if (route && route.faresTwd.adultRoundTrip > 0) {
        return ferryResolution(route, origin);
      }
    }

    // 勾的運具沒有這條路線，或只勾本島運具時，改用票價表裡真的有的飛機或船，不編不存在的班次
    const noFerryNote =
      preferredTransport.includes('ferry') && !preferredTransport.includes('domestic_air')
        ? { transferNote: '這條路線查不到船班，改排飛機' }
        : {};
    const airport = hub?.airportCode ?? extractAirportCode(hub?.airport);
    const fallbackAirOneWay = airport ? airTable[destination]?.[airport] : undefined;
    if (typeof fallbackAirOneWay === 'number' && fallbackAirOneWay > 0) {
      return {
        mode: 'domestic_air',
        originPoint: resolveOriginLabelForMode(hub, origin, 'domestic_air'),
        oneWayFullFarePerPersonTwd: fallbackAirOneWay,
        roundtripFullFarePerPersonTwd: fallbackAirOneWay * 2,
        fareFound: true,
        estimatedMinutes: 90,
        source: 'tdx_static',
        ...noFerryNote,
      };
    }
    const fallbackFerry = findFerryFallbackRoute(origin, destination);
    if (fallbackFerry && fallbackFerry.faresTwd.adultRoundTrip > 0) {
      const ferry = ferryResolution(fallbackFerry, origin);
      return preferredTransport.includes('domestic_air') && !preferredTransport.includes('ferry')
        ? { ...ferry, transferNote: ['出發地查不到直飛航班，改搭船', ferry.transferNote].filter(Boolean).join('；') }
        : ferry;
    }

    return {
      mode: 'domestic_air',
      originPoint: resolveOriginLabelForMode(hub, origin, 'domestic_air'),
      oneWayFullFarePerPersonTwd: null,
      roundtripFullFarePerPersonTwd: 2400,
      fareFound: false,
      estimatedMinutes: 90,
      source: 'distance_estimate',
      ...noFerryNote,
    };
  }

  // 只勾機車、單車、公車的人，去回程還是搭台鐵
  const hasLongHaul = preferredTransport.some((m) =>
    ['hsr', 'tra', 'domestic_air', 'rental_car'].includes(m));
  // 本島去回程不可出現船班
  for (const mode of hasLongHaul ? preferredTransport : (['tra'] as const)) {
    if (mode === 'hsr' && !NO_HSR_MAINLAND.has(destination)) {
      const oneWay = hsrTable[origin]?.[destination];
      if (typeof oneWay === 'number' && oneWay > 0) {
        return {
          mode: 'hsr',
          originPoint: resolveOriginLabelForMode(hub, origin, 'hsr'),
          oneWayFullFarePerPersonTwd: oneWay,
          roundtripFullFarePerPersonTwd: oneWay * 2,
          fareFound: true,
          estimatedMinutes: estimateMainlandMinutes('hsr', origin, destination),
          source: 'tdx_static',
        };
      }
    }
    if (mode === 'tra') {
      const oneWay = traTable[origin]?.[destination];
      if (typeof oneWay === 'number' && oneWay > 0) {
        return {
          mode: 'tra',
          originPoint: resolveOriginLabelForMode(hub, origin, 'tra'),
          oneWayFullFarePerPersonTwd: oneWay,
          roundtripFullFarePerPersonTwd: oneWay * 2,
          fareFound: true,
          estimatedMinutes: estimateMainlandMinutes('tra', origin, destination),
          source: 'tdx_static',
          ...noHsrNote,
        };
      }
    }
  }

  // 南投無高鐵直達站，外縣市勾高鐵時改示高鐵至台中站轉乘台灣好行／公車，不編票價
  if (
    destination === 'nantou' &&
    origin !== 'taichung_changhua_nantou' &&
    preferredTransport.includes('hsr')
  ) {
    return {
      mode: 'hsr',
      originPoint: resolveOriginLabelForMode(hub, origin, 'hsr'),
      oneWayFullFarePerPersonTwd: null,
      roundtripFullFarePerPersonTwd:
        ((hsrTable[origin]?.taichung ?? estimatedFare(estimateMainlandMinutes('tra', origin, 'taichung'))) +
          NANTOU_SHUTTLE_FARE) * 2,
      fareFound: false,
      // 台中站之後的轉乘時間由排程依第一站距離另外估
      estimatedMinutes: estimateMainlandMinutes('hsr', origin, 'taichung'),
      source: 'distance_estimate',
      transferNote: '高鐵至台中站轉乘台灣好行／公車往南投',
    };
  }

  // 票價表查無路線（如中彰投→屏東）或同區出發時，維持本島合理運具並標記無票價資料
  const fallbackMainlandMode: TransportPreference =
    preferredTransport.find(
      (m) =>
        (m === 'hsr' && !NO_HSR_MAINLAND.has(destination)) ||
        m === 'tra' ||
        (m === 'domestic_air' && destination === 'hualien_taitung'),
    ) ??
    preferredTransport.find((m) => m === 'rental_car') ??
    'tra';

  return {
    mode: fallbackMainlandMode,
    originPoint: resolveOriginLabelForMode(hub, origin, fallbackMainlandMode),
    oneWayFullFarePerPersonTwd: null,
    // 開車的油錢照車數算，由排程另外加進總花費
    roundtripFullFarePerPersonTwd: ORIGIN_COVERS[origin].includes(destination) || fallbackMainlandMode === 'rental_car'
      ? 0
      : estimatedFare(estimateMainlandMinutes('tra', origin, destination)) * 2,
    fareFound: false,
    estimatedMinutes: estimateMainlandMinutes(fallbackMainlandMode, origin, destination),
    source: 'distance_estimate',
    ...(fallbackMainlandMode === 'tra' ? noHsrNote : {}),
  };
}

// 票價表是照出發地分區查的，只有這些縣市就是表上那一站
const FARE_STATIONS: Record<'hsr' | 'tra', Partial<Record<RegionCode, OriginRegion>>> = {
  hsr: {
    taipei: 'taipei_keelung', taoyuan: 'taoyuan_hsinchu_miaoli', taichung: 'taichung_changhua_nantou',
    chiayi: 'chiayi_yunlin', tainan: 'tainan', kaohsiung: 'kaohsiung',
  },
  tra: {
    taipei: 'taipei_keelung', hsinchu: 'taoyuan_hsinchu_miaoli', taichung: 'taichung_changhua_nantou',
    chiayi: 'chiayi_yunlin', tainan: 'tainan', kaohsiung: 'kaohsiung', pingtung: 'pingtung',
    hualien_taitung: 'yilan_hualien_taitung',
  },
};

export type RegionTransfer = {
  mode: TransportPreference;
  farePerPersonTwd: number;
  fareFound: boolean;
  estimatedMinutes: number;
};

/** 兩個縣市之間怎麼移動：照勾選的順序找有票價的，沒有就開車或搭客運估 */
export function resolveRegionTransfer(
  from: RegionCode,
  to: RegionCode,
  preferredTransport: readonly TransportPreference[],
): RegionTransfer {
  for (const mode of preferredTransport) {
    if (mode === 'rental_car') break;
    if (mode !== 'hsr' && mode !== 'tra') continue;
    const table = (mode === 'hsr'
      ? curatedRoutes.hsrOneWayFullFareTwd
      : curatedRoutes.traOneWayFullFareTwd) as RouteFareTable;
    const stations = FARE_STATIONS[mode];
    const [start, end] = [stations[from], stations[to]];
    const fare = (start && table[start]?.[to]) || (end && table[end]?.[from]);
    if (typeof fare === 'number' && fare > 0) {
      return {
        mode,
        farePerPersonTwd: fare,
        fareFound: true,
        estimatedMinutes: estimateMainlandMinutes(mode, from, to),
      };
    }
  }
  // 南投市區沒有台鐵，其他縣市勾了台鐵就搭台鐵，只是票價要估
  const hasRail = from !== 'nantou' && to !== 'nantou';
  const mode = preferredTransport.includes('rental_car')
    ? 'rental_car'
    : hasRail && preferredTransport.includes('tra')
      ? 'tra'
      : 'taiwan_tourist_shuttle';
  const estimatedMinutes = estimateMainlandMinutes(mode, from, to);
  return {
    mode,
    farePerPersonTwd: mode === 'rental_car' ? 0 : estimatedFare(estimatedMinutes),
    fareFound: false,
    estimatedMinutes,
  };
}

/**
 * 跨縣市每一段的單程票價，依序是去程、縣市間、回程
 * shortcut: 縣市間只算本島，離島之間或本島接離島要另外查船班飛機，畫面上先不給選
 */
function resolveJourney(input: TripInput) {
  const segments = tripSegments(input);
  const roundtrip = (region: RegionCode) =>
    resolveRoundtripTransport(input.origin, region, input.preferredTransport);
  const outbound = roundtrip(segments[0].region);
  const inbound = roundtrip(segments[segments.length - 1].region);
  const transfers = segments
    .slice(1)
    .map((s, i) => resolveRegionTransfer(segments[i].region, s.region, input.preferredTransport));
  const oneWay = (r: RoundtripTransportResolution) =>
    r.oneWayFullFarePerPersonTwd ?? r.roundtripFullFarePerPersonTwd / 2;
  const legs = [
    { mode: outbound.mode, fare: oneWay(outbound) },
    ...transfers.map((t) => ({ mode: t.mode, fare: t.farePerPersonTwd })),
    { mode: inbound.mode, fare: oneWay(inbound) },
  ];
  return { segments, outbound, inbound, transfers, legs };
}

export function calculateGroupTransportCost(input: TripInput, advanceDays = 7) {
  const journey = tripSegments(input).length > 1 ? resolveJourney(input) : undefined;
  const totalTravelers = Math.max(1, countTravelers(input.group));
  const isOffshore = isOffshoreRegion(input.destination);
  const resolution = resolveRoundtripTransport(
    input.origin,
    input.destination,
    input.preferredTransport,
  );
  const hsrFactor = getHsrEarlyBirdDiscount(advanceDays);
  // 早鳥只打高鐵那幾段，跨縣市時換算成整趟的平均折扣
  const legWeights = journey?.legs.map((l) => l.fare * (l.mode === 'hsr' ? hsrFactor : 1));
  const sum = (values: number[]) => values.reduce((total, v) => total + v, 0);
  const baseTransportPerPerson = journey
    ? sum(journey.legs.map((l) => l.fare))
    : resolution.roundtripFullFarePerPersonTwd;
  const canApplyHsrEarlyBird = journey
    ? journey.legs.some((l) => l.mode === 'hsr')
    : resolution.mode === 'hsr';
  const earlyBirdFactor = legWeights && baseTransportPerPerson > 0
    ? sum(legWeights) / baseTransportPerPerson
    : canApplyHsrEarlyBird
      ? hsrFactor
      : 1.0;

  const companionCalc = calculateDisabledCompanionFares(
    input.group.disabled,
    input.group.disabledCompanion,
    baseTransportPerPerson,
  );

  const offshoreCount = Math.min(
    totalTravelers,
    Math.max(0, Math.floor(input.group.offshoreResidentCount)),
  );
  const offshoreDiscountPerPerson = isOffshore ? 400 : 0;

  let originalTransportTwd = 0;
  let discountedTransportTwd = 0;

  for (const key of IDENTITY_ORDER) {
    const count = input.group[key];
    if (count <= 0) continue;
    originalTransportTwd += count * baseTransportPerPerson;

    const effectiveEarlyBird =
      key === 'senior65Plus' ? 1.0 : earlyBirdFactor;

    if (key === 'disabledCompanion') {
      discountedTransportTwd += Math.round(
        companionCalc.totalFareTwd * effectiveEarlyBird,
      );
    } else {
      const rate = IDENTITY_DISCOUNT_RATE[key];
      discountedTransportTwd += Math.round(
        count * baseTransportPerPerson * rate * effectiveEarlyBird,
      );
    }
  }

  const offshoreTotalDiscount = offshoreCount * offshoreDiscountPerPerson;
  discountedTransportTwd = Math.max(
    0,
    discountedTransportTwd - offshoreTotalDiscount,
  );
  // 全團交通費照各段票價比例分，尾數給最後一段要付錢的（回到自己縣市那段是 0 元，不會列出來）
  const legFares = legWeights?.map((w) =>
    Math.round((discountedTransportTwd * w) / Math.max(1, sum(legWeights))),
  );
  if (legFares && legWeights) {
    const lastPaid = Math.max(0, legWeights.findLastIndex((w) => w > 0));
    legFares[lastPaid] += discountedTransportTwd - sum(legFares);
  }

  return {
    journey: journey && legFares ? { ...journey, legFares } : undefined,
    resolution,
    baseTransportPerPerson,
    originalTransportTwd,
    discountedTransportTwd,
    earlyBirdFactor,
    canApplyHsrEarlyBird,
    companionCalc,
    offshoreCount,
    offshoreDiscountPerPerson,
  };
}

/** 同一段票價，各身分全部人合計要付多少 */
export function groupFareByIdentity(group: TripInput['group'], farePerPerson: number): Map<IdentityKey, number> {
  return new Map(
    IDENTITY_ORDER.filter((key) => group[key] > 0).map((key) => [
      key,
      key === 'disabledCompanion'
        ? calculateDisabledCompanionFares(group.disabled, group.disabledCompanion, farePerPerson).totalFareTwd
        : Math.round(group[key] * farePerPerson * IDENTITY_DISCOUNT_RATE[key]),
    ]),
  );
}

/** 門票和餐費：每人每天抓 900 元，團體再 95 折 */
export function calculateActivityCost(input: TripInput) {
  // 3 歲以下嬰兒不計入付費活動人數，避免未分攤金額流入尾差
  const payers = Math.max(0, Math.max(1, countTravelers(input.group)) - input.group.infantUnder3);
  const originalTwd = payers * input.days * 900;
  const discountedTwd = Math.round(originalTwd * 0.95);
  return { payers, originalTwd, discountedTwd, perPersonTwd: payers === 0 ? 0 : Math.round(discountedTwd / payers) };
}

export function calculateBudgetAndSplits(
  input: TripInput,
  holidays?: HolidayMap,
  advanceDays = 7,
): BudgetBreakdown {
  const totalTravelers = Math.max(1, countTravelers(input.group));
  const roomCount = input.roomCount ?? Math.max(1, Math.ceil(totalTravelers / 2));

  const {
    baseTransportPerPerson,
    originalTransportTwd,
    discountedTransportTwd,
    earlyBirdFactor,
    companionCalc,
    offshoreCount,
    offshoreDiscountPerPerson,
  } = calculateGroupTransportCost(input, advanceDays);

  const lodgingInfo = calculateLodgingCost(
    input.startDate,
    input.days,
    input.lodgingTier,
    roomCount,
    holidays,
  );

  const activity = calculateActivityCost(input);
  const originalActivityTotal = activity.originalTwd;
  const discountedActivityTotal = activity.discountedTwd;

  const originalTotalTwd = Math.round(
    originalTransportTwd + lodgingInfo.originalLodgingTwd + originalActivityTotal,
  );
  const discountedTotalTwd = Math.round(
    discountedTransportTwd + lodgingInfo.totalLodgingTwd + discountedActivityTotal,
  );
  const savedTotalTwd = Math.max(0, originalTotalTwd - discountedTotalTwd);

  const activeIdentities = IDENTITY_ORDER.filter((key) => input.group[key] > 0);
  let remainingOffshoreResidents = offshoreCount;

  const perIdentitySplit: IdentityCostShare[] = activeIdentities.map((key) => {
    const count = input.group[key];
    const discounts: string[] = [];
    const effectiveEarlyBird =
      key === 'senior65Plus' ? 1.0 : earlyBirdFactor;

    let legTransportTotal = 0;
    if (key === 'disabledCompanion') {
      legTransportTotal = Math.round(
        companionCalc.totalFareTwd * effectiveEarlyBird,
      );
      if (companionCalc.eligibleHalfFareCount > 0) {
        discounts.push(
          `必要陪伴者半價（${companionCalc.eligibleHalfFareCount} 人）`,
        );
      }
    } else {
      const rate = IDENTITY_DISCOUNT_RATE[key];
      legTransportTotal = Math.round(
        count * baseTransportPerPerson * rate * effectiveEarlyBird,
      );
      if (rate < 1) {
        discounts.push(`身分優惠 ${formatDiscountLabel(rate)}`);
      }
    }

    if (effectiveEarlyBird < 1) {
      discounts.push(
        tripSegments(input).length > 1
          ? '高鐵早鳥（只算高鐵那幾段）'
          : `高鐵早鳥 ${formatDiscountLabel(effectiveEarlyBird)}`,
      );
    }

    const assignedOffshoreCount = Math.min(count, remainingOffshoreResidents);
    remainingOffshoreResidents -= assignedOffshoreCount;

    if (assignedOffshoreCount > 0 && offshoreDiscountPerPerson > 0) {
      const groupOffshoreSave = Math.min(
        legTransportTotal,
        assignedOffshoreCount * offshoreDiscountPerPerson,
      );
      legTransportTotal = Math.max(0, legTransportTotal - groupOffshoreSave);
      discounts.push(`離島住民優惠（${assignedOffshoreCount} 人）`);
    }

    const transportPerPersonTwd = Math.round(legTransportTotal / count);
    const lodgingPerPersonTwd = Math.round(
      lodgingInfo.totalLodgingTwd / totalTravelers,
    );
    const activityPerPersonTwd =
      key === 'infantUnder3' ? 0 : activity.perPersonTwd;
    const totalPerPersonTwd = Math.round(
      transportPerPersonTwd + lodgingPerPersonTwd + activityPerPersonTwd,
    );

    return {
      identity: key,
      count,
      transportPerPersonTwd,
      lodgingPerPersonTwd,
      activityPerPersonTwd,
      totalPerPersonTwd,
      appliedDiscounts: discounts,
    };
  });

  const splitsSum = perIdentitySplit.reduce(
    (sum, item) => sum + item.count * item.totalPerPersonTwd,
    0,
  );
  const roundingRemainderTwd = Math.round(discountedTotalTwd - splitsSum);
  const budgetCap = input.budgetPerPersonTwd * totalTravelers;

  return {
    originalTotalTwd,
    discountedTotalTwd,
    savedTotalTwd,
    transportTwd: discountedTransportTwd,
    lodgingTwd: lodgingInfo.totalLodgingTwd,
    activityAndFoodTwd: discountedActivityTotal,
    isOverBudget: budgetCap > 0 ? discountedTotalTwd > budgetCap : false,
    weekdayShiftSavingHint: lodgingInfo.weekdayShiftSavingHint,
    perIdentitySplit,
    roundingRemainderTwd,
  };
}
