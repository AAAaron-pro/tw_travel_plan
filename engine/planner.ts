import {
  type BudgetBreakdown,
  type CuratedSpot,
  type DayPlan,
  type DayStop,
  type MustVisitRef,
  type RegionCode,
  type SeaRiskLevel,
  type SpotTag,
  type Stay,
  type TransportLeg,
  type TransportPreference,
  type TripInput,
  countTravelers,
  IdentityKeySchema,
  type IdentityKey,
  stayOfDay,
  tripSegments,
} from '../schema/trip';
import { isOpenAt, openPeriodsOn, openWaitMinutes, stayMinutesAt } from './openHours';
import { firstTrainAfter, lastTrainArrivingBy, originStation, trainsBetween, type Train } from './trains';
import {
  arrivalHubs,
  calculateGroupTransportCost,
  ESTIMATED_FARE_PER_KM,
  groupFareByIdentity,
  ORIGIN_COVERS,
  type ArrivalHub,
  type HolidayMap,
  type RegionTransfer,
  type RoundtripTransportResolution,
} from './pricing';

export const ROUNDTRIP_LEG_NOTE = '去回程（時間為估計）';
export const REGION_TRANSFER_NOTE = '跨縣市移動（時間為估計）';
// 開頭的「去回程」「跨縣市移動」是調整行程時認去回程用的，不能改掉
export const ROUNDTRIP_TRAIN_NOTE = '去回程照平日時刻表，連假會加開或改點，訂票前再確認';
// 開頭的「早上移動」是重算時認這一段用的，不能改掉
export const MORNING_MOVE_NOTE = '早上移動，從前一晚住處附近出發';
const NO_DIRECT_TRAIN_NOTE = '這個時段沒有直達車，要轉車，請先查台鐵時刻';
/** 選好住處後，出門和回去這兩段 */
export const STAY_OUT_NOTE = '從住處出發（時間為估計）';
/** 早上退房、晚上住別間 */
export const MOVE_HOTEL_NOTE = '今天換住處';
export const STAY_BACK_NOTE = '玩完回住處（時間為估計）';
export const REGION_TRANSFER_TRAIN_NOTE = '跨縣市移動照平日時刻表，連假會加開或改點，訂票前再確認';
export const FERRY_TIMETABLE_NOTE = '依船班時刻表，出發前請再確認';

// 出發地本身就涵蓋目的地時（如台南→台南），沒有票價表也不該排一段跨區去回程

export function shiftHhMm(
  hhmm: string | undefined,
  deltaMinutes: number,
  fallback: string,
): string {
  const base = hhmm && /^\d{2}:\d{2}$/.test(hhmm) ? hhmm : fallback;
  const [h, m] = base.split(':').map(Number);
  const total = Math.max(0, Math.min(MAX_DAY_MINUTES, h * 60 + m + deltaMinutes));
  const nh = String(Math.floor(total / 60)).padStart(2, '0');
  const nm = String(total % 60).padStart(2, '0');
  return `${nh}:${nm}`;
}

export type SeaRiskInput = {
  level: SeaRiskLevel;
  waveHeightM?: number;
  warning?: string;
};

export type MustVisitInput = MustVisitRef | CuratedSpot | string;

export type PlanScheduleOptions = {
  mustVisit?: MustVisitInput[];
  preferredTags?: SpotTag[];
  preferFreeSideSpots?: boolean;
  advanceDays?: number;
  /** 跨縣市行程的其中一段；由 buildDayPlans 自己填 */
  segment?: {
    dayOffset: number;
    /** 第一段從出發地來，最後一段回出發地 */
    outbound?: { resolution: RoundtripTransportResolution; fareTwd: number };
    inbound?: { resolution: RoundtripTransportResolution; fareTwd: number };
    transferIn?: RegionTransfer & { fareTwd: number; from?: CuratedSpot };
  };
};

const MAX_DAY_MINUTES = 23 * 60 + 59;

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

export function minutesToHhMm(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(MAX_DAY_MINUTES, Math.round(totalMinutes)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function hhMmToMinutes(hhMm: string): number {
  const [h, m] = hhMm.split(':').map(Number);
  return h * 60 + m;
}

type LatLng = Pick<CuratedSpot, 'lat' | 'lng'>;

export function distanceKm(a: LatLng, b: LatLng): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// 同一天景點離當天第一站的半徑；超過就留給別天，避免一天內台東花蓮來回跑
const DAY_CLUSTER_RADIUS_KM = 20;
// 在地店家要離當天第一站夠近才順便排
const LOCAL_PICK_RADIUS_KM = 8;
// 戶外景點配對室內雨備的直線距離上限
export const RAIN_BACKUP_MAX_DISTANCE_KM = 15;
// 換日時第一站最多離昨天收尾點多遠、熱門度最多可比全區最高低幾分（見 buildDayPlans 的換區邏輯）
const DAY_HOP_MAX_KM = 60;

export function pickRainBackupSpot(
  targetSpot: CuratedSpot,
  candidatePool: CuratedSpot[],
  excludedIds: ReadonlySet<string>,
  weekday?: number,
  arriveMin?: number,
): CuratedSpot | undefined {
  // 吃飯不用因為下雨改去展館
  if (targetSpot.isIndoor || isProperMeal(targetSpot)) return undefined;
  const targetIsland = islandKey(targetSpot);
  let best: CuratedSpot | undefined;
  let bestDist = Infinity;

  for (const s of candidatePool) {
    // 下雨可以改去咖啡店坐，但不會改去吃一頓正餐
    if (!s.isIndoor || s.isActivity || isProperMeal(s)) continue;
    if (s.region !== targetSpot.region) continue;
    if (excludedIds.has(s.id)) continue;
    if (weekday !== undefined && s.closedDays.includes(weekday)) continue;
    if (weekday !== undefined && arriveMin !== undefined && !isOpenAt(s, arriveMin, weekday)) continue;
    if (islandKey(s) !== targetIsland) continue;
    const d = distanceKm(targetSpot, s);
    if (d > RAIN_BACKUP_MAX_DISTANCE_KM) continue;
    if (
      d < bestDist ||
      (d === bestDist && best && s.id.localeCompare(best.id) < 0)
    ) {
      best = s;
      bestDist = d;
    }
  }
  return best;
}
const SPREAD_ANCHOR_POP_MARGIN = 15;
// 馬祖各鄉、澎湖七美與望安彼此要搭船，同一天只排同一座島
const SEPARATE_ISLAND_AREAS: Record<string, ReadonlySet<string> | 'all'> = {
  matsu: 'all',
  penghu: new Set(['七美鄉', '望安鄉']),
};
// 要另外搭船才到得了的小島：[名稱, 緯度, 經度, 半徑公里]，中心取自景點座標
const ISLETS: Partial<Record<RegionCode, ReadonlyArray<readonly [string, number, number, number]>>> = {
  penghu: [
    ['吉貝嶼', 23.738, 119.608, 2], ['險礁嶼', 23.712, 119.608, 0.6], ['員貝嶼', 23.647, 119.633, 1],
    ['目斗嶼', 23.785, 119.601, 0.8], ['姑婆嶼', 23.716, 119.556, 1], ['鳥嶼', 23.662, 119.659, 0.8],
    ['小白沙嶼', 23.678, 119.667, 0.7], ['澎澎灘', 23.659, 119.64, 0.6], ['金嶼', 23.692, 119.595, 0.6],
    ['大倉嶼', 23.619, 119.569, 0.8], ['虎井嶼', 23.485, 119.514, 1.2], ['桶盤嶼', 23.5125, 119.5216, 0.8],
    ['錠鉤嶼', 23.619, 119.7, 0.7], ['雞善嶼', 23.627, 119.686, 0.7], ['將軍澳嶼', 23.367, 119.528, 1],
    ['東吉嶼', 23.256, 119.671, 1.2], ['西吉嶼', 23.25, 119.613, 1.2], ['東嶼坪嶼', 23.259, 119.514, 1],
    ['花嶼', 23.404, 119.323, 1], ['貓嶼', 23.325, 119.321, 1],
  ],
  matsu: [
    ['大坵', 26.247, 120.001, 0.8], ['高登', 26.275, 119.985, 2], ['三連嶼', 26.236, 120.061, 0.5],
    ['蛤蠣島', 26.195, 119.973, 0.6],
  ],
  keelung: [['基隆嶼', 25.193, 121.787, 1]],
};
// 座標落在碼頭或緊鄰大島，只能認名稱
const ISLET_NAME_RE = /^(龜山島|林坳嶼|中流嶼|西牛嶼)$/;
// 東莒、西莒同屬莒光鄉，兩島之間要搭船
const EAST_JUGUANG_LNG = 119.95;

type IslandSpot = Pick<CuratedSpot, 'region' | 'area'> & Partial<Pick<CuratedSpot, 'name' | 'lat' | 'lng'>>;

/** 在小島上就回傳島名；這些島要另外訂船，不主動排 */
export function isletOf(s: IslandSpot): string | undefined {
  if (s.name && ISLET_NAME_RE.test(s.name)) return s.name;
  const { lat, lng } = s;
  if (lat === undefined || lng === undefined) return undefined;
  return ISLETS[s.region]?.find(([, y, x, km]) => distanceKm({ lat: y, lng: x }, { lat, lng }) <= km)?.[0];
}

/** 有機場或本島船班靠岸的島，第一天和最後一天只能排這裡 */
export function isGatewayIsland(s: IslandSpot, longHaulMode?: TransportPreference): boolean {
  const key = islandKey(s);
  if (s.region !== 'matsu') return key === 'main';
  // 基隆開的船停南竿；飛機南竿、北竿都有
  return key === 'main' || key === '南竿鄉' || (key === '北竿鄉' && longHaulMode !== 'ferry');
}

export function islandKey(s: IslandSpot): string {
  const islet = isletOf(s);
  if (islet) return islet;
  if (s.area === '莒光鄉' && s.lng !== undefined) return s.lng > EAST_JUGUANG_LNG ? '東莒' : '西莒';
  const rule = SEPARATE_ISLAND_AREAS[s.region];
  if (!rule || !s.area) return 'main';
  return rule === 'all' || rule.has(s.area) ? s.area : 'main';
}
// 第 1 天最早出門與當天最晚收尾、最後一天最晚到家的時間；跨區車程長時據此縮短當天行程
export const EARLIEST_DEPARTURE = '06:30';
const LATEST_DAY_END = '21:30';
const LATEST_HOME_ARRIVAL = '23:00';
const MAX_DIRECT_TRAIN_DELAY_MIN = 120;
// 回程末班直達車比這個早，最後一天就幾乎沒得玩
const EARLIEST_LAST_TRAIN = '15:00';
const ARCHIPELAGO_REGIONS: ReadonlySet<string> = new Set(['penghu', 'kinmen', 'matsu']);
// 直線距離換算道路距離的繞路係數
export const ROAD_DETOUR_FACTOR = 1.3;

// 景點之間只用市區／區域內交通；高鐵、飛機、船只用在跨區去回程
const LOCAL_MODES: Record<string, { kmh: number; overheadMin: number }> = {
  rental_car: { kmh: 40, overheadMin: 5 },
  scooter: { kmh: 35, overheadMin: 3 },
  taiwan_tourist_shuttle: { kmh: 25, overheadMin: 10 },
  youbike: { kmh: 12, overheadMin: 3 },
};
const YOUBIKE_LEG_MAX_KM = 5;
export const YOUBIKE_REGIONS: ReadonlySet<RegionCode> = new Set<RegionCode>([
  'taipei', 'new_taipei', 'taoyuan', 'hsinchu', 'miaoli', 'taichung', 'chiayi', 'tainan', 'kaohsiung', 'pingtung',
]);
/** YouBike 要自己騎得動，有小孩、長輩或行動不便的同伴就不排 */
export const canRideYoubike = (group: TripInput['group']) =>
  group.child3To12 + group.infantUnder3 + group.senior65Plus + group.disabled === 0;
// 這麼近不用等公車
const WALK_ROAD_KM = 0.8;

/** 租了車就整趟用它，不和公車、YouBike 混，不然車會丟在半路；兩種都勾時用汽車 */
const rentedVehicle = (modes: TransportPreference[]) =>
  (['rental_car', 'scooter'] as const).find((m) => modes.includes(m));

/** 當地能用的交通；有小孩、長輩或行動不便的同伴就不排 YouBike */
export const localTransport = ({ preferredTransport, group }: Pick<TripInput, 'preferredTransport' | 'group'>) =>
  canRideYoubike(group) ? preferredTransport : preferredTransport.filter((m) => m !== 'youbike');

export function estimateLocalLeg(
  from: LatLng & { region?: RegionCode },
  to: LatLng & { region?: RegionCode },
  preferredTransport: TransportPreference[],
): { mode: TransportPreference; minutes: number } {
  const roadKm = distanceKm(from, to) * ROAD_DETOUR_FACTOR;
  const minutesBy = (m: TransportPreference) => LOCAL_MODES[m].overheadMin + (roadKm / LOCAL_MODES[m].kmh) * 60;
  const region = to.region ?? from.region;
  const canBike = roadKm <= YOUBIKE_LEG_MAX_KM && (!region || YOUBIKE_REGIONS.has(region));
  // 沒租車就挑勾選的裡面最快的；近到用走的、或沒勾可用的，以公車（台灣好行）估算
  const mode =
    rentedVehicle(preferredTransport) ??
    (roadKm <= WALK_ROAD_KM
      ? undefined
      : preferredTransport
          .filter((m) => m === 'taiwan_tourist_shuttle' || (m === 'youbike' && canBike))
          .sort((a, b) => minutesBy(a) - minutesBy(b))[0]) ??
    'taiwan_tourist_shuttle';
  return { mode, minutes: Math.max(5, Math.round(minutesBy(mode) / 5) * 5) };
}

const nearestHubKm = (hubs: LatLng[], spot: LatLng) =>
  hubs.length > 0 ? Math.min(...hubs.map((h) => distanceKm(h, spot))) : 0;

// 沒有起點時，省不到這個距離就保留最想去的點當第一站
const KEEP_FIRST_STOP_KM = 0.5;

// 每天最多 5 站，直接窮舉所有順序取總距離最短；starts／ends 是起訖點候選，空陣列代表不限
export function orderByShortestRoute(
  spots: CuratedSpot[],
  starts: LatLng[] = [],
  ends: LatLng[] = [],
): CuratedSpot[] {
  let best = spots;
  let bestKm = Infinity;
  const visit = (route: CuratedSpot[], rest: CuratedSpot[], km: number) => {
    // 同距離保留原本較前面的順序
    if (km >= bestKm - 1e-9) return;
    if (rest.length === 0) {
      const total = km + nearestHubKm(ends, route[route.length - 1]);
      if (total < bestKm - 1e-9) {
        best = route;
        bestKm = total;
      }
      return;
    }
    rest.forEach((next, i) => {
      const last = route[route.length - 1];
      const step = last
        ? distanceKm(last, next)
        : starts.length > 0
          ? nearestHubKm(starts, next)
          : i === 0
            ? 0
            : KEEP_FIRST_STOP_KM;
      visit([...route, next], rest.filter((_, j) => j !== i), km + step);
    });
  };
  if (spots.length > 1) visit([], spots, 0);
  return best;
}

const LONG_SHUTTLE_KM = 30;
const LONG_SHUTTLE_KMH = 55;

/** 車站／機場／港口到景點的接駁分鐘數；沒有下車點資料時為 0 */
export function estimateShuttleMinutes(
  hubs: ArrivalHub[],
  spot: LatLng | undefined,
  preferredTransport: TransportPreference[],
): number {
  if (!spot || hubs.length === 0) return 0;
  const nearest = hubs.reduce((a, b) => (distanceKm(b, spot) < distanceKm(a, spot) ? b : a));
  const { mode, minutes } = estimateLocalLeg(nearest, spot, preferredTransport);
  // 左營到墾丁這種長程接駁有走快速道路的客運，用市區公車的速度算會多出一倍
  const roadKm = distanceKm(nearest, spot) * ROAD_DETOUR_FACTOR;
  if (mode !== 'taiwan_tourist_shuttle' || roadKm <= LONG_SHUTTLE_KM) return minutes;
  const spec = LOCAL_MODES[mode];
  const raw =
    spec.overheadMin +
    (LONG_SHUTTLE_KM / spec.kmh) * 60 +
    ((roadKm - LONG_SHUTTLE_KM) / LONG_SHUTTLE_KMH) * 60;
  return Math.round(raw / 5) * 5;
}

/** 離景點最近的下車站 */
export const nearestStation = (hubs: ArrivalHub[], spot?: LatLng): string | undefined =>
  (spot && hubs.length > 0
    ? hubs.reduce((a, b) => (distanceKm(b, spot) < distanceKm(a, spot) ? b : a))
    : hubs[0]
  )?.station;

/** 把一段去回程換成實際車次的時刻 */
export const trainFields = (t: Train) => ({
  departureTime: t.departureTime,
  arrivalTime: t.arrivalTime,
  estimatedMinutes: t.minutes,
  source: 'tdx_static' as const,
  train: {
    trainNo: t.trainNo,
    trainType: t.trainType,
    fromStation: t.fromStation,
    toStation: t.toStation,
  },
});

const MORNING_DEPARTURE = '08:30';
// 火車有固定班次，早半小時出門常能早一班
const MORNING_TRAIN_DEPARTURE = '08:00';
// 短於這個時間的，09:00 前自己到得了，不另外列
const MIN_MORNING_MOVE_MIN = 40;
const STATION_BUFFER_MIN = 10;

/** 前一晚和隔天第一站離得遠時，早上怎麼過去、最早幾點能開始玩；離得近回傳 null */
function morningMove(
  from: CuratedSpot | undefined,
  to: CuratedSpot | undefined,
  preferredTransport: TransportPreference[],
  weekday: number,
) {
  if (!from || !to || islandKey(from) !== islandKey(to)) return null;
  const minutes = estimateShuttleMinutes([from], to, preferredTransport);
  if (minutes < MIN_MORNING_MOVE_MIN) return null;
  const { mode } = estimateLocalLeg(from, to, preferredTransport);
  const roadReady = shiftHhMm(MORNING_DEPARTURE, minutes, '09:00');
  const road = (startTime: string) => ({
    mode,
    departureTime: shiftHhMm(startTime, -minutes, MORNING_DEPARTURE),
    arrivalTime: startTime,
    estimatedMinutes: minutes,
    source: 'distance_estimate' as const,
    discountNotes: [`${MORNING_MOVE_NOTE}（時間為估計）`],
  });
  // 自己開車騎車就不換火車；勾了台鐵而且比較快才搭
  if (mode === 'taiwan_tourist_shuttle' && preferredTransport.includes('tra')) {
    const [fromHubs, toHubs] = [arrivalHubs('tra', from.region), arrivalHubs('tra', to.region)];
    const before = estimateShuttleMinutes(fromHubs, from, preferredTransport) + STATION_BUFFER_MIN;
    const after = estimateShuttleMinutes(toHubs, to, preferredTransport) + STATION_BUFFER_MIN;
    const trains = trainsBetween('tra', nearestStation(fromHubs, from), nearestStation(toHubs, to), weekday);
    const boardAt = shiftHhMm(MORNING_TRAIN_DEPARTURE, before, '09:00');
    const first = firstTrainAfter(trains, boardAt);
    const railReady = first && shiftHhMm(first.arrivalTime, after, '09:00');
    if (railReady && railReady < roadReady) {
      return {
        readyAt: railReady,
        legAt: (startTime: string) => {
          const train = lastTrainArrivingBy(
            trains.filter((t) => t.departureTime >= boardAt),
            shiftHhMm(startTime, -after, startTime),
          );
          return train
            ? {
                mode: 'tra' as const,
                ...trainFields(train),
                discountNotes: [
                  MORNING_MOVE_NOTE,
                  `到車站約 ${before - STATION_BUFFER_MIN} 分鐘，下車後到第一站約 ${after - STATION_BUFFER_MIN} 分鐘（估計）`,
                ],
              }
            : road(startTime);
        },
      };
    }
  }
  return { readyAt: roadReady, legAt: road };
}

// 自己開車、騎車照車數算油錢，不是一人一份
const SELF_DRIVE: Partial<Record<TransportPreference, { seats: number; fuelPerKm: number }>> = {
  rental_car: { seats: 5, fuelPerKm: 3 },
  scooter: { seats: 2, fuelPerKm: 1 },
  // 前 30 分鐘 10 元，一人一台
  youbike: { seats: 1, fuelPerKm: 0 },
};
const MIN_BUS_FARE = 15;
export const WALK_NOTE = '走路就到';

/** 自己開車、騎車時全團的油錢；搭車回傳 undefined */
function groupFuel(mode: TransportPreference, roadKm: number, group: TripInput['group']): number | undefined {
  const vehicle = SELF_DRIVE[mode];
  if (!vehicle) return undefined;
  const riders = Math.max(1, countTravelers(group) - group.infantUnder3);
  return Math.ceil(riders / vehicle.seats) * Math.max(10, Math.round((roadKm * vehicle.fuelPerKm) / 10) * 10);
}
/** 長途開車：里程從預估時間反推 */
const longHaulFuel = (mode: TransportPreference, minutes: number, group: TripInput['group']) =>
  groupFuel(mode, Math.max(0, minutes - 15) / 0.95, group);
const DRIVE_COST_NOTE = '油錢用距離估計，已算進總花費，租車費和過路費另計';

/** 用距離估一段路全團要付的車資或油錢 */
function estimateGroupFare(
  mode: TransportPreference,
  from: LatLng,
  to: LatLng,
  group: TripInput['group'],
): number {
  const roadKm = distanceKm(from, to) * ROAD_DETOUR_FACTOR;
  const fuel = groupFuel(mode, roadKm, group);
  if (fuel !== undefined) return fuel;
  const fare = Math.max(MIN_BUS_FARE, Math.round((roadKm * ESTIMATED_FARE_PER_KM) / 5) * 5);
  return sumOf(groupFareByIdentity(group, fare));
}

const isLongHaul = (leg: TransportLeg) =>
  leg.discountNotes.some((n) => n.includes('去回程') || n.startsWith('跨縣市移動') || n === FERRY_TIMETABLE_NOTE);

/** 把住處當成一個點，才能和景點用同一套算法 */
export const staySpot = (stay: Stay): CuratedSpot => ({
  id: `stay-${stay.town}-${stay.name}`,
  region: stay.region,
  name: stay.name,
  category: 'lodging',
  lat: stay.lat,
  lng: stay.lng,
  area: stay.town,
  stayMinutes: 1,
  closedDays: [],
  isIndoor: true,
  wheelchairAndStrollerFriendly: false,
  estimatedCostTwd: 0,
  source: 'gov_open',
});

/** 住處和景點之間的一段；要搭船才到得了的不列 */
function stayLeg(
  from: CuratedSpot,
  to: CuratedSpot,
  note: string,
  input: Pick<TripInput, 'preferredTransport' | 'group'>,
  timesFor: (minutes: number) => Pick<TransportLeg, 'departureTime' | 'arrivalTime'>,
): TransportLeg | undefined {
  if (islandKey(from) !== islandKey(to)) return undefined;
  const modes = localTransport(input);
  const { mode } = estimateLocalLeg(from, to, modes);
  const minutes = estimateShuttleMinutes([from], to, modes);
  const isWalk = mode === 'taiwan_tourist_shuttle' && distanceKm(from, to) * ROAD_DETOUR_FACTOR <= WALK_ROAD_KM;
  return {
    mode,
    from: from.name,
    to: to.name,
    ...timesFor(minutes),
    estimatedMinutes: minutes,
    source: 'distance_estimate',
    groupTotalFareTwd: isWalk ? 0 : estimateGroupFare(mode, from, to, input.group),
    discountNotes: isWalk ? [note, WALK_NOTE] : [note],
  };
}

const isOvernightMove = (leg: TransportLeg) =>
  leg.discountNotes.some((n) => n.startsWith(MORNING_MOVE_NOTE) || n === STAY_OUT_NOTE || n === STAY_BACK_NOTE);

/** 補上每天早晚從住處來回的移動和景點之間的車資；改過景點後重跑一次就會更新 */
export function withLocalFares(
  days: DayPlan[],
  input: TripInput,
): DayPlan[] {
  const { group } = input;
  const preferredTransport = localTransport(input);
  let prevLast: CuratedSpot | undefined;
  return days.map((day) => {
    const spotOf = new Map(day.stops.map((s) => [s.spot.name, s.spot]));
    const legs = day.legs
      .filter((l) => !isOvernightMove(l))
      .map((l) => {
        const [a, b] = [spotOf.get(l.from), spotOf.get(l.to)];
        if (!a || !b || isLongHaul(l)) return l;
        const notes = l.discountNotes.filter((n) => n !== WALK_NOTE);
        const isWalk = l.mode === 'taiwan_tourist_shuttle' && distanceKm(a, b) * ROAD_DETOUR_FACTOR <= WALK_ROAD_KM;
        return {
          ...l,
          groupTotalFareTwd: isWalk ? 0 : estimateGroupFare(l.mode, a, b, group),
          discountNotes: isWalk ? [...notes, WALK_NOTE] : notes,
        };
      });
    const first = day.stops[0];
    // 換縣市那天早上已經有自己的移動
    const isTransferDay = legs[0]?.discountNotes.some((n) => n.startsWith('跨縣市移動'));
    const move = isTransferDay ? null : morningMove(prevLast, first?.spot, preferredTransport, day.weekday);
    const from = prevLast;
    const last = day.stops.at(-1);
    const stay = stayOfDay(input, day.dayIndex);
    const tonight = stay && staySpot(stay);
    prevLast = tonight ?? last?.spot ?? prevLast;
    if (isTransferDay && from) legs[0] = { ...legs[0], from: from.name };
    const back =
      tonight && last
        ? stayLeg(last.spot, tonight, STAY_BACK_NOTE, input, (minutes) => ({
            departureTime: last.endTime,
            arrivalTime: shiftHhMm(last.endTime, minutes, last.endTime),
          }))
        : undefined;
    if (back) legs.push(back);
    const morningStay = from?.category === 'lodging' && !isTransferDay ? from : undefined;
    const moveHotel = morningStay && tonight && morningStay.id !== tonight.id
      ? [`${MOVE_HOTEL_NOTE}，${preferredTransport.includes('rental_car') ? '行李記得放車上' : '行李可以先拿到下一間寄放'}`]
      : [];
    const route =
      day.stops.length > 0 && (morningStay || tonight)
        ? { googleMapsRouteUrl: buildGoogleMapsRouteUrl(day.stops, morningStay, tonight) }
        : {};
    if (!move && morningStay && first) {
      const out = stayLeg(morningStay, first.spot, STAY_OUT_NOTE, input, (minutes) => ({
        departureTime: shiftHhMm(first.startTime, -minutes, first.startTime),
        arrivalTime: first.startTime,
      }));
      if (out) legs.unshift({ ...out, discountNotes: [...out.discountNotes, ...moveHotel] });
    }
    if (!move || !from) return { ...day, ...route, legs };
    const details = move.legAt(first.startTime);
    const leg: TransportLeg = {
      ...details,
      from: from.name,
      to: first.spot.name,
      groupTotalFareTwd: estimateGroupFare(details.mode, from, first.spot, group),
      discountNotes: [...details.discountNotes, `${details.mode in SELF_DRIVE ? '油錢' : '車資'}用距離估計，已算進總花費`, ...moveHotel],
    };
    return { ...day, ...route, legs: [leg, ...legs] };
  });
}

const sumOf = (fares: Map<unknown, number>) => [...fares.values()].reduce((a, b) => a + b, 0);
const localFareTotals = (days: DayPlan[]) => {
  const legs = days.flatMap((d) => d.legs).filter((l) => !isLongHaul(l) || l.mode in SELF_DRIVE);
  const total = (test: (l: TransportLeg) => boolean) =>
    legs.filter(test).reduce((sum, l) => sum + l.groupTotalFareTwd, 0);
  return { fuel: total((l) => l.mode in SELF_DRIVE), tickets: total((l) => !(l.mode in SELF_DRIVE)) };
};

/** 當地車資合計：早上移動加景點之間 */
export const localFaresTwd = (days: DayPlan[]) => {
  const { fuel, tickets } = localFareTotals(days);
  return fuel + tickets;
};

const BREAKFAST_TWD = 80;
const UNPLANNED_MEAL_TWD = 200;

/** 進場要買的票才有身分優惠；吃的、逛街花的、體驗課程和使用者自己填的費用都算全價 */
const isAdmission = (spot: CuratedSpot) =>
  spot.category !== 'food' &&
  !spot.isActivity &&
  !spot.style &&
  spot.priceSource !== 'user_input' &&
  !isNightMarket(spot) &&
  (/古堡/.test(spot.name) || !/街|商圈|市場|市集|夜市|魚市|市區|廟口|小吃|舊城|聚落|大道/.test(spot.name));

/**
 * 排好的行程要付的門票和餐費：每一站的花費加總，早餐和沒排到的午晚餐另外抓。
 * 敬老、身障票依法至少半價；孩童票一般場館多是半價，300 元以上的樂園約七五折（2027-01-02 查六家的票價）。
 * shortcut: 公營場館身障者其實免費、學生票各家不同，都沒算進去；要更準得先有各景點各身分的票價
 */
export function tripActivityCosts(days: DayPlan[], group: TripInput['group']) {
  let spending = 0;
  const tickets: number[] = [];
  for (const { stops } of days) {
    const meals = stops.filter((s) => isProperMeal(s.spot) || isNightMarket(s.spot)).length;
    spending += BREAKFAST_TWD + Math.max(0, 2 - meals) * UNPLANNED_MEAL_TWD;
    for (const { spot } of stops) {
      if (isAdmission(spot)) tickets.push(Math.round(spot.estimatedCostTwd));
      else spending += Math.round(spot.estimatedCostTwd);
    }
  }
  const priced = (rate: (ticket: number) => number) =>
    spending + tickets.reduce((sum, t) => sum + Math.round(t * rate(t)), 0);
  const full = priced(() => 1);
  const half = priced(() => 0.5);
  const perPersonTwd: Record<IdentityKey, number> = {
    adult: full,
    collegeStudent: full,
    senior65Plus: half,
    child3To12: priced((t) => (t >= 300 ? 0.75 : 0.5)),
    infantUnder3: 0,
    disabled: half,
    // 依法每位身障者可有一位陪伴者同價；表單也限制最多一位
    disabledCompanion: half,
  };
  const totalTwd = IdentityKeySchema.options.reduce((sum, key) => sum + group[key] * perPersonTwd[key], 0);
  return { perPersonTwd, totalTwd };
}

/** 把去回程以外的車資（早上移動、景點之間）加進預算，門票餐費換成照行程算的；budget 已含舊行程的車資時傳 previousDays，只補差額 */
export function addLocalFares(
  budget: BudgetBreakdown,
  input: TripInput,
  days: DayPlan[],
  previousDays: DayPlan[] = [],
): BudgetBreakdown {
  type Totals = ReturnType<typeof localFareTotals>;
  const [now, before] = [localFareTotals(days), localFareTotals(previousDays)];
  // 車票照各身分的票價比例分攤，油錢由 3 歲以上平分；同一個總額永遠分出同樣的結果，補差額才不會越改越歪
  const unit = groupFareByIdentity(input.group, 1000);
  const unitTotal = Math.max(1, sumOf(unit));
  const drivers = Math.max(1, countTravelers(input.group) - input.group.infantUnder3);
  const paid = ({ fuel, tickets }: Totals) => fuel + tickets;
  const fullPrice = ({ fuel, tickets }: Totals) =>
    fuel + Math.round((tickets * countTravelers(input.group) * 1000) / unitTotal);
  const activity = tripActivityCosts(days, input.group);
  const extraFees = activity.totalTwd - budget.activityAndFoodTwd;
  const perIdentitySplit = budget.perIdentitySplit.map((s) => {
    const share = ({ fuel, tickets }: Totals) =>
      Math.round(
        (tickets * (unit.get(s.identity) ?? 0)) / unitTotal / s.count +
          (s.identity === 'infantUnder3' ? 0 : fuel / drivers),
      );
    const added = share(now) - share(before);
    const addedFee = activity.perPersonTwd[s.identity] - s.activityPerPersonTwd;
    return {
      ...s,
      activityPerPersonTwd: s.activityPerPersonTwd + addedFee,
      transportPerPersonTwd: s.transportPerPersonTwd + added,
      totalPerPersonTwd: s.totalPerPersonTwd + added + addedFee,
    };
  });
  const originalTotalTwd = budget.originalTotalTwd + fullPrice(now) - fullPrice(before) + extraFees;
  const discountedTotalTwd = budget.discountedTotalTwd + paid(now) - paid(before) + extraFees;
  const budgetCap = input.budgetPerPersonTwd * countTravelers(input.group);
  return {
    ...budget,
    activityAndFoodTwd: budget.activityAndFoodTwd + extraFees,
    originalTotalTwd,
    discountedTotalTwd,
    savedTotalTwd: Math.max(0, originalTotalTwd - discountedTotalTwd),
    transportTwd: budget.transportTwd + paid(now) - paid(before),
    isOverBudget: budgetCap > 0 && discountedTotalTwd > budgetCap,
    perIdentitySplit,
    roundingRemainderTwd:
      discountedTotalTwd - perIdentitySplit.reduce((sum, s) => sum + s.count * s.totalPerPersonTwd, 0),
  };
}

const MAX_REORDER_DAYS = 7;
const MIN_REORDER_SAVING_KM = 20;

/** 把每天的區域排成一路往前走，少走回頭路；會排到公休日的順序不考慮 */
function orderDaysByRoute(
  buckets: CuratedSpot[][],
  weekdays: number[],
  starts: LatLng[],
  ends: LatLng[],
): CuratedSpot[][] {
  if (buckets.length < 2 || buckets.length > MAX_REORDER_DAYS || buckets.some((b) => b.length === 0)) return buckets;
  const near = (spot: CuratedSpot, points: LatLng[]) =>
    points.length > 0 ? Math.min(...points.map((p) => distanceKm(p, spot))) : 0;
  const cost = (order: CuratedSpot[][]) =>
    near(order[0][0], starts) +
    near(order[order.length - 1][0], ends) +
    order.slice(1).reduce((sum, b, i) => sum + distanceKm(order[i][0], b[0]), 0);
  const isOpen = (b: CuratedSpot[], day: number) => b.every((s) => !s.closedDays.includes(weekdays[day]));
  let best = buckets;
  let bestCost = cost(buckets) - MIN_REORDER_SAVING_KM;
  const visit = (done: CuratedSpot[][], rest: CuratedSpot[][]) => {
    if (rest.length === 0) {
      const total = cost(done);
      if (total < bestCost) [best, bestCost] = [done, total];
      return;
    }
    rest.forEach((b, i) => {
      if (isOpen(b, done.length)) visit([...done, b], rest.toSpliced(i, 1));
    });
  };
  visit([], buckets);
  return best;
}

export const SHUTTLE_NOTE_RE = /接駁約 \d+ 分鐘（估計）$/;
const shuttleNotes = (label: string, minutes: number) =>
  minutes > 0 ? [`${label}接駁約 ${minutes} 分鐘（估計）`] : [];

const REGION_CITY_LABEL: Record<RegionCode, string> = {
  penghu: '澎湖',
  xiaoliuqiu: '小琉球',
  taipei: '台北',
  new_taipei: '新北',
  keelung: '基隆',
  taoyuan: '桃園',
  hsinchu: '新竹',
  miaoli: '苗栗',
  taichung: '台中',
  changhua: '彰化',
  nantou: '南投',
  yunlin: '雲林',
  chiayi: '嘉義',
  tainan: '台南',
  kaohsiung: '高雄',
  pingtung: '屏東',
  yilan: '宜蘭',
  hualien_taitung: '',
  kinmen: '金門',
  matsu: '馬祖',
  green_island: '綠島',
  orchid_island: '蘭嶼',
  other_tw: '',
};

const GENERIC_COLLIDING_NAME_RE =
  /(?:天后宮|孔廟|老街|城隍廟|龍山寺|夜市|公會堂|武德殿|福德宮|慈濟宮|媽祖廟)$/;

export function buildGoogleMapsPlaceUrl(spot: CuratedSpot): string {
  // 去掉括號備註，複合名稱取第一個主要景點，避免搜尋條件過長找不到單一地點
  let cleanedName = spot.name.replace(/[（(【][^）)】]*[）)】]/g, '').trim();
  const splitMatch = cleanedName.match(/^(.+?)[與／](.+)$/);
  if (splitMatch && splitMatch[1].trim().length >= 3 && splitMatch[2].trim().length >= 2) {
    cleanedName = splitMatch[1].trim();
  }

  const placeId = spot.googlePlaceId?.trim();
  const placeIdParam = placeId ? `&query_place_id=${encodeURIComponent(placeId)}` : '';

  if (!cleanedName) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${spot.lat},${spot.lng}`)}${placeIdParam}`;
  }

  const needsCitySuffix =
    cleanedName.length <= 4 || GENERIC_COLLIDING_NAME_RE.test(cleanedName);
  const normalizedName = cleanedName.replace(/臺/g, '台');
  let citySuffix = '';
  if (needsCitySuffix) {
    if (spot.region === 'hualien_taitung') {
      if (!normalizedName.includes('花蓮') && !normalizedName.includes('台東')) {
        citySuffix = spot.lat >= 23.15 ? '花蓮' : '台東';
      }
    } else {
      const label = REGION_CITY_LABEL[spot.region];
      if (label && !normalizedName.includes(label)) {
        citySuffix = label;
      }
    }
  }

  const query = citySuffix ? `${cleanedName} ${citySuffix}` : cleanedName;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}${placeIdParam}`;
}

export function buildGoogleMapsRouteUrl(stops: DayStop[], start?: LatLng, end?: LatLng): string {
  if (stops.length === 0) {
    return 'https://www.google.com/maps/dir/?api=1&destination=Taiwan';
  }
  const text = (p: LatLng) => `${p.lat},${p.lng}`;
  const points = [...stops.map((s) => s.spot), ...(end ? [end] : [])];
  const dest = text(points[points.length - 1]);
  const waypoints = points.slice(0, -1).map(text).join('|');
  const wpParam = waypoints ? `&waypoints=${encodeURIComponent(waypoints)}` : '';
  const originParam = start ? `&origin=${encodeURIComponent(text(start))}` : '';
  return `https://www.google.com/maps/dir/?api=1${originParam}&destination=${encodeURIComponent(dest)}${wpParam}`;
}

type MealTimes = NonNullable<TripInput['mealTimes']>;
export const DEFAULT_MEAL_TIMES: MealTimes = { lunch: '12:00', dinner: '18:00' };
// 早到餐廳最多等這麼久；差更多就當成早餐或點心，不硬等（當天最後的晚餐例外）
const MAX_MEAL_WAIT_MIN = 90;
// 兩頓正餐至少隔這麼久，不然等於剛吃飽又吃
const MIN_MEAL_GAP_MIN = 150;
// 沒指定用餐時間時，與其空等超過這麼久，不如早半小時吃
const LONG_MEAL_WAIT_MIN = 60;
const EARLY_MEAL_MIN = 30;
// 空檔有這麼長就在附近多排一站；慢步調和已經補過兩站的，長到休息也嫌久才補
const MIN_FILL_GAP_MIN = 75;
const LONG_FILL_GAP_MIN = 90;
const MAX_FILL_STOPS = 3;
// 當天第一站可以晚點出門等開門，不必在門口等
const MAX_FIRST_OPEN_WAIT_MIN = 120;
// shortcut: 一天塞很多必去點時，排法只試這麼多步就用目前最好的；要保證最佳再改動態規劃
const MAX_ALIGN_STEPS = 20_000;
// 排順序時，到了沒開的代價；比繞路和等待都大
const CLOSED_COST = 300;
// 這趟排過同一種店（例如麵攤）就往後排，約等於多走 15 分鐘
const REPEATED_STYLE_PENALTY = 15;
const MAX_FILL_TRIES = 12;
const MIN_FILL_POPULARITY = 50;
const MAX_MEAL_TRIES = 6;
// 到處都有的連鎖店排後面；偏遠地方可能只剩這些，所以不刪掉
export const CHAIN_RE =
  /肯德基|麥當勞|漢堡王|必勝客|達美樂|拿坡里|頂呱呱|丹丹漢堡|SUBWAY|石二鍋|鬍[鬚須]張|八方雲集|四海遊龍|吉野家|すき家|爭鮮|薩莉亞|貴族世家|我家牛排|三商巧福|摩斯|路易莎|星巴克/i;
// 早餐店過中午多半打烊，自動排的正餐從中午開始；要去可以自己加
const BREAKFAST_ONLY_RE = /早餐|早點/;

const gapText = (minutes: number) =>
  minutes < 60 ? `${minutes} 分鐘` : `${Math.round(minutes / 30) / 2} 小時`;

export function mealWaitsFor(input: TripInput, skip: boolean | undefined): MealTimes | undefined {
  return skip ? undefined : (input.mealTimes ?? DEFAULT_MEAL_TIMES);
}

function mealWaitMinutes(
  spot: CuratedSpot,
  arriveMin: number,
  isLast: boolean,
  hasEaten: boolean,
  mealTimes: MealTimes | undefined,
): number {
  if (!mealTimes) return 0;
  const lunch = hhMmToMinutes(mealTimes.lunch);
  const dinner = hhMmToMinutes(mealTimes.dinner);
  // 夜市白天沒開，排最後一站時一定等到晚餐時間
  if (isNightMarket(spot)) {
    return isLast && arriveMin > lunch ? Math.max(0, dinner - arriveMin) : 0;
  }
  if (!isProperMeal(spot)) return 0;
  const eatEarlier = (wait: number) =>
    mealTimes === DEFAULT_MEAL_TIMES && wait > LONG_MEAL_WAIT_MIN
      ? Math.max(LONG_MEAL_WAIT_MIN, wait - EARLY_MEAL_MIN)
      : wait;
  // 吃過一餐、又排在最後一站，就是晚餐
  if (isLast && hasEaten) return eatEarlier(Math.max(0, dinner - arriveMin));
  const wait = (arriveMin < lunch ? lunch : dinner) - arriveMin;
  return wait > 0 && wait <= MAX_MEAL_WAIT_MIN ? eatEarlier(wait) : 0;
}

/** 到之前要等多久：先看用餐時間，再看開門時間 */
export function arrivalWaitMinutes(
  spot: CuratedSpot,
  arriveMin: number,
  isLast: boolean,
  hasEaten: boolean,
  mealTimes: MealTimes | undefined,
  weekday: number | undefined,
  maxOpenWait?: number,
): number {
  const mealWait = mealWaitMinutes(spot, arriveMin, isLast, hasEaten, mealTimes);
  if (weekday === undefined) return mealWait;
  const wait = mealWait + openWaitMinutes(spot, arriveMin + mealWait, weekday, maxOpenWait);
  if (mealWait === 0 || isOpenAt(spot, arriveMin + wait, weekday)) return wait;
  // 等到用餐時間反而打烊，就早點吃
  const direct = openWaitMinutes(spot, arriveMin, weekday, maxOpenWait);
  return isOpenAt(spot, arriveMin + direct, weekday) ? direct : wait;
}

/** 餐廳移到接近用餐時間、景點移到開門的時段；多繞的車程、等待和時間差距一起比 */
export function alignToHours(
  route: CuratedSpot[],
  startHhMm: string,
  input: TripInput,
  starts: LatLng[],
  ends: LatLng[],
  weekday: number,
): CuratedSpot[] {
  const mealTimes = input.mealTimes ?? DEFAULT_MEAL_TIMES;
  const targets = [hhMmToMinutes(mealTimes.lunch), hhMmToMinutes(mealTimes.dinner)];
  const hop = (hubs: LatLng[], spot: CuratedSpot) =>
    estimateShuttleMinutes(hubs as ArrivalHub[], spot, localTransport(input));
  const hopIn = route.map((s) => hop(starts, s));
  const hopOut = route.map((s) => hop(ends, s));
  const travelMin = route.map((a) => route.map((b) => estimateLocalLeg(a, b, localTransport(input)).minutes));
  const isMeal = route.map(isProperMeal);
  const isMarket = route.map(isNightMarket);

  type Progress = { clock: number; cost: number; meals: number; last: number };
  const step = ({ clock, cost, meals, last }: Progress, next: number, isLast: boolean): Progress => {
    const spot = route[next];
    const travel = last < 0 ? hopIn[next] : travelMin[last][next];
    const arrive = clock + (last < 0 ? 0 : travel);
    const wait = arrivalWaitMinutes(
      spot,
      arrive,
      isLast,
      meals > 0,
      mealTimes,
      weekday,
      last < 0 ? MAX_FIRST_OPEN_WAIT_MIN : undefined,
    );
    let miss = 0;
    if (isMeal[next]) {
      // 第一餐當午餐，下一餐當晚餐，兩餐才不會連著吃
      const isLunch = meals === 0 && clock <= targets[0] + MAX_MEAL_WAIT_MIN;
      const off = Math.abs(arrive + wait - targets[isLunch ? 0 : 1]);
      // 差太多就不算那一餐了，寧可空出下午再補景點
      miss = off + Math.max(0, off - MAX_MEAL_WAIT_MIN);
      // 那個時間沒開的店別排在那一餐，跟另一家對調
      if (!isOpenAt(spot, targets[isLunch ? 0 : 1], weekday)) miss += MAX_MEAL_WAIT_MIN;
    }
    return {
      clock: arrive + wait + stayMinutesAt(spot, arrive + wait, weekday),
      cost:
        cost +
        travel +
        (miss + wait) / 2 +
        (isOpenAt(spot, arrive + wait, weekday) ? 0 : CLOSED_COST) +
        (isLast ? hopOut[next] : 0),
      meals: meals + Number(isMeal[next]),
      last: next,
    };
  };

  const start: Progress = { clock: hhMmToMinutes(startHhMm), cost: 0, meals: 0, last: -1 };
  // 原本最順路的順序當基準，比它差的排法不用往下試
  let best = route.map((_, i) => i);
  let bestCost = best.reduce((p, i) => step(p, i, i === route.length - 1), start).cost;
  let steps = 0;
  const visit = (done: number[], rest: number[], progress: Progress) => {
    if (progress.cost >= bestCost || steps++ > MAX_ALIGN_STEPS) return;
    if (rest.length === 0) {
      best = done;
      bestCost = progress.cost;
      return;
    }
    for (const next of rest) {
      const others = rest.filter((i) => i !== next);
      if (isMarket[next] && others.some((i) => !isMarket[i])) continue;
      visit([...done, next], others, step(progress, next, others.length === 0));
    }
  };
  visit([], best, start);
  return best.map((i) => route[i]);
}

/** 早上從這裡出發，第一站幾點開始：來得及到、等到開門或用餐時間，最早 09:00 */
export function firstStopStart(
  from: CuratedSpot,
  route: CuratedSpot[],
  input: TripInput,
  weekday: number,
  skipMealWaits?: boolean,
): string {
  const readyAt = [morningMove(from, route[0], localTransport(input), weekday)?.readyAt ?? '09:00', '09:00'].sort()[1];
  const wait = arrivalWaitMinutes(
    route[0], hhMmToMinutes(readyAt), route.length === 1, false, mealWaitsFor(input, skipMealWaits), weekday, MAX_FIRST_OPEN_WAIT_MIN,
  );
  return minutesToHhMm(hhMmToMinutes(readyAt) + wait);
}

export function recalculateDaySchedule(
  stops: DayStop[],
  preferredTransport: TransportPreference[],
  startHhMm = '09:00',
  seaRisk?: SeaRiskInput,
  mealTimes?: MealTimes,
  weekday?: number,
  /** 已經去過的站：時間不動，startHhMm 改成離開最後一站的時間，回傳的 legs 只有後面的 */
  visited: DayStop[] = [],
): { stops: DayStop[]; legs: TransportLeg[]; googleMapsRouteUrl: string } {
  let cursorMin = Math.min(MAX_DAY_MINUTES, hhMmToMinutes(startHhMm));
  const updatedStops: DayStop[] = [...visited];
  const legs: TransportLeg[] = [];

  stops.forEach((stop, idx) => {
    const isLast = idx === stops.length - 1;
    // 第一站照傳入的時間開始，上下移再移回來時間才會一樣
    const prev = updatedStops.at(-1);
    if (prev) {
      const local = estimateLocalLeg(prev.spot, stop.spot, preferredTransport);
      // 空檔留在出發前，到餐廳就能吃
      // 早餐不算，不然中午那餐會被當成晚餐
      const hasEaten = updatedStops.some((s) => isProperMeal(s.spot) && !s.stopId.includes('-breakfast-'));
      const wait = arrivalWaitMinutes(
        stop.spot,
        cursorMin + local.minutes,
        isLast,
        hasEaten,
        mealTimes,
        weekday,
      );
      cursorMin += wait;
      const depTime = minutesToHhMm(cursorMin);
      const remainingBeforeArrival = Math.max(0, MAX_DAY_MINUTES - cursorMin);
      const travelMin = Math.min(local.minutes, remainingBeforeArrival);
      cursorMin = Math.min(MAX_DAY_MINUTES, cursorMin + travelMin);
      const arrTime = minutesToHhMm(cursorMin);

      legs.push({
        mode: local.mode,
        from: prev.spot.name,
        to: stop.spot.name,
        departureTime: depTime,
        arrivalTime: arrTime,
        estimatedMinutes: Math.max(1, travelMin),
        source: 'distance_estimate',
        groupTotalFareTwd: 0,
        discountNotes: wait >= 15 ? [`出發前有約 ${gapText(wait)}空檔，可以多逛一會或休息`] : [],
        seaRisk,
      });
    }

    const startTime = minutesToHhMm(cursorMin);
    const remainingForStay = Math.max(1, MAX_DAY_MINUTES - cursorMin);
    const stayMin = Math.min(
      stayMinutesAt(stop.spot, cursorMin, weekday),
      remainingForStay,
    );
    cursorMin = Math.min(MAX_DAY_MINUTES, cursorMin + stayMin);
    const endTime = minutesToHhMm(cursorMin);

    updatedStops.push({
      ...stop,
      startTime,
      endTime,
      googleMapsUrl: buildGoogleMapsPlaceUrl(stop.spot),
    });
  });

  return {
    stops: updatedStops,
    legs,
    googleMapsRouteUrl: buildGoogleMapsRouteUrl(updatedStops),
  };
}

/** 每一段交通出發前空著的分鐘數 */
const idleMinutes = (stops: DayStop[], legs: TransportLeg[]): number[] =>
  legs.map((leg, i) => hhMmToMinutes(leg.departureTime ?? stops[i].endTime) - hhMmToMinutes(stops[i].endTime));

function resolveMustVisitSpots(
  rawMustVisit: MustVisitInput[] | undefined,
  allSpots: CuratedSpot[],
  destination: TripInput['destination'],
): CuratedSpot[] {
  if (!rawMustVisit || rawMustVisit.length === 0) return [];

  const byId = new Map<string, CuratedSpot>();
  for (const s of allSpots) {
    if (s.region === destination && !byId.has(s.id)) {
      byId.set(s.id, s);
    }
  }

  const result: CuratedSpot[] = [];
  for (const item of rawMustVisit) {
    if (typeof item === 'string') {
      const found = byId.get(item);
      if (found && !result.some((r) => r.id === found.id)) {
        result.push(found);
      }
      continue;
    }

    if ('kind' in item) {
      if (item.kind === 'library') {
        const found = byId.get(item.spotId);
        if (found && !result.some((r) => r.id === found.id)) {
          result.push(found);
        }
      } else if (
        item.kind === 'external' &&
        item.spot.region === destination &&
        !result.some((r) => r.id === item.spot.id)
      ) {
        result.push(item.spot);
      }
      continue;
    }

    if (item.region === destination && !result.some((r) => r.id === item.id)) {
      result.push(item);
    }
  }

  return result;
}

/** 把必去點分到各天：先避開公休，再看當天是否吃太多頓，最後挑離當天其他點最近的 */
function assignMustVisits(
  spots: CuratedSpot[],
  dayBuckets: CuratedSpot[][],
  weekdays: number[],
  maxStopsPerDay: number,
  isReachable: (spot: CuratedSpot, day: number) => boolean,
): void {
  const days = dayBuckets.length;
  const cap = Math.max(maxStopsPerDay, Math.ceil(spots.length / days));
  const place = (spot: CuratedSpot, preferred: number) => {
    const cost = (day: number): number[] => {
      const bucket = dayBuckets[day];
      const same = (test: (s: CuratedSpot) => boolean) =>
        test(spot) ? bucket.filter(test).length : 0;
      return [
        Number(!isReachable(spot, day)),
        Number(spot.closedDays.includes(weekdays[day])),
        Number(bucket.length >= cap),
        Number(same(isNightMarket) >= 1) + Number(same(isProperMeal) >= 2) + Number(same((s) => Boolean(s.isActivity)) >= 1),
        Number(bucket.some((s) => islandKey(s) !== islandKey(spot))),
        // 還有空的天就先一天一個；都有了再挑最近的那天
        bucket.length === 0 ? -1 : Math.min(...bucket.map((s) => distanceKm(s, spot))),
        (day - preferred + days) % days,
      ];
    };
    const order = Array.from({ length: days }, (_, day) => ({ day, cost: cost(day) })).sort((a, b) => {
      const at = a.cost.findIndex((v, i) => v !== b.cost[i]);
      return at < 0 ? 0 : a.cost[at] - b.cost[at];
    });
    dayBuckets[order[0].day].push(spot);
  };
  if (spots.length <= days) {
    spots.forEach(place);
    return;
  }
  // 每天先放一個彼此離得遠的當起點，其他的才會各自靠到附近那天；餐廳不當起點
  const rest = [...spots];
  const sights = rest.filter((s) => !isMealSpot(s));
  const starters = sights.length >= days ? sights : rest;
  const seeds: CuratedSpot[] = [];
  while (seeds.length < days) {
    const next = starters
      .filter((s) => !seeds.includes(s))
      .reduce((best, s) => {
        const gap = (c: CuratedSpot) => Math.min(Infinity, ...seeds.map((seed) => distanceKm(seed, c)));
        return gap(s) > gap(best) ? s : best;
      });
    seeds.push(next);
  }
  seeds.forEach(place);
  rest.filter((s) => !seeds.includes(s)).forEach((s) => place(s, 0));
}

export const isNightMarket = (spot: CuratedSpot) => Boolean(spot.tags?.includes('night_market'));
// 部分夜市歸在 food，但去的人是去逛的，不算一餐
const isMealSpot = (spot: CuratedSpot) => spot.category === 'food' && !isNightMarket(spot);
// 只賣咖啡點心的店熱門度常比小吃高，排正餐時放後面
export const isProperMeal = (spot: CuratedSpot) =>
  isMealSpot(spot) &&
  // 在地店家分得比較細：雞排、麻花捲這種只標小吃的是點心，不當一餐
  Boolean(spot.tags?.some((t) => t === 'meal' || (!spot.isLocalPick && (t === 'street_food' || t === 'seafood')))) &&
  !spot.tags?.includes('afternoon_tea');

function mealsPerDay(balance: TripInput['foodBalance'], stopCount: number): number | undefined {
  if (balance === 'more_food') return Math.round(stopCount / 2);
  if (balance === 'balanced') return 1;
  return balance === 'more_sights' ? 0 : undefined;
}

function scoreSpotForFill(
  spot: CuratedSpot,
  preferredTags: SpotTag[],
  preferFreeSideSpots: boolean,
): number {
  let score = 0;
  const tags = (spot as CuratedSpot & { tags?: SpotTag[] }).tags ?? [];
  for (const tag of preferredTags) {
    if (tags.includes(tag)) score += 10;
  }
  if (preferFreeSideSpots) {
    if (spot.estimatedCostTwd === 0) score += 8;
    else if (spot.estimatedCostTwd <= 150) score += 5;
    else score -= 4;
  }
  return score;
}

// 沒有 popularity 欄位時（例如舊測試資料），依來源與編號前綴回退估計排序
function legacySourceTier(spot: CuratedSpot): number {
  if (spot.source === 'curated' || spot.source === 'tdx_v2') return 5;
  if (spot.category === 'food') return 0;
  if (spot.id.startsWith('gov-')) return 4;
  if (spot.id.startsWith('moa-')) return 3;
  if (spot.id.startsWith('osm-')) return 2;
  return 1;
}

export function spotPopularityScore(spot: CuratedSpot): number {
  if (typeof spot.popularity === 'number') return spot.popularity;
  return legacySourceTier(spot) * 15;
}

const DRAW_TAGS: ReadonlySet<SpotTag> = new Set([
  'scenic', 'photo_spot', 'night_view', 'ocean_view', 'night_market', 'old_street',
  'family', 'beach', 'hot_spring', 'diy_experience', 'shopping', 'exhibition',
]);
// 名稱看得出季節的景點只在當季推薦；標籤太粗（北投公園也標溫泉），所以看名稱
const SEASONAL_SPOTS: Array<[RegExp, number[]]> = [
  [/冷泉/, [5, 6, 7, 8, 9]],
  [/溫泉(?!博物館)|足湯/, [11, 12, 1, 2, 3]],
  [/櫻花|賞櫻|千櫻/, [1, 2, 3]],
  [/海芋/, [3, 4]],
  [/桐花/, [4, 5]],
  [/金針花/, [5, 6, 7, 8, 9]],
  [/賞楓|落羽松/, [11, 12, 1]],
];
const SEASON_BONUS = 10;

/** true 當季、false 過季、undefined 不分季節 */
export function isInSeason(spot: CuratedSpot, date: string): boolean | undefined {
  if (spot.category === 'food' || spot.category === 'lodging') return undefined;
  const months = SEASONAL_SPOTS.find(([name]) => name.test(spot.name))?.[1];
  return months?.includes(Number(date.slice(5, 7)));
}

const drawCount = (spot: CuratedSpot) => (spot.tags ?? []).filter((t) => DRAW_TAGS.has(t)).length;

// 水上活動多半只在這幾個月辦，其他月份不自動排；想冬天衝浪可以自己加
const WATER_MONTHS = [4, 5, 6, 7, 8, 9, 10];

/** 體驗活動只在使用者選了那種玩法、人數湊得滿、當月有開時才自動排 */
const wantsActivity = (spot: CuratedSpot, preferredTags: SpotTag[], input: TripInput) => {
  // 酒吧一律讓人自己加；保齡球、桌遊這類沒有體驗標籤的，符合玩法也算
  if (spot.isLocalPick && spot.category === 'food') return false;
  const months = spot.openMonths ?? (spot.tags?.includes('water_sports') ? WATER_MONTHS : undefined);
  return (
    preferredTags.some((t) => (spot.isLocalPick || ACTIVITY_TAGS.has(t)) && spot.tags?.includes(t)) &&
    countTravelers(input.group) >= (spot.minPeople ?? 1) &&
    (!months || months.includes(Number(input.startDate.slice(5, 7))))
  );
};
const ACTIVITY_TAGS: ReadonlySet<SpotTag> = new Set([
  'diy_experience', 'water_sports', 'adventure', 'exhibition',
]);

export function buildDayPlans(
  input: TripInput,
  spots: CuratedSpot[],
  seaCondition?: SeaRiskInput,
  holidays?: HolidayMap,
  options: PlanScheduleOptions = {},
): DayPlan[] {
  const { segment } = options;
  if (!segment && tripSegments(input).length > 1) {
    return buildMultiRegionDays(input, spots, seaCondition, holidays, options);
  }
  const hasVulnerableTraveler =
    input.group.senior65Plus > 0 ||
    input.group.child3To12 > 0 ||
    input.group.infantUnder3 > 0;

  const maxStopsPerDay =
    hasVulnerableTraveler || input.pace === 'relaxed'
      ? 3
      : input.pace === 'packed'
        ? 5
        : 4;

  // 嚴格限定目的地所屬景點，避免跨縣市混入其他區域
  const mustVisitInput = options.mustVisit ?? input.mustVisit;
  const preferredTags = options.preferredTags ?? input.preferredTags ?? [];
  // 過季的不主動推薦；必去清單從 spots 找，不受影響，自己選了泡溫泉的也照排
  const regionSpots = spots.filter(
    (s) =>
      s.region === input.destination &&
      !BREAKFAST_ONLY_RE.test(s.name) &&
      (s.isActivity || !s.openMonths || s.openMonths.includes(Number(input.startDate.slice(5, 7)))) &&
      (isInSeason(s, input.startDate) !== false ||
        (preferredTags.includes('hot_spring') && s.tags?.includes('hot_spring'))),
  );
  const popularity = (s: CuratedSpot) =>
    spotPopularityScore(s) + (isInSeason(s, input.startDate) ? SEASON_BONUS : 0);
  const preferFreeSideSpots = options.preferFreeSideSpots ?? false;
  const preferIndoor =
    input.avoidRainOutdoor ||
    seaCondition?.level === 'orange' ||
    seaCondition?.level === 'red';

  const lockedMustVisits = resolveMustVisitSpots(
    mustVisitInput,
    spots,
    input.destination,
  );
  const lockedIds = new Set(lockedMustVisits.map((s) => s.id));
  // 要另外訂船的小島不主動排；使用者指定要去的那座，才拿同島的景點來補
  const lockedIslets = new Set(lockedMustVisits.map(isletOf));
  const basePool = regionSpots.filter((s) => {
    const islet = isletOf(s);
    return (
      (!s.isActivity || wantsActivity(s, preferredTags, input)) && (!islet || lockedIslets.has(islet))
    );
  });
  const usedIds = new Set(lockedIds);

  const dayMeta = Array.from({ length: input.days }, (_, dayIdx) => {
    const curDate = toUtcDate(addDaysIsoSafe(input.startDate, dayIdx));
    const dateStr = formatUtcDate(curDate);
    const weekday = curDate.getUTCDay();
    const holidayInfo = holidays?.[dateStr];
    const isHolidayOrWeekend = Boolean(
      holidayInfo?.isHoliday ||
        holidayInfo?.isWeekend ||
        weekday === 0 ||
        weekday === 6,
    );
    return { dayIdx, dateStr, weekday, isHolidayOrWeekend };
  });

  const dayBuckets: CuratedSpot[][] = Array.from({ length: input.days }, () => []);

  const single = segment ? undefined : calculateGroupTransportCost(input, options.advanceDays ?? 7);
  const fareSplit = single ? Math.ceil(single.discountedTransportTwd / 2) : 0;
  const outboundTrip =
    segment?.outbound ?? (single && { resolution: single.resolution, fareTwd: fareSplit });
  const inboundTrip =
    segment?.inbound ??
    (single && { resolution: single.resolution, fareTwd: single.discountedTransportTwd - fareSplit });
  // 到達和回程那天要在有機場或碼頭的島上，不然接不上飛機和船
  // 回程船早上就開的，前一晚就要回到那座島
  const leavesEarly = (inboundTrip?.resolution.returnTimes?.departureTime ?? '12:00') < '12:00';
  const isReachable = (spot: CuratedSpot, day: number) => {
    const isLeaving = day >= input.days - (leavesEarly ? 2 : 1);
    const trips = [day === 0 ? outboundTrip : undefined, isLeaving ? inboundTrip : undefined];
    return trips.every((t) => !t || isGatewayIsland(spot, t.resolution.mode));
  };

  // 1. 先分配鎖定的必去點到不同天（優先避開當日 closedDays，仍不剔除）
  assignMustVisits(lockedMustVisits, dayBuckets, dayMeta.map((m) => m.weekday), maxStopsPerDay, isReachable);

  // 2. 各日剩餘空檔依當日營業狀態、雨備／海象與 preferredTags 排序補齊
  for (const meta of dayMeta) {
    const { dayIdx, weekday } = meta;
    const targetCount = Math.min(maxStopsPerDay, basePool.length);
    if (targetCount === 0) continue;

    const openSpots = basePool.filter((s) => !s.closedDays.includes(weekday));
    const unlockedOpen = openSpots.filter((s) => !lockedIds.has(s.id));
    const unlockedAll = basePool.filter((s) => !lockedIds.has(s.id));
    const candidatePool =
      unlockedOpen.length > 0
        ? unlockedOpen
        : unlockedAll.length > 0
          ? unlockedAll
          : openSpots.length > 0
            ? openSpots
            : basePool;

    const orderedPool = [...candidatePool].sort((a, b) => {
      if (preferIndoor) {
        const indoorDiff = Number(b.isIndoor) - Number(a.isIndoor);
        if (indoorDiff !== 0) return indoorDiff;
      }
      const scoreDiff =
        scoreSpotForFill(b, preferredTags, preferFreeSideSpots) -
        scoreSpotForFill(a, preferredTags, preferFreeSideSpots);
      if (scoreDiff !== 0) return scoreDiff;
      // 同分時依可驗證之 popularity（無欄位時回退來源層級），再依吸引人的標籤數
      const popDiff = popularity(b) - popularity(a);
      if (popDiff !== 0) return popDiff;
      const drawDiff = drawCount(b) - drawCount(a);
      if (drawDiff !== 0) return drawDiff;
      return a.id.localeCompare(b.id);
    });

    // 跨天不重複（#25）：先排整趟還沒用過的點；不夠就少排，不重複湊數
    const inDay = (s: CuratedSpot) => dayBuckets[dayIdx].some((b) => b.id === s.id);
    const fresh = orderedPool.filter((s) => !usedIds.has(s.id) && !inDay(s));
    const take = (s: CuratedSpot) => {
      dayBuckets[dayIdx].push(s);
      usedIds.add(s.id);
    };
    // 當天第一站：有必去點就用必去點；沒有時取排序最前面那一級，同級中挑離前一天最後一站最近的
    const mealTarget = mealsPerDay(input.foodBalance, targetCount);
    if (dayBuckets[dayIdx].length === 0 && fresh.length > 0) {
      // 有指定比例時第一站先排景點，餐廳再配合附近的
      const sights = mealTarget === undefined ? fresh : fresh.filter((s) => !isMealSpot(s));
      const open = sights.length > 0 ? sights : fresh;
      // 每天的主角是有代表性的景點，在地店家排在附近陪襯
      const known = open.filter((s) => !s.isLocalPick);
      const leads = known.length > 0 ? known : open;
      const reachable = leads.filter((s) => !isletOf(s) && isReachable(s, dayIdx));
      const starters = reachable.length > 0 ? reachable : leads;
      const prevDay = dayBuckets[dayIdx - 1] ?? [];
      const prevLast = prevDay[prevDay.length - 1];
      const indoorFirst = preferIndoor;
      const rank = (s: CuratedSpot) =>
        `${indoorFirst && s.isIndoor}|${scoreSpotForFill(s, preferredTags, preferFreeSideSpots)}|${Math.floor(popularity(s) / 5)}`;
      const topTier = starters.filter((s) => rank(s) === rank(starters[0]));
      let anchor = starters[0];
      if (prevLast) {
        const nearestToPrev = (pool: CuratedSpot[]) =>
          pool.reduce((best, s) => (distanceKm(prevLast, s) < distanceKm(prevLast, best) ? s : best));
        // 熱門點密集的市區會讓每天都留在原地（例如嘉義 3 天都在市區排不到阿里山）：
        // 先找離前幾天第一站都超過一個生活圈、離昨天收尾點不太遠、熱門度差不多的點當今天第一站
        const prevAnchors = dayBuckets.slice(0, dayIdx).map((b) => b[0]).filter(Boolean);
        const prefKey = (s: CuratedSpot) =>
          `${indoorFirst && s.isIndoor}|${scoreSpotForFill(s, preferredTags, preferFreeSideSpots)}`;
        const minPop = popularity(starters[0]) - SPREAD_ANCHOR_POP_MARGIN;
        const far = starters.filter(
          (s) =>
            prefKey(s) === prefKey(starters[0]) &&
            popularity(s) >= minPop &&
            distanceKm(prevLast, s) <= DAY_HOP_MAX_KM &&
            prevAnchors.every((a) => distanceKm(a, s) > DAY_CLUSTER_RADIUS_KM),
        );
        const bestFarPop = Math.max(...far.map(popularity));
        const usual = nearestToPrev(topTier);
        const repeatsArea = prevAnchors.some((a) => distanceKm(a, usual) <= DAY_CLUSTER_RADIUS_KM);
        // 只有原本的挑法會回到前幾天同一區才換區；跨島要搭船、排程沒算船班，所以群島不換
        anchor =
          repeatsArea && far.length > 0 && !ARCHIPELAGO_REGIONS.has(input.destination)
            ? nearestToPrev(far.filter((s) => popularity(s) >= bestFarPop - 5))
            : usual;
      }
      take(anchor);
    }
    const anchor = dayBuckets[dayIdx][0];
    if (anchor) {
      // 夜市一天最多一個，體驗活動也是
      const { lunch, dinner } = input.mealTimes ?? DEFAULT_MEAL_TIMES;
      // 逛夜市就是晚餐，當天只再排一頓；兩頓的話要一家開中午、一家開晚上
      const fitsMeals = (s: CuratedSpot) => {
        const meals = dayBuckets[dayIdx].filter(isProperMeal);
        if (isNightMarket(s)) return meals.length < 2;
        if (!isProperMeal(s)) return true;
        const opensAt = (m: CuratedSpot, time: string) => isOpenAt(m, hhMmToMinutes(time), weekday);
        if (meals.length !== 1) return opensAt(s, lunch) || opensAt(s, dinner);
        return (
          !dayBuckets[dayIdx].some(isNightMarket) &&
          ((opensAt(meals[0], lunch) && opensAt(s, dinner)) || (opensAt(meals[0], dinner) && opensAt(s, lunch)))
        );
      };
      const allowsMore = (s: CuratedSpot) =>
        fitsMeals(s) &&
        !(isNightMarket(s) && dayBuckets[dayIdx].some(isNightMarket)) &&
        !(s.isActivity && dayBuckets[dayIdx].some((b) => b.isActivity));
      const localRank = (s: CuratedSpot) =>
        scoreSpotForFill(s, preferredTags, preferFreeSideSpots) * 3 +
        popularity(s) -
        3 * distanceKm(anchor, s) -
        // 這趟排過同一種店，就換一種口味
        (s.style && dayBuckets.flat().some((b) => b.style === s.style) ? REPEATED_STYLE_PENALTY : 0);
      const fill = (
        limit: number,
        allow: (s: CuratedSpot) => boolean = () => true,
        nearFirst = false,
      ) => {
        const remaining = () =>
          fresh.filter(
            (s) =>
              !usedIds.has(s.id) &&
              islandKey(s) === islandKey(anchor) &&
              allow(s),
          );
        // 先照原排序挑半徑內的點，不夠再補最近的，同一天不跨區
        const within = remaining().filter((c) => distanceKm(anchor, c) <= DAY_CLUSTER_RADIUS_KM);
        if (nearFirst) within.sort((a, b) => localRank(b) - localRank(a));
        for (const s of within) {
          if (dayBuckets[dayIdx].length >= limit) break;
          if (!allowsMore(s)) continue;
          take(s);
        }
        const byDistance = remaining().sort((a, b) => distanceKm(anchor, a) - distanceKm(anchor, b));
        for (const s of byDistance) {
          if (dayBuckets[dayIdx].length >= limit) break;
          if (!allowsMore(s)) continue;
          take(s);
        }
      };
      const bucket = dayBuckets[dayIdx];
      // 在地店家最多佔一半；選了重點就只挑符合的，咖啡點心一天一家
      const locals = fresh
        .filter(
          (s) =>
            s.isLocalPick &&
            !usedIds.has(s.id) &&
            !isProperMeal(s) &&
            !isNightMarket(s) &&
            !(isMealSpot(s) && mealTarget !== undefined) &&
            islandKey(s) === islandKey(anchor) &&
            distanceKm(anchor, s) <= LOCAL_PICK_RADIUS_KM &&
            (preferredTags.length === 0 || preferredTags.some((t) => s.tags?.includes(t))),
        )
        .sort((a, b) => localRank(b) - localRank(a))
        .filter((s, i, all) => !isMealSpot(s) || all.findIndex(isMealSpot) === i)
        .filter((s, i, all) => !s.isActivity || all.findIndex((o) => o.isActivity) === i)
        .filter((s, i, all) => !s.style || all.findIndex((o) => o.style === s.style) === i)
        .slice(0, Math.floor(targetCount / 2));
      if (mealTarget !== undefined) {
        const mealsLeft = Math.max(0, mealTarget - bucket.filter(isMealSpot).length);
        const mealLimit = Math.min(targetCount, bucket.length + mealsLeft);
        // 一天兩頓正餐，再多的就排咖啡點心
        const properLeft = Math.max(0, 2 - bucket.filter(isProperMeal).length);
        fill(Math.min(mealLimit, bucket.length + properLeft), isProperMeal, true);
        fill(mealLimit, (s) => isMealSpot(s) && !isProperMeal(s), true);
        fill(mealLimit, isMealSpot);
      }
      fill(targetCount - locals.length, (s) => !s.isLocalPick && (mealTarget === undefined || !isMealSpot(s)));
      for (const s of locals) if (bucket.length < targetCount && allowsMore(s)) take(s);
      if (mealTarget !== undefined) fill(targetCount, (s) => !isMealSpot(s));
      // 沒指定比例，或其中一種不夠時，有什麼補什麼
      fill(targetCount);
    }
    // 整趟景點用完、這天一站都沒有時，才回頭借用，優先避開前一天排過的點
    if (dayBuckets[dayIdx].length === 0) {
      const yesterday = new Set((dayBuckets[dayIdx - 1] ?? []).map((s) => s.id));
      const reuse = [
        ...orderedPool.filter((s) => !yesterday.has(s.id)),
        ...orderedPool.filter((s) => yesterday.has(s.id)),
      ];
      dayBuckets[dayIdx].push(...reuse.slice(0, Math.min(2, targetCount)));
    }
  }

  const transferIn = segment?.transferIn;
  const excludedBackupIds = new Set<string>(dayBuckets.flat().map((s) => s.id));

  const outboundTimes = outboundTrip?.resolution.outboundTimes;
  const returnTimes = inboundTrip?.resolution.returnTimes;
  // 同區出發不算接駁；開車沒有下車點，arrivalHubs 會回空陣列
  const hubsFor = (trip?: { resolution: RoundtripTransportResolution }) =>
    !trip || ORIGIN_COVERS[input.origin].includes(input.destination)
      ? []
      : arrivalHubs(trip.resolution.mode, input.destination);
  const arriveHubs = transferIn ? arrivalHubs(transferIn.mode, input.destination) : hubsFor(outboundTrip);
  const leaveHubs = hubsFor(inboundTrip);
  let prevLast: CuratedSpot | undefined = transferIn?.from;
  // 群島的跨島船班另外處理，不換天
  if (!ARCHIPELAGO_REGIONS.has(input.destination)) {
    const ordered = orderDaysByRoute(
      dayBuckets,
      dayMeta.map((m) => m.weekday),
      transferIn?.from ? [transferIn.from] : arriveHubs,
      leaveHubs,
    );
    ordered.forEach((b, i) => (dayBuckets[i] = b));
  }

  const days = dayMeta.map((meta) => {
    const isFirstDay = meta.dayIdx === 0;
    const globalDay = (segment?.dayOffset ?? 0) + meta.dayIdx + 1;
    const stay = input.lodgingTier === 'none'
      ? undefined
      : input.stays?.find((s) => s.dayIndex === globalDay && s.region === input.destination);
    const tonight = stay && staySpot(stay);
    const isLastDay = meta.dayIdx === input.days - 1 && inboundTrip !== undefined;
    const inbound = isLastDay ? returnTimes : undefined;
    // 直達車太少、比轉車慢很多的路線不硬搭直達車，照估計時間排並寫明要轉車
    const outTrains = (first?: CuratedSpot): Train[] => {
      if (!isFirstDay || !outboundTrip || arriveHubs.length === 0) return [];
      const trains = trainsBetween(
            outboundTrip.resolution.mode,
            originStation(outboundTrip.resolution.mode, input.origin),
            nearestStation(arriveHubs, first),
            meta.weekday,
          );
      const arrival = firstTrainAfter(trains, EARLIEST_DEPARTURE)?.arrivalTime;
      const estimated = shiftHhMm(EARLIEST_DEPARTURE, outboundTrip.resolution.estimatedMinutes, '09:00');
      return arrival && arrival <= shiftHhMm(estimated, MAX_DIRECT_TRAIN_DELAY_MIN, '12:00') ? trains : [];
    };
    const backTrains = (last?: CuratedSpot): Train[] => {
      if (!isLastDay || !inboundTrip || leaveHubs.length === 0) return [];
      const trains = trainsBetween(
            inboundTrip.resolution.mode,
            nearestStation(leaveHubs, last),
            originStation(inboundTrip.resolution.mode, input.origin),
            meta.weekday,
          ).filter((t) => t.arrivalTime <= LATEST_HOME_ARRIVAL);
      return (trains.at(-1)?.departureTime ?? '') >= EARLIEST_LAST_TRAIN ? trains : [];
    };
    // 換縣市那天 09:00 從前一晚附近出發去車站
    const transferFrom = isFirstDay ? transferIn?.from : undefined;
    const transferHubs = transferIn && transferFrom ? arrivalHubs(transferIn.mode, transferFrom.region) : [];
    const transferShuttle = estimateShuttleMinutes(transferHubs, transferFrom, localTransport(input));
    const transferReadyAt = shiftHhMm('09:00', transferShuttle + 15, '09:00');
    const transferTrains = (first?: CuratedSpot): Train[] => {
      if (!transferIn || !transferFrom) return [];
      const trains = trainsBetween(
        transferIn.mode,
        nearestStation(transferHubs, transferFrom),
        nearestStation(arriveHubs, first),
        meta.weekday,
      );
      const arrival = firstTrainAfter(trains, transferReadyAt)?.arrivalTime;
      const estimated = shiftHhMm(transferReadyAt, transferIn.estimatedMinutes, '12:00');
      return arrival && arrival <= shiftHhMm(estimated, MAX_DIRECT_TRAIN_DELAY_MIN, '14:00') ? trains : [];
    };
    // 開車看實際兩點距離，縣市中心的估計只當下限
    const transferMinutes = (first?: CuratedSpot) =>
      !transferIn
        ? 0
        : arriveHubs.length > 0 || !transferIn.from || !first
          ? transferIn.estimatedMinutes
          : Math.max(
              transferIn.estimatedMinutes,
              Math.round((15 + distanceKm(transferIn.from, first) * 1.3) / 5) * 5,
            );

    const layOut = (spotsOfDay: CuratedSpot[], skipMealWaits: boolean) => {
      const starts = isFirstDay && arriveHubs.length > 0 ? arriveHubs : prevLast ? [prevLast] : [];
      const ends = isLastDay ? leaveHubs : tonight ? [tonight] : [];
      const shortest = orderByShortestRoute(spotsOfDay, starts, ends);
      // 夜市白天沒開，排在當天最後
      const marketLast = [
        ...shortest.filter((s) => !isNightMarket(s)),
        ...shortest.filter(isNightMarket),
      ];
      const shuttleTo = (hubs: ArrivalHub[], spot?: CuratedSpot) =>
        estimateShuttleMinutes(hubs, spot, localTransport(input));
      const startFor = (first?: CuratedSpot) => {
        const shuttleIn = isFirstDay ? shuttleTo(arriveHubs, first) : 0;
        const train = transferIn
          ? firstTrainAfter(transferTrains(first), transferReadyAt)
          : firstTrainAfter(outTrains(first), EARLIEST_DEPARTURE);
        const arrivedAt = !isFirstDay
          ? (morningMove(prevLast, first, localTransport(input), meta.weekday)?.readyAt ?? '09:00')
          : train
            ? shiftHhMm(train.arrivalTime, shuttleIn + 15, '09:00')
          : transferIn
            ? shiftHhMm('09:00', transferMinutes(first) + shuttleIn + 15, '09:00')
          : outboundTimes
            ? shiftHhMm(outboundTimes.arrivalTime, Math.max(30, shuttleIn + 15), '09:00')
            : shiftHhMm(EARLIEST_DEPARTURE, (outboundTrip?.resolution.estimatedMinutes ?? 0) + shuttleIn + 15, '09:00');
        // 過夜船清晨到港，照常 09:00 起
        return arrivedAt > '09:00' ? arrivedAt : '09:00';
      };
      const route = alignToHours(
        marketLast,
        startFor(marketLast[0]),
        input,
        starts,
        ends,
        meta.weekday,
      );
      const shuttleOut = isLastDay ? shuttleTo(leaveHubs, route[route.length - 1]) : 0;
      const mealTimes = mealWaitsFor(input, skipMealWaits);
      const readyAt = startFor(route[0]);
      const firstWait = route[0]
        ? arrivalWaitMinutes(
            route[0],
            hhMmToMinutes(readyAt),
            route.length === 1,
            false,
            mealTimes,
            meta.weekday,
            MAX_FIRST_OPEN_WAIT_MIN,
          )
        : 0;
      const startHhMm = minutesToHhMm(hhMmToMinutes(readyAt) + firstWait);
      const lastTrain = lastTrainArrivingBy(backTrains(route[route.length - 1]), LATEST_HOME_ARRIVAL);
      // 回程船班前 1 小時要到港；其他交通則看幾點前要動身才來得及回家
      const cutoffs = [
        ...(inbound ? [shiftHhMm(inbound.departureTime, -60 - shuttleOut, '17:00')] : []),
        ...(!inbound && isLastDay
          ? [
              lastTrain
                ? shiftHhMm(lastTrain.departureTime, -shuttleOut - 15, '17:00')
                : shiftHhMm(LATEST_HOME_ARRIVAL, -(inboundTrip?.resolution.estimatedMinutes ?? 0) - shuttleOut - 15, '17:00'),
            ]
          : []),
        ...(startHhMm > '09:00' ? [LATEST_DAY_END] : []),
      ];
      const rawStops: DayStop[] = route.map((spot, sIdx) => ({
        stopId: `d${(segment?.dayOffset ?? 0) + meta.dayIdx + 1}-s${sIdx + 1}-${spot.id}`,
        spot,
        startTime: '09:00',
        endTime: '10:00',
        isUsingBackup: Boolean(input.avoidRainOutdoor && spot.isIndoor),
        googleMapsUrl: buildGoogleMapsPlaceUrl(spot),
      }));
      const scheduled = recalculateDaySchedule(
        rawStops,
        localTransport(input),
        startHhMm,
        seaCondition,
        mealTimes,
        meta.weekday,
      );
      const lastEnd = scheduled.stops[scheduled.stops.length - 1]?.endTime ?? '';
      return {
        ...scheduled,
        skipMealWaits,
        idle: idleMinutes(scheduled.stops, scheduled.legs),
        closedIds: scheduled.stops
          .filter((s) => !isOpenAt(s.spot, hhMmToMinutes(s.startTime), meta.weekday))
          .map((s) => s.spot.id),
        fits: cutoffs.every((c) => lastEnd <= c),
      };
    };

    // 來不及就從最後才補進來的點開始刪並重排；趕不上船才整天清空，搭車至少留一站
    // 寧可不留用餐空檔，也不要因此少排一站
    const layOutToFit = (spotsOfDay: CuratedSpot[]) => {
      // 船班時間固定，留空檔可能趕不上船
      const relaxed = layOut(spotsOfDay, Boolean(inbound));
      return relaxed.fits ? relaxed : layOut(spotsOfDay, true);
    };
    let bucket = dayBuckets[meta.dayIdx];
    let scheduled = layOutToFit(bucket);
    while (!scheduled.fits && bucket.length > (inbound ? 0 : 1)) {
      bucket = bucket.slice(0, -1);
      scheduled = layOutToFit(bucket);
    }

    // 附近還沒排過、當天有開的點；越熱門、離得越近越前面
    const nearbyUnused = (near: CuratedSpot[], allow: (s: CuratedSpot) => boolean) => {
      const usedStyles = new Set(regionSpots.filter((s) => s.style && usedIds.has(s.id)).map((s) => s.style));
      const rank = (s: CuratedSpot) =>
        (input.avoidRainOutdoor && s.isIndoor ? 100 : 0) +
        // 餐廳先挑確定有開的
        (isProperMeal(s) && openPeriodsOn(s, meta.weekday) ? 10 : 0) -
        (s.category === 'food' && CHAIN_RE.test(s.name) ? 40 : 0) -
        (usedStyles.has(s.style) ? REPEATED_STYLE_PENALTY : 0) +
        scoreSpotForFill(s, preferredTags, preferFreeSideSpots) * 3 +
        popularity(s) -
        near.reduce((sum, n) => sum + estimateLocalLeg(n, s, localTransport(input)).minutes, 0);
      return regionSpots
        .filter(
          (s) =>
            !usedIds.has(s.id) &&
            // 前幾天拿去當雨天備案的不再排進來
            !excludedBackupIds.has(s.id) &&
            !s.isActivity &&
            !s.closedDays.includes(meta.weekday) &&
            islandKey(s) === islandKey(near[0]) &&
            distanceKm(near[0], s) <= DAY_CLUSTER_RADIUS_KM &&
            allow(s),
        )
        .sort((a, b) => rank(b) - rank(a) || a.id.localeCompare(b.id))
        .slice(0, MAX_FILL_TRIES);
    };
    const accept = (spot: CuratedSpot, spotsOfDay: CuratedSpot[], next: typeof scheduled) => {
      usedIds.add(spot.id);
      excludedBackupIds.add(spot.id);
      bucket = spotsOfDay;
      scheduled = next;
    };

    // 到的時候沒開：先換成附近有開的同類，沒得換才拿掉；使用者自己指定的留著，由提醒告知
    for (const spot of bucket.filter((s) => !lockedIds.has(s.id))) {
      if (!scheduled.closedIds.includes(spot.id)) continue;
      const improves = (next: typeof scheduled) =>
        next.fits && next.closedIds.length < scheduled.closedIds.length;
      const isReplaced = nearbyUnused(
        [spot],
        (s) =>
          isProperMeal(s) === isProperMeal(spot) &&
          isMealSpot(s) === isMealSpot(spot) &&
          isNightMarket(s) === isNightMarket(spot),
      ).some((option) => {
        const swapped = bucket.map((s) => (s === spot ? option : s));
        const next = layOutToFit(swapped);
        if (!improves(next)) return false;
        accept(option, swapped, next);
        return true;
      });
      const remaining = bucket.filter((s) => s !== spot);
      if (isReplaced || remaining.length === 0) continue;
      const next = layOutToFit(remaining);
      if (!improves(next)) continue;
      bucket = remaining;
      scheduled = next;
    }

    // 趕船或趕回家、等不到晚餐的那天只留一頓正餐，另一頓換成附近的點心或景點；剛吃飽又吃一頓的也是
    const mealTimesOfDay = scheduled.stops.filter((s) => isProperMeal(s.spot)).map((s) => hhMmToMinutes(s.startTime));
    const isBackToBack = mealTimesOfDay.some((t, i) => i > 0 && t - mealTimesOfDay[i - 1] < MIN_MEAL_GAP_MIN);
    const surplus = bucket.filter(isProperMeal).slice(1).findLast((s) => !lockedIds.has(s.id));
    if ((scheduled.skipMealWaits || isBackToBack) && surplus) {
      const options = nearbyUnused([surplus], (s) => !isProperMeal(s) && !isNightMarket(s));
      for (const spot of [...options.filter(isMealSpot), ...options.filter((s) => !isMealSpot(s))]) {
        const swapped = bucket.map((s) => (s === surplus ? spot : s));
        const next = layOutToFit(swapped);
        if (!next.fits || next.closedIds.length > scheduled.closedIds.length) continue;
        accept(spot, swapped, next);
        break;
      }
    }

    // 沒指定比例或想多吃一點時，在路線附近補午餐和晚餐
    if ((input.foodBalance === undefined || input.foodBalance === 'more_food') && scheduled.stops.length > 0) {
      const { lunch, dinner } = input.mealTimes ?? DEFAULT_MEAL_TIMES;
      // 晚上逛夜市就是晚餐
      const isAround = (s: DayStop, mealTime: string) =>
        Math.abs(hhMmToMinutes(s.startTime) - hhMmToMinutes(mealTime)) <= MAX_MEAL_WAIT_MIN;
      const eatsAround = (stops: DayStop[], mealTime: string) =>
        stops.some(
          (s) => (isProperMeal(s.spot) || (mealTime === dinner && isNightMarket(s.spot))) && isAround(s, mealTime),
        );
      const addMeal = (mealTime: string, kept: CuratedSpot[]) => {
        const near = [
          scheduled.stops.findLast((s) => s.startTime <= mealTime),
          scheduled.stops.find((s) => s.startTime > mealTime),
        ].flatMap((s) => (s ? [s.spot] : []));
        const planned = [lunch, dinner].filter((t) => t === mealTime || eatsAround(scheduled.stops, t));
        // 先篩掉那個時間沒開的，不然試的幾家都是只賣中午的，晚餐就排不出來
        const isServing = (s: CuratedSpot) =>
          isProperMeal(s) && isOpenAt(s, hhMmToMinutes(mealTime), meta.weekday);
        return nearbyUnused(near, isServing).slice(0, MAX_MEAL_TRIES).some((meal) => {
          const spotsOfDay = [...kept, meal];
          const next = layOutToFit(spotsOfDay);
          const isBetter =
            next.fits &&
            (next.stops.at(-1)?.endTime ?? '') <= LATEST_DAY_END &&
            next.closedIds.length <= scheduled.closedIds.length &&
            planned.every((t) => eatsAround(next.stops, t));
          if (isBetter) accept(meal, spotsOfDay, next);
          return isBetter;
        });
      };
      // 已經有的那頓只留最接近另一個用餐時間的，下午三四點吃的換掉，不要變成一天三頓
      const withoutStrays = (mealTime: string) => {
        const other = mealTime === lunch ? dinner : lunch;
        const offBy = (s: DayStop) => Math.abs(hhMmToMinutes(s.startTime) - hhMmToMinutes(other));
        const meals = scheduled.stops.filter((s) => isProperMeal(s.spot)).sort((a, b) => offBy(a) - offBy(b));
        const strayIds = new Set(meals.slice(meals[0] && isAround(meals[0], other) ? 1 : 0).map((s) => s.spot.id));
        return bucket.filter((s) => !strayIds.has(s.id) || lockedIds.has(s.id));
      };
      if (!eatsAround(scheduled.stops, lunch)) {
        const kept = withoutStrays(lunch);
        if (!addMeal(lunch, kept) && kept.length > 2) {
          // 時間不夠時，少排一個景點也要留時間吃午餐
          kept.filter((s) => !lockedIds.has(s.id)).reverse().some((dropped) => addMeal(lunch, kept.filter((s) => s !== dropped)));
        }
      }
      if (!eatsAround(scheduled.stops, dinner)) addMeal(dinner, withoutStrays(dinner));
    }

    // 等晚餐或夜市的空檔太長，就在附近多排景點
    for (let extra = 0; extra < MAX_FILL_STOPS; extra++) {
      const idle = Math.max(0, ...scheduled.idle);
      const at = scheduled.idle.indexOf(idle);
      if (idle < (maxStopsPerDay === 3 || extra >= 2 ? LONG_FILL_GAP_MIN : MIN_FILL_GAP_MIN)) break;
      const before = scheduled.stops[at].spot;
      const after = scheduled.stops[at + 1].spot;
      const travel = (a: CuratedSpot, b: CuratedSpot) =>
        estimateLocalLeg(a, b, localTransport(input)).minutes;
      const options = nearbyUnused(
        [before, after],
        (s) =>
          !isMealSpot(s) &&
          !isNightMarket(s) &&
          // 沒什麼人去的地方不拿來填空檔，寧可留著休息
          popularity(s) >= MIN_FILL_POPULARITY &&
          travel(before, s) + s.stayMinutes + travel(s, after) <= idle + travel(before, after),
      );
      const filled = options.some((spot) => {
        const next = layOut([...bucket, spot], scheduled.skipMealWaits);
        const isOpen = next.closedIds.length <= scheduled.closedIds.length && !next.closedIds.includes(spot.id);
        if (!next.fits || !isOpen || Math.max(0, ...next.idle) >= idle) return false;
        accept(spot, [...bucket, spot], next);
        return true;
      });
      if (!filled) break;
    }
    prevLast = tonight ?? scheduled.stops[scheduled.stops.length - 1]?.spot ?? prevLast;

    const stops = scheduled.stops.map((stop) => {
      const backupSpot = pickRainBackupSpot(
        stop.spot,
        regionSpots,
        excludedBackupIds,
        meta.weekday,
        hhMmToMinutes(stop.startTime),
      );
      if (!backupSpot) return stop;
      excludedBackupIds.add(backupSpot.id);
      return { ...stop, backupSpot };
    });

    const legs = buildRoundtripLegs(
      input,
      stops,
      scheduled.legs,
      isFirstDay ? outboundTrip : undefined,
      isLastDay ? inboundTrip : undefined,
      arriveHubs,
      leaveHubs,
      outTrains(stops[0]?.spot),
      backTrains(stops[stops.length - 1]?.spot),
    );
    if (isFirstDay && transferIn && stops[0]) {
      const shuttle = estimateShuttleMinutes(arriveHubs, stops[0].spot, localTransport(input));
      const minutes = transferMinutes(stops[0].spot);
      const vehicle = rentedVehicle(input.preferredTransport);
      const arrivalTime = shiftHhMm(stops[0].startTime, -15 - shuttle, '10:00');
      const train = lastTrainArrivingBy(
        transferTrains(stops[0].spot).filter((t) => t.departureTime >= transferReadyAt),
        arrivalTime,
      );
      legs.unshift({
        mode: transferIn.mode,
        from: transferIn.from?.name ?? '前一個縣市',
        to: stops[0].spot.name,
        departureTime: shiftHhMm(arrivalTime, -minutes, '09:00'),
        arrivalTime,
        estimatedMinutes: minutes,
        source: transferIn.fareFound ? 'tdx_static' : 'distance_estimate',
        ...(train ? trainFields(train) : {}),
        groupTotalFareTwd: longHaulFuel(transferIn.mode, transferIn.estimatedMinutes, input.group) ?? transferIn.fareTwd,
        discountNotes: [
          train ? REGION_TRANSFER_TRAIN_NOTE : REGION_TRANSFER_NOTE,
          ...(!train && transferHubs.length > 0 ? [NO_DIRECT_TRAIN_NOTE] : []),
          ...(train && transferShuttle > 0 ? [`從前一晚附近到車站約 ${transferShuttle} 分鐘，要先抓進去`] : []),
          transferIn.fareFound
            ? '含同團優惠'
            : transferIn.mode in SELF_DRIVE
              ? DRIVE_COST_NOTE
              : '查不到票價，費用依距離估',
          ...shuttleNotes('到站後', shuttle),
          ...(vehicle && transferIn.mode !== vehicle
            ? [`出發前先還${vehicle === 'scooter' ? '機車' : '車'}，到了再租一台`]
            : []),
        ],
      });
    }

    return {
      dayIndex: (segment?.dayOffset ?? 0) + meta.dayIdx + 1,
      date: meta.dateStr,
      weekday: meta.weekday,
      isHolidayOrWeekend: meta.isHolidayOrWeekend,
      seaRisk: seaCondition,
      legs,
      stops,
      ...(scheduled.skipMealWaits ? { skipMealWaits: true } : {}),
      googleMapsRouteUrl: scheduled.googleMapsRouteUrl,
    };
  });
  // 跨縣市的每一段接起來後才補，住哪一晚才對得上
  return segment ? days : withLocalFares(days, input);
}

/** 一段一段各自排，再接起來；每段的第一天早上先移動到下一個縣市 */
function buildMultiRegionDays(
  input: TripInput,
  spots: CuratedSpot[],
  seaCondition: SeaRiskInput | undefined,
  holidays: HolidayMap | undefined,
  options: PlanScheduleOptions,
): DayPlan[] {
  const { journey } = calculateGroupTransportCost(input, options.advanceDays ?? 7);
  if (!journey) return [];
  const { segments, outbound, inbound, transfers, legFares } = journey;
  const days: DayPlan[] = [];
  segments.forEach(({ region, days: length }, i) => {
    const transfer = transfers[i - 1];
    const lastNight = stayOfDay(input, days.length);
    days.push(
      ...buildDayPlans(
        {
          ...input,
          destination: region,
          days: length,
          startDate: addDaysIsoSafe(input.startDate, days.length),
          route: undefined,
        },
        spots,
        seaCondition,
        holidays,
        {
          ...options,
          segment: {
            dayOffset: days.length,
            ...(i === 0 ? { outbound: { resolution: outbound, fareTwd: legFares[0] } } : {}),
            ...(i === segments.length - 1
              ? { inbound: { resolution: inbound, fareTwd: legFares[legFares.length - 1] } }
              : {}),
            ...(transfer
              ? {
                  transferIn: {
                    ...transfer,
                    fareTwd: legFares[i],
                    from: lastNight ? staySpot(lastNight) : days.flatMap((d) => d.stops).at(-1)?.spot,
                  },
                }
              : {}),
          },
        },
      ),
    );
  });
  return withLocalFares(days, input);
}

function buildRoundtripLegs(
  input: TripInput,
  scheduledStops: DayStop[],
  intraLegs: TransportLeg[],
  outboundTrip: { resolution: RoundtripTransportResolution; fareTwd: number } | undefined,
  inboundTrip: { resolution: RoundtripTransportResolution; fareTwd: number } | undefined,
  arriveHubs: ArrivalHub[],
  leaveHubs: ArrivalHub[],
  outTrains: Train[],
  backTrains: Train[],
): TransportLeg[] {
  const resolution = (outboundTrip ?? inboundTrip)?.resolution;
  if (!resolution) return [...intraLegs];
  const isFirstDay = outboundTrip !== undefined;
  const isLastDay = inboundTrip !== undefined;
  if (!resolution.fareFound && ORIGIN_COVERS[input.origin].includes(input.destination)) {
    return [...intraLegs];
  }
  // 有查到票價表時把全團優惠後交通費分到各段，加總對齊 budget.transportTwd 扣掉當地車資的部分；查無票價表時是估價，備註要寫明
  const fuel = longHaulFuel(resolution.mode, resolution.estimatedMinutes, input.group);
  const outFare = fuel ?? outboundTrip?.fareTwd ?? 0;
  const backFare = fuel ?? inboundTrip?.fareTwd ?? 0;
  const fareNote = resolution.fareFound
    ? '含同團優惠，已算進總花費'
    : fuel !== undefined
      ? DRIVE_COST_NOTE
      : '票價表無路線資料，車資用距離估計，已算進總花費';
  const sourceUrlField = resolution.sourceUrl
    ? { sourceUrl: resolution.sourceUrl }
    : {};

  const { outboundTimes, returnTimes } = resolution;
  const endPoint = resolution.arrivalPoint ?? input.destination;
  const result: TransportLeg[] = [];
  if (isFirstDay) {
    const shuttleIn = estimateShuttleMinutes(arriveHubs, scheduledStops[0]?.spot, localTransport(input));
    const outArrival =
      outboundTimes?.arrivalTime ??
      shiftHhMm(scheduledStops[0]?.startTime, -15 - shuttleIn, '08:45');
    const outDeparture =
      outboundTimes?.departureTime ??
      shiftHhMm(outArrival, -resolution.estimatedMinutes, '07:15');
    const train = lastTrainArrivingBy(
      outTrains.filter((t) => t.departureTime >= EARLIEST_DEPARTURE),
      outArrival,
    );
    const overnight = outboundTimes && outDeparture > outArrival ? ['前一晚出發的夜航船'] : [];
    result.push({
      mode: resolution.mode,
      from: resolution.originPoint,
      to: scheduledStops[0]?.spot.name ?? endPoint,
      departureTime: outDeparture,
      arrivalTime: outArrival,
      estimatedMinutes: resolution.estimatedMinutes,
      source: resolution.source,
      ...sourceUrlField,
      ...(train ? trainFields(train) : {}),
      groupTotalFareTwd: outFare,
      discountNotes: [
        train ? ROUNDTRIP_TRAIN_NOTE : ROUNDTRIP_LEG_NOTE,
        ...(!train && resolution.mode === 'tra' ? [NO_DIRECT_TRAIN_NOTE] : []),
        fareNote,
        ...(resolution.transferNote ? [resolution.transferNote] : []),
        ...(outboundTimes ? [FERRY_TIMETABLE_NOTE, ...overnight] : []),
        ...shuttleNotes('到站後', shuttleIn),
      ],
    });
  }

  result.push(...intraLegs);

  if (isLastDay) {
    const lastStop = scheduledStops[scheduledStops.length - 1];
    const shuttleOut = estimateShuttleMinutes(leaveHubs, lastStop?.spot, localTransport(input));
    const backDeparture =
      returnTimes?.departureTime ?? shiftHhMm(lastStop?.endTime, 15 + shuttleOut, '17:30');
    const train = firstTrainAfter(backTrains, backDeparture);
    const backArrival =
      returnTimes?.arrivalTime ??
      shiftHhMm(backDeparture, resolution.estimatedMinutes, '19:30');
    result.push({
      mode: resolution.mode,
      from: lastStop?.spot.name ?? endPoint,
      to: resolution.originPoint,
      departureTime: backDeparture,
      arrivalTime: backArrival,
      estimatedMinutes: resolution.estimatedMinutes,
      source: resolution.source,
      ...sourceUrlField,
      ...(train ? trainFields(train) : {}),
      groupTotalFareTwd: backFare,
      discountNotes: [
        train ? ROUNDTRIP_TRAIN_NOTE : ROUNDTRIP_LEG_NOTE,
        ...(!train && resolution.mode === 'tra' ? [NO_DIRECT_TRAIN_NOTE] : []),
        fareNote,
        ...(resolution.transferNote ? [resolution.transferNote] : []),
        ...(returnTimes ? [FERRY_TIMETABLE_NOTE] : []),
        ...shuttleNotes('回程上車前', shuttleOut),
      ],
    });
  }

  return result;
}

function addDaysIsoSafe(dateStr: string, offsetDays: number): string {
  const dt = toUtcDate(dateStr);
  dt.setUTCDate(dt.getUTCDate() + offsetDays);
  return formatUtcDate(dt);
}

