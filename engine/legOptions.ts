import { countTravelers, type CuratedSpot, type RegionCode, type TransportLeg, type TripInput } from '../schema/trip';
import { distanceKm, ROAD_DETOUR_FACTOR, WALK_NOTE } from './planner';

export type LegOptionKind = 'walk' | 'youbike' | 'transit' | 'taxi';
export interface LegOption {
  kind: LegOptionKind;
  minutes: number;
  /** 全團大約花費；走路是 0 */
  groupFareTwd: number;
}
export interface LegAdvice {
  /** 建議換掉排定的方式時才有 */
  switchTo?: LegOption;
  reason: string;
  alternatives: LegOption[];
}

export const METRO_REGIONS: ReadonlySet<RegionCode> = new Set(['taipei', 'new_taipei', 'taoyuan', 'taichung', 'kaohsiung']);
const YOUBIKE_REGIONS: ReadonlySet<RegionCode> = new Set([
  ...METRO_REGIONS, 'hsinchu', 'miaoli', 'chiayi', 'tainan', 'pingtung',
]);
// 小島上叫不到計程車，都是租機車或電動車
const NO_TAXI_REGIONS: ReadonlySet<RegionCode> = new Set(['xiaoliuqiu', 'green_island', 'orchid_island']);

const WALK_MAX_KM = 1.5;
const YOUBIKE_MAX_KM = 4;
const TAXI_SEATS = 4;
// 各縣市日間費率相近，用台北估：起跳 85 元含 1.25 公里，之後每公里 25 元
const TAXI_BASE = { fare: 85, km: 1.25, perKm: 25 };
const WORTH_MINUTES = 10;
const WORTH_PER_PERSON = 100;

const nearest5 = (minutes: number) => Math.max(5, Math.round(minutes / 5) * 5);

/** 兩站之間還能怎麼去、建議哪一種；時間和車資都用距離估計 */
export function adviseLeg(
  leg: TransportLeg,
  from: CuratedSpot,
  to: CuratedSpot,
  group: TripInput['group'],
): LegAdvice {
  if (leg.discountNotes.includes(WALK_NOTE)) return { reason: '很近，走路最快', alternatives: [] };

  const roadKm = distanceKm(from, to) * ROAD_DETOUR_FACTOR;
  const people = countTravelers(group);
  const walk: LegOption = { kind: 'walk', minutes: nearest5((roadKm / 4.5) * 60), groupFareTwd: 0 };
  const canWalk = roadKm <= WALK_MAX_KM;

  // 有車就跟著車走，叫計程車或騎 YouBike 還得回來牽車
  if (leg.mode === 'rental_car' || leg.mode === 'scooter') {
    return {
      reason: canWalk ? '不遠，車位難找時可以停著走過去' : '跟著自己的車走最方便',
      alternatives: canWalk ? [walk] : [],
    };
  }

  const cars = Math.ceil(people / TAXI_SEATS);
  const taxiFare = TAXI_BASE.fare + Math.max(0, roadKm - TAXI_BASE.km) * TAXI_BASE.perKm;
  const taxi: LegOption = {
    kind: 'taxi',
    minutes: nearest5(5 + (roadKm / 35) * 60),
    groupFareTwd: Math.round((taxiFare * cars) / 10) * 10,
  };
  // YouBike 要自己騎得動，有小孩、長輩或行動不便的同伴就不列
  const canRide = group.child3To12 + group.infantUnder3 + group.senior65Plus + group.disabled === 0;
  const youbike: LegOption = {
    kind: 'youbike',
    minutes: nearest5(3 + (roadKm / 12) * 60),
    groupFareTwd: people * 10,
  };

  const alternatives = [
    ...(canWalk ? [walk] : []),
    ...(canRide && leg.mode !== 'youbike' && roadKm <= YOUBIKE_MAX_KM && YOUBIKE_REGIONS.has(from.region) ? [youbike] : []),
    ...(NO_TAXI_REGIONS.has(from.region) ? [] : [taxi]),
  ];

  if (canWalk && walk.minutes <= leg.estimatedMinutes + 5) {
    return { switchTo: walk, reason: '跟等車差不多久，走過去還不用花錢', alternatives };
  }
  const savedMinutes = leg.estimatedMinutes - taxi.minutes;
  const taxiEach = Math.round(taxi.groupFareTwd / people);
  if (alternatives.includes(taxi) && savedMinutes >= WORTH_MINUTES && taxiEach <= WORTH_PER_PERSON) {
    return { switchTo: taxi, reason: `快約 ${savedMinutes} 分，平均每人約 NT$ ${taxiEach}`, alternatives };
  }
  return { reason: leg.mode === 'youbike' ? '短程騎車最快' : '最省錢，趕時間再叫車', alternatives };
}
