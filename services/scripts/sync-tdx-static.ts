import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CuratedSpotSchema,
  TransportLegSchema,
  type CuratedSpot,
  type RegionCode,
  type TransportLeg,
} from '../../schema/trip';
import { TdxRateLimitedClient } from './tdx-client';

export interface TdxHsrTimetableItem {
  GeneralTimetable?: {
    GeneralTrainInfo?: {
      TrainNo?: string;
      Direction?: number;
    };
    StopTimes?: Array<{
      StopSequence?: number;
      StationID?: string;
      StationName?: { Zh_tw?: string };
      ArrivalTime?: string;
      DepartureTime?: string;
    }>;
  };
}

export interface TdxTraTimetableItem {
  TrainInfo?: {
    TrainNo?: string;
    TrainTypeName?: { Zh_tw?: string };
  };
  StopTimes?: Array<{
    StopSequence?: number;
    StationID?: string;
    StationName?: { Zh_tw?: string };
    ArrivalTime?: string;
    DepartureTime?: string;
  }>;
}

export interface TdxAirScheduleItem {
  AirlineID?: string;
  FlightNumber?: string;
  DepartureAirportID?: string;
  ArrivalAirportID?: string;
  ScheduleDepartureTime?: string;
  ScheduleArrivalTime?: string;
}

export interface TdxTourismItem {
  ScenicSpotID?: string;
  ScenicSpotName?: string;
  HotelID?: string;
  HotelName?: string;
  City?: string;
  Address?: string;
  Position?: {
    PositionLat?: number;
    PositionLon?: number;
  };
  Class1?: string;
  Class?: string;
  TicketInfo?: string;
  Spec?: string;
}

export interface StaticRailSchedulesFile {
  generatedAt: string;
  source: 'tdx_static';
  hsrLegs: TransportLeg[];
  traLegs: TransportLeg[];
}

export interface StaticAirSchedulesFile {
  generatedAt: string;
  source: 'tdx_static';
  flights: TransportLeg[];
}

export interface StaticTourismSpotsFile {
  generatedAt: string;
  source: 'tdx_v2';
  spots: CuratedSpot[];
}

const AIRPORT_LABELS: Record<string, string> = {
  TSA: '台北松山機場 (TSA)',
  RMQ: '台中清泉崗機場 (RMQ)',
  CYI: '嘉義水上機場 (CYI)',
  TNN: '台南機場 (TNN)',
  KHH: '高雄小港機場 (KHH)',
  MZG: '澎湖機場 (MZG)',
  KNH: '金門機場 (KNH)',
  LZN: '馬祖南竿機場 (LZN)',
  MFK: '馬祖北竿機場 (MFK)',
  HUN: '花蓮機場 (HUN)',
  TTT: '台東豐年機場 (TTT)',
  GNI: '綠島機場 (GNI)',
  KYD: '蘭嶼機場 (KYD)',
};

function parseMinutesDiff(dep?: string, arr?: string, fallbackMinutes = 60): number {
  if (!dep || !arr) return fallbackMinutes;
  const [dh, dm] = dep.split(':').map(Number);
  const [ah, am] = arr.split(':').map(Number);
  if (
    !Number.isFinite(dh) ||
    !Number.isFinite(dm) ||
    !Number.isFinite(ah) ||
    !Number.isFinite(am)
  ) {
    return fallbackMinutes;
  }
  let diff = ah * 60 + am - (dh * 60 + dm);
  if (diff <= 0) diff += 24 * 60;
  return Math.max(1, diff);
}

/**
 * Maps Taiwanese city/county/address names to project RegionCode values.
 */
export function mapTaiwanCityToRegionCode(
  city?: string,
  address?: string
): RegionCode {
  const text = `${city ?? ''} ${address ?? ''}`;
  if (text.includes('琉球')) return 'xiaoliuqiu';
  if (text.includes('綠島')) return 'green_island';
  if (text.includes('蘭嶼')) return 'orchid_island';
  if (text.includes('澎湖')) return 'penghu';
  if (text.includes('金門')) return 'kinmen';
  if (text.includes('連江') || text.includes('馬祖')) return 'matsu';
  if (
    text.includes('臺北') ||
    text.includes('台北') ||
    text.includes('新北') ||
    text.includes('基隆')
  ) {
    return 'taipei';
  }
  if (text.includes('臺南') || text.includes('台南')) return 'tainan';
  if (
    text.includes('花蓮') ||
    text.includes('臺東') ||
    text.includes('台東')
  ) {
    return 'hualien_taitung';
  }
  return 'other_tw';
}

export function normalizeHsrTimetableToLegs(
  items: TdxHsrTimetableItem[],
  limit = 60
): TransportLeg[] {
  const legs: TransportLeg[] = [];
  for (const item of items) {
    if (legs.length >= limit) break;
    const stops = item.GeneralTimetable?.StopTimes ?? [];
    if (stops.length < 2) continue;
    const first = stops[0];
    const last = stops[stops.length - 1];
    const fromName = first.StationName?.Zh_tw?.trim();
    const toName = last.StationName?.Zh_tw?.trim();
    const dep = first.DepartureTime?.slice(0, 5);
    const arr = last.ArrivalTime?.slice(0, 5);
    if (!fromName || !toName) continue;

    const trainNo = item.GeneralTimetable?.GeneralTrainInfo?.TrainNo ?? '';
    const leg = TransportLegSchema.parse({
      mode: 'hsr',
      from: fromName.startsWith('高鐵') ? fromName : `高鐵${fromName}站`,
      to: toName.startsWith('高鐵') ? toName : `高鐵${toName}站`,
      departureTime: dep,
      arrivalTime: arr,
      estimatedMinutes: parseMinutesDiff(dep, arr, 90),
      source: 'tdx_static',
      groupTotalFareTwd: 0,
      discountNotes: trainNo ? [`高鐵車次 ${trainNo}（靜態班表骨架）`] : [],
    });
    legs.push(leg);
  }
  return legs;
}

export function normalizeTraTimetableToLegs(
  items: TdxTraTimetableItem[],
  limit = 60
): TransportLeg[] {
  const legs: TransportLeg[] = [];
  for (const item of items) {
    if (legs.length >= limit) break;
    const stops = item.StopTimes ?? [];
    if (stops.length < 2) continue;
    const first = stops[0];
    const last = stops[stops.length - 1];
    const fromName = first.StationName?.Zh_tw?.trim();
    const toName = last.StationName?.Zh_tw?.trim();
    const dep = first.DepartureTime?.slice(0, 5);
    const arr = last.ArrivalTime?.slice(0, 5);
    if (!fromName || !toName) continue;

    const trainType = item.TrainInfo?.TrainTypeName?.Zh_tw?.trim() ?? '台鐵';
    const trainNo = item.TrainInfo?.TrainNo ?? '';
    const leg = TransportLegSchema.parse({
      mode: 'tra',
      from: fromName.startsWith('台鐵') ? fromName : `台鐵${fromName}站`,
      to: toName.startsWith('台鐵') ? toName : `台鐵${toName}站`,
      departureTime: dep,
      arrivalTime: arr,
      estimatedMinutes: parseMinutesDiff(dep, arr, 120),
      source: 'tdx_static',
      groupTotalFareTwd: 0,
      discountNotes: trainNo ? [`${trainType} ${trainNo}（靜態班表骨架）`] : [],
    });
    legs.push(leg);
  }
  return legs;
}

export function normalizeDomesticAirToLegs(
  items: TdxAirScheduleItem[],
  limit = 120
): TransportLeg[] {
  const legs: TransportLeg[] = [];
  for (const item of items) {
    if (legs.length >= limit) break;
    const depCode = item.DepartureAirportID?.trim();
    const arrCode = item.ArrivalAirportID?.trim();
    if (!depCode || !arrCode) continue;
    if (!AIRPORT_LABELS[depCode] && !AIRPORT_LABELS[arrCode]) continue;

    const dep = item.ScheduleDepartureTime?.slice(0, 5);
    const arr = item.ScheduleArrivalTime?.slice(0, 5);
    const flightLabel = [item.AirlineID, item.FlightNumber].filter(Boolean).join('');

    const leg = TransportLegSchema.parse({
      mode: 'domestic_air',
      from: AIRPORT_LABELS[depCode] ?? depCode,
      to: AIRPORT_LABELS[arrCode] ?? arrCode,
      departureTime: dep,
      arrivalTime: arr,
      estimatedMinutes: parseMinutesDiff(dep, arr, 55),
      source: 'tdx_static',
      groupTotalFareTwd: 0,
      discountNotes: flightLabel ? [`定期航班 ${flightLabel}（季班表骨架）`] : [],
    });
    legs.push(leg);
  }
  return legs;
}

export function normalizeTdxTourismSpot(
  item: TdxTourismItem,
  kind: 'scenic' | 'hotel',
  options?: { blankReviewFields?: boolean }
): CuratedSpot | null {
  const rawId = kind === 'hotel' ? item.HotelID : item.ScenicSpotID;
  const rawName = kind === 'hotel' ? item.HotelName : item.ScenicSpotName;
  const lat = item.Position?.PositionLat;
  const lng = item.Position?.PositionLon;

  if (!rawId?.trim() || !rawName?.trim()) return null;
  if (
    typeof lat !== 'number' ||
    typeof lng !== 'number' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }

  const region = mapTaiwanCityToRegionCode(item.City, item.Address);
  const category: CuratedSpot['category'] =
    kind === 'hotel' ? 'lodging' : 'sightseeing';
  const stayMinutes = kind === 'hotel' ? 60 : 90;
  const blankReviewFields = options?.blankReviewFields ?? false;

  const candidate: CuratedSpot = {
    id: `tdx-${kind}-${rawId.trim()}`,
    region,
    name: rawName.trim(),
    category,
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
    stayMinutes,
    closedDays: [],
    isIndoor: blankReviewFields ? false : kind === 'hotel',
    wheelchairAndStrollerFriendly: false,
    estimatedCostTwd: 0,
    source: 'tdx_v2',
    ...(blankReviewFields ? { tips: '待團隊校對補充' } : {}),
  };

  return CuratedSpotSchema.parse(candidate);
}

export const TDX_STATIC_ENDPOINTS = {
  hsrTimetable: '/basic/v2/Rail/THSR/GeneralTimetable?$top=80&$format=JSON',
  traTimetable: '/basic/v2/Rail/TRA/GeneralTrainTimetable?$top=80&$format=JSON',
  domesticAir: '/basic/v2/Air/GeneralSchedule/Domestic?$top=150&$format=JSON',
  tourismScenic:
    '/basic/v2/Tourism/ScenicSpot?$select=ScenicSpotID,ScenicSpotName,City,Address,Position,Class1,TicketInfo&$top=200&$format=JSON',
  tourismHotel:
    '/basic/v2/Tourism/Hotel?$select=HotelID,HotelName,City,Address,Position,Class,Spec&$top=150&$format=JSON',
} as const;

export async function syncTdxStatic(options: {
  client: TdxRateLimitedClient;
  outputDir?: string;
  generatedAt?: string;
}): Promise<{
  rail: StaticRailSchedulesFile;
  air: StaticAirSchedulesFile;
  tourism: StaticTourismSpotsFile;
}> {
  const outputDir = options.outputDir ?? resolve(process.cwd(), 'data/static');
  const generatedAt = options.generatedAt ?? new Date().toISOString();

  const rawHsr = await options.client.fetchJson<TdxHsrTimetableItem[]>(
    TDX_STATIC_ENDPOINTS.hsrTimetable
  );
  const rawTra = await options.client.fetchJson<{
    TrainTimetables?: TdxTraTimetableItem[];
  } | TdxTraTimetableItem[]>(TDX_STATIC_ENDPOINTS.traTimetable);
  const rawAir = await options.client.fetchJson<TdxAirScheduleItem[]>(
    TDX_STATIC_ENDPOINTS.domesticAir
  );
  const rawScenic = await options.client.fetchJson<TdxTourismItem[]>(
    TDX_STATIC_ENDPOINTS.tourismScenic
  );
  const rawHotels = await options.client.fetchJson<TdxTourismItem[]>(
    TDX_STATIC_ENDPOINTS.tourismHotel
  );

  const traItems = Array.isArray(rawTra)
    ? rawTra
    : rawTra.TrainTimetables ?? [];

  const rail: StaticRailSchedulesFile = {
    generatedAt,
    source: 'tdx_static',
    hsrLegs: normalizeHsrTimetableToLegs(rawHsr),
    traLegs: normalizeTraTimetableToLegs(traItems),
  };

  const air: StaticAirSchedulesFile = {
    generatedAt,
    source: 'tdx_static',
    flights: normalizeDomesticAirToLegs(rawAir),
  };

  const spots: CuratedSpot[] = [];
  for (const item of rawScenic) {
    const normalized = normalizeTdxTourismSpot(item, 'scenic');
    if (normalized) spots.push(normalized);
  }
  for (const item of rawHotels) {
    const normalized = normalizeTdxTourismSpot(item, 'hotel');
    if (normalized) spots.push(normalized);
  }

  const tourism: StaticTourismSpotsFile = {
    generatedAt,
    source: 'tdx_v2',
    spots,
  };

  await mkdir(outputDir, { recursive: true });
  await writeFile(
    resolve(outputDir, 'rail-schedules.json'),
    `${JSON.stringify(rail, null, 2)}\n`,
    'utf-8'
  );
  await writeFile(
    resolve(outputDir, 'domestic-air-schedules.json'),
    `${JSON.stringify(air, null, 2)}\n`,
    'utf-8'
  );
  await writeFile(
    resolve(outputDir, 'tourism-v2-spots.json'),
    `${JSON.stringify(tourism, null, 2)}\n`,
    'utf-8'
  );

  return { rail, air, tourism };
}

const isCliEntry =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCliEntry) {
  const clientId = process.env.TDX_CLIENT_ID ?? '';
  const clientSecret = process.env.TDX_CLIENT_SECRET ?? '';
  if (!clientId || !clientSecret) {
    console.error('請設定環境變數 TDX_CLIENT_ID 與 TDX_CLIENT_SECRET 後再執行同步');
    process.exit(1);
  }

  const client = new TdxRateLimitedClient({
    clientId,
    clientSecret,
    onLog: (msg) => console.log(`[TDX Sync] ${msg}`),
  });

  syncTdxStatic({ client })
    .then(({ rail, air, tourism }) => {
      console.log(
        `同步完成：高鐵 ${rail.hsrLegs.length} 筆、台鐵 ${rail.traLegs.length} 筆、國內航線 ${air.flights.length} 筆、觀光 V2.1 ${tourism.spots.length} 筆`
      );
    })
    .catch((err) => {
      console.error('TDX 靜態同步失敗：', err);
      process.exitCode = 1;
    });
}
