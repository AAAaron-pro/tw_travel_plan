import type {
  BudgetBreakdown,
  DayPlan,
  IdentityCostShare,
  IdentityKey,
  OriginRegion,
  RegionCode,
  TripInput,
} from '../schema/trip';
import promotionsData from '../data/static/promotions.json';
import routesData from '../data/static/routes.json';
import ferryFallbackData from '../data/static/ferry-fallback.json';
import { addDaysYmd } from './dateUtils';

export type HolidayItem = {
  date: string;
  name: string;
  isHoliday: boolean;
};

type OriginHubInfo = {
  label: string;
  hsrStation: string;
  traStation: string;
  airport: string;
  harbor: string;
};

const ORIGIN_HUBS = routesData.originHubs as Record<OriginRegion, OriginHubInfo>;
const HSR_FARES = routesData.hsrOneWayFullFareTwd as Record<OriginRegion, Record<string, number>>;
const TRA_FARES = routesData.traOneWayFullFareTwd as Record<OriginRegion, Record<string, number>>;
const AIR_FARES = routesData.domesticAirOneWayFullFareTwd as Record<string, Record<string, number>>;

// 1. 出發地與目的地交通樞紐配對
export function resolveTransitHubs(origin: OriginRegion, _destination: RegionCode): OriginHubInfo {
  return ORIGIN_HUBS[origin] ?? ORIGIN_HUBS.taipei_keelung;
}

// 2. 計算高鐵早鳥折價率（出發前 5~28 天）
export function getHsrEarlyBirdDiscount(daysInAdvance: number): number {
  if (daysInAdvance >= 28) return 0.65;
  if (daysInAdvance >= 8) return 0.8;
  if (daysInAdvance >= 5) return 0.9;
  return 1.0;
}

// 3. 愛心票與必要陪伴者名額上限純函式（每 1 位身障旅客最多 1 位陪伴者享半價）
export function calculateDisabledCompanionFares(
  disabledCount: number,
  companionCount: number,
  fullFareTwd: number
): { eligibleHalfFareCount: number; fullFareOverflowCount: number; totalFareTwd: number } {
  const safeDisabled = Math.max(0, disabledCount);
  const safeCompanion = Math.max(0, companionCount);
  const eligibleCompanions = Math.min(safeCompanion, safeDisabled);
  const overflowCompanions = Math.max(0, safeCompanion - eligibleCompanions);
  const eligibleHalfFareCount = safeDisabled + eligibleCompanions;
  const totalFareTwd =
    eligibleHalfFareCount * Math.round(fullFareTwd * 0.5) +
    overflowCompanions * Math.round(fullFareTwd);
  return {
    eligibleHalfFareCount,
    fullFareOverflowCount: overflowCompanions,
    totalFareTwd,
  };
}

// 4. 取得從出發地至目的地的單人成人全票雙程基準車／船／機票價
export function estimateAdultRoundTripTransportBase(input: TripInput): {
  hsrFullRoundTrip: number;
  traFullRoundTrip: number;
  airFullRoundTrip: number;
  ferryFullRoundTrip: number;
  localTransportPerPerson: number;
  isOffshoreAir: boolean;
  isOffshoreFerry: boolean;
} {
  const { origin, destination, days, preferredTransport, group } = input;
  const isFamilyFriendly = group.senior65Plus > 0 || group.infantUnder3 > 0;
  const totalPayingPersons = Math.max(
    1,
    group.adult + group.collegeStudent + group.senior65Plus + group.child3To12 + group.disabledWithCompanion
  );

  let hsrFullRoundTrip = 0;
  let traFullRoundTrip = 0;
  let airFullRoundTrip = 0;
  let ferryFullRoundTrip = 0;

  const isAirPreferred = preferredTransport.includes('domestic_air');
  const isFerryPreferred = preferredTransport.includes('ferry');

  if (destination === 'penghu' || destination === 'kinmen' || destination === 'matsu') {
    const airportCode =
      origin === 'taichung_changhua_nantou'
        ? 'RMQ'
        : origin === 'kaohsiung' || origin === 'pingtung' || origin === 'tainan'
        ? 'KHH'
        : origin === 'yilan_hualien_taitung'
        ? 'TTT'
        : 'TSA';

    if (isAirPreferred || !isFerryPreferred) {
      const airOneWay = AIR_FARES[destination]?.[airportCode] ?? 2200;
      airFullRoundTrip = airOneWay * 2;
      if (origin === 'tainan' && airportCode === 'KHH') {
        traFullRoundTrip += (TRA_FARES.tainan?.kaohsiung ?? 106) * 2;
      }
    } else {
      // 船運替代（澎湖走布袋港、馬祖走基隆港）
      const ferryRoute = ferryFallbackData.find((r) => r.region === destination);
      const ferryOneWay = ferryRoute?.ticketPriceAdultOneWayTwd ?? 1000;
      ferryFullRoundTrip = ferryOneWay * 2;
      if (destination === 'penghu') {
        hsrFullRoundTrip = (HSR_FARES[origin]?.chiayi ?? 0) * 2;
      }
    }
  } else if (destination === 'xiaoliuqiu') {
    // 非高屏出發，先搭高鐵或台鐵至左營／高雄再接駁東港
    if (origin !== 'kaohsiung' && origin !== 'pingtung') {
      if (preferredTransport.includes('hsr')) {
        hsrFullRoundTrip = (HSR_FARES[origin]?.kaohsiung ?? 1490) * 2;
      } else {
        traFullRoundTrip = (TRA_FARES[origin]?.kaohsiung ?? 720) * 2;
      }
    }
    const xlqFerry = ferryFallbackData.find((r) => r.routeId === 'donggang-xiaoliuqiu-private');
    ferryFullRoundTrip = (xlqFerry?.ticketPriceAdultOneWayTwd ?? 230) * 2 + 200; // 含東港接駁
  } else if (destination === 'green_island' || destination === 'orchid_island') {
    if (origin !== 'yilan_hualien_taitung') {
      traFullRoundTrip = (TRA_FARES[origin]?.hualien_taitung ?? 783) * 2;
    }
    const islandFerry = ferryFallbackData.find((r) => r.region === destination);
    if (isAirPreferred && !isFerryPreferred) {
      airFullRoundTrip = (AIR_FARES[destination]?.TTT ?? 1200) * 2;
    } else {
      ferryFullRoundTrip = (islandFerry?.ticketPriceAdultOneWayTwd ?? 560) * 2;
    }
  } else if (destination === 'tainan') {
    if (origin !== 'tainan') {
      if (preferredTransport.includes('hsr') && (HSR_FARES[origin]?.tainan ?? 0) > 0) {
        hsrFullRoundTrip = (HSR_FARES[origin]?.tainan ?? 650) * 2;
        traFullRoundTrip = 60; // 沙崙線接駁
      } else {
        traFullRoundTrip = (TRA_FARES[origin]?.tainan ?? 363) * 2;
      }
    }
  } else if (destination === 'hualien_taitung') {
    if (origin !== 'yilan_hualien_taitung') {
      traFullRoundTrip = (TRA_FARES[origin]?.hualien_taitung ?? 783) * 2;
    }
  } else if (destination === 'taipei') {
    if (origin !== 'taipei_keelung') {
      if (preferredTransport.includes('hsr') && (HSR_FARES[origin]?.taipei ?? 0) > 0) {
        hsrFullRoundTrip = (HSR_FARES[origin]?.taipei ?? 700) * 2;
      } else {
        traFullRoundTrip = (TRA_FARES[origin]?.taipei ?? 375) * 2;
      }
    }
  }

  // 島內／市區當地移動（長輩幼兒時避開全島機車改用汽車或好行）
  let localDailyGroupCost = 0;
  if (preferredTransport.includes('rental_car') || (isFamilyFriendly && preferredTransport.includes('scooter'))) {
    localDailyGroupCost = promotionsData.localTransport.rentalCarPerDayTwd;
  } else if (preferredTransport.includes('scooter')) {
    const bikes = Math.max(1, Math.ceil(totalPayingPersons / 2));
    localDailyGroupCost = bikes * promotionsData.localTransport.scooterPerDayTwd;
  } else if (preferredTransport.includes('taiwan_tourist_shuttle')) {
    localDailyGroupCost = totalPayingPersons * promotionsData.localTransport.taiwanTouristShuttleDayPassTwd;
  } else {
    localDailyGroupCost = totalPayingPersons * promotionsData.localTransport.youbikePerDayTwd;
  }

  const localTransportPerPerson = Math.round((localDailyGroupCost * days) / totalPayingPersons);

  return {
    hsrFullRoundTrip,
    traFullRoundTrip,
    airFullRoundTrip,
    ferryFullRoundTrip,
    localTransportPerPerson,
    isOffshoreAir: airFullRoundTrip > 0,
    isOffshoreFerry: ferryFullRoundTrip > 0,
  };
}

// 5. 住宿平假日／連假加權計算與「挪移平日」省錢提示
export function calculateLodgingCost(
  startDateStr: string,
  days: number,
  tier: TripInput['lodgingTier'],
  roomCount: number,
  holidays: HolidayItem[]
): {
  totalLodgingTwd: number;
  weekdayShiftSavingHint?: BudgetBreakdown['weekdayShiftSavingHint'];
} {
  const basePrice = promotionsData.lodging.basePricePerRoom[tier] || 0;
  if (basePrice === 0 || roomCount <= 0 || days <= 1) {
    return { totalLodgingTwd: 0 };
  }

  const nights = days - 1;
  const holidaySet = new Set(holidays.filter((h) => h.isHoliday).map((h) => h.date));

  const computeStayTotal = (startYmd: string) => {
    let total = 0;
    let surgeNights = 0;
    for (let i = 0; i < nights; i++) {
      const { date, weekday } = addDaysYmd(startYmd, i);
      let multiplier = 1.0;
      if (holidaySet.has(date)) {
        multiplier = promotionsData.lodging.holidayMultiplier;
        surgeNights++;
      } else if (weekday === 5 || weekday === 6) {
        multiplier = promotionsData.lodging.weekendMultiplier;
        surgeNights++;
      }
      total += Math.round(basePrice * multiplier * roomCount);
    }
    return { total, surgeNights };
  };

  const original = computeStayTotal(startDateStr);
  let weekdayShiftSavingHint: BudgetBreakdown['weekdayShiftSavingHint'];

  if (original.surgeNights >= 1) {
    // 比較往前 1~2 天或延後至週一的平日省錢幅度，挑省最多且 >= 600 元的提案
    const candidateOffsets = [-1, -2, 1, 2];
    let bestSave = 0;
    let bestDate = '';

    for (const offset of candidateOffsets) {
      const candidateStart = addDaysYmd(startDateStr, offset).date;
      const alt = computeStayTotal(candidateStart);
      const save = original.total - alt.total;
      if (save > bestSave) {
        bestSave = save;
        bestDate = candidateStart;
      }
    }

    if (bestSave >= 600 && bestDate) {
      weekdayShiftSavingHint = {
        suggestedStartDate: bestDate,
        estimatedSaveTwd: bestSave,
        reason: `改為 ${bestDate} 出發以避開週五六／連假房價尖峰，${roomCount} 間房估計可省 NT$ ${bestSave.toLocaleString('zh-TW')}。`,
      };
    }
  }

  return {
    totalLodgingTwd: original.total,
    weekdayShiftSavingHint,
  };
}

// 6. 計算同團混搭身分優惠、Taiwan PASS / TPASS 比價與 AA 分帳明細
export function calculateBudgetAndSplits(
  input: TripInput,
  holidays: HolidayItem[],
  daysInAdvance = 14,
  customDays?: DayPlan[]
): BudgetBreakdown {
  const { group, lodgingTier, roomCount = 1, days, startDate, budgetPerPersonTwd, passes } = input;

  const payingCount =
    group.adult +
    group.collegeStudent +
    group.senior65Plus +
    group.child3To12 +
    group.disabledWithCompanion;
  const totalTravelers = Math.max(1, payingCount + group.infantUnder3);
  const bedOccupants = Math.max(1, payingCount);

  const fares = estimateAdultRoundTripTransportBase(input);
  const hsrEarlyBird = getHsrEarlyBirdDiscount(daysInAdvance);

  const { totalLodgingTwd, weekdayShiftSavingHint } = calculateLodgingCost(
    startDate,
    days,
    lodgingTier,
    roomCount,
    holidays
  );
  const lodgingPerBedOccupant = Math.round(totalLodgingTwd / bedOccupants);

  // 若已有排程好的 DayPlan，直接從每日景點費用與餐飲基數計算活動飲食費
  let groupActivityCostFromStops = 0;
  if (customDays && customDays.length > 0) {
    customDays.forEach((day) => {
      day.stops.forEach((stop) => {
        groupActivityCostFromStops += stop.spot.estimatedCostTwd * bedOccupants;
      });
    });
  } else {
    groupActivityCostFromStops = days * 250 * bedOccupants;
  }
  const baseMealPerDay = 450;
  const activityPerBedOccupant = Math.round(
    groupActivityCostFromStops / bedOccupants + days * baseMealPerDay
  );

  // 離島國內線回程免徵 5% 營業稅 -> 雙程平均約 * 0.975
  const airReturnTaxFreeFactor = fares.isOffshoreAir ? 0.975 : 1.0;

  // TPASS 適用區域檢查
  const hasMatchingTpass =
    (passes.tpassRegion === 'north' && input.destination === 'taipei') ||
    (passes.tpassRegion === 'south' &&
      (input.destination === 'tainan' || input.destination === 'xiaoliuqiu')) ||
    (passes.tpassRegion === 'east' && input.destination === 'hualien_taitung');

  const fullAdultTransport =
    fares.hsrFullRoundTrip +
    fares.traFullRoundTrip +
    fares.airFullRoundTrip +
    fares.ferryFullRoundTrip +
    fares.localTransportPerPerson;

  const identities: IdentityKey[] = [
    'adult',
    'collegeStudent',
    'senior65Plus',
    'child3To12',
    'infantUnder3',
    'disabledWithCompanion',
  ];

  const perIdentitySplit: IdentityCostShare[] = [];
  let totalOriginalTwd = 0;
  let totalTransportTwd = 0;
  let totalLodgingSumTwd = 0;
  let totalActivitySumTwd = 0;

  for (const idKey of identities) {
    const count = group[idKey];
    if (count <= 0) continue;

    let hsrCost = fares.hsrFullRoundTrip;
    let traCost = fares.traFullRoundTrip;
    let airCost = Math.round(fares.airFullRoundTrip * airReturnTaxFreeFactor);
    let ferryCost = fares.ferryFullRoundTrip;
    let localCost = fares.localTransportPerPerson;
    const appliedDiscounts: string[] = [];

    if (fares.isOffshoreAir) {
      appliedDiscounts.push('離島回程機票免 5% 營業稅');
    }

    if (idKey === 'adult') {
      if (fares.hsrFullRoundTrip > 0 && hsrEarlyBird < 1.0) {
        hsrCost = Math.round(fares.hsrFullRoundTrip * hsrEarlyBird);
        appliedDiscounts.push(`高鐵早鳥 ${Math.round(hsrEarlyBird * 100)} 折`);
      }
      if (group.offshoreResident) {
        if (airCost > 0) {
          airCost = Math.round(airCost * promotionsData.offshore.residentAirDiscount);
          appliedDiscounts.push('離島住民機票 7 折');
        }
        if (ferryCost > 0) {
          ferryCost = Math.round(ferryCost * promotionsData.offshore.residentFerryDiscount);
          appliedDiscounts.push('離島住民船票半價');
        }
      }
    } else if (idKey === 'collegeStudent') {
      if (fares.hsrFullRoundTrip > 0) {
        // 大學生 75 折 vs 早鳥擇優
        const studentRate = Math.min(0.75, hsrEarlyBird);
        hsrCost = Math.round(fares.hsrFullRoundTrip * studentRate);
        appliedDiscounts.push(
          studentRate < 0.75
            ? `高鐵早鳥 ${Math.round(studentRate * 100)} 折（優於大專生 75 折）`
            : '高鐵大專生 75 折指定車次優惠'
        );
      }
      if (fares.isOffshoreAir && group.offshoreResident) {
        airCost = Math.round(airCost * 0.7);
        appliedDiscounts.push('離島住民機票 7 折');
      }
    } else if (idKey === 'senior65Plus') {
      hsrCost = Math.round(fares.hsrFullRoundTrip * 0.5);
      traCost = Math.round(fares.traFullRoundTrip * 0.5);
      airCost = Math.round(airCost * 0.5);
      ferryCost = Math.round(ferryCost * 0.5);
      appliedDiscounts.push('65 歲敬老半價優待');
      if (passes.seniorCardCounty) {
        localCost = Math.max(0, localCost - 150);
        appliedDiscounts.push(`${passes.seniorCardCounty}敬老卡點數折抵`);
      }
    } else if (idKey === 'child3To12') {
      hsrCost = Math.round(fares.hsrFullRoundTrip * 0.5);
      traCost = Math.round(fares.traFullRoundTrip * 0.5);
      airCost = Math.round(airCost * promotionsData.offshore.airChildDiscount);
      ferryCost = Math.round(ferryCost * promotionsData.offshore.ferryChildDiscount);
      appliedDiscounts.push('3–12 歲孩童優待（雙鐵／船 5 折、國內機 75 折）');
    } else if (idKey === 'infantUnder3') {
      hsrCost = 0;
      traCost = 0;
      airCost = Math.round(fares.airFullRoundTrip * 0.1);
      ferryCost = Math.round(fares.ferryFullRoundTrip * promotionsData.offshore.ferryInfantInsuranceRate);
      localCost = 0;
      appliedDiscounts.push('未滿 3 歲雙鐵免票／機船 1 成保險票');
    } else if (idKey === 'disabledWithCompanion') {
      // 依愛心 1+1 半價計算：若同時含 2 人以上，以奇數對為準最多每組 1+1 半價
      const pairResult = calculateDisabledCompanionFares(
        Math.ceil(count / 2),
        Math.floor(count / 2),
        fares.hsrFullRoundTrip + fares.traFullRoundTrip + airCost + ferryCost
      );
      const avgLongDist = Math.round(pairResult.totalFareTwd / count);
      hsrCost = avgLongDist;
      traCost = 0;
      airCost = 0;
      ferryCost = 0;
      appliedDiscounts.push('愛心票與必要陪伴者（1+1 上限）半價優待');
    }

    // Taiwan PASS 台鐵版比價（若台鐵來回 + 當地台灣好行總和 > NT$ 2,500）
    if (
      idKey === 'adult' &&
      traCost + localCost > promotionsData.tra.taiwanPassTraPriceTwd &&
      fares.traFullRoundTrip > 0
    ) {
      traCost = promotionsData.tra.taiwanPassTraPriceTwd;
      localCost = 0;
      appliedDiscounts.push('改用 Taiwan PASS 台鐵版套票更划算');
    }

    if (hasMatchingTpass && idKey !== 'infantUnder3') {
      localCost = 0;
      appliedDiscounts.push('已持有對應區域 TPASS 通勤月票折抵區間公車／捷運');
    }

    const transportPerPerson = hsrCost + traCost + airCost + ferryCost + localCost;
    const personalLodging = idKey === 'infantUnder3' ? 0 : lodgingPerBedOccupant;
    const personalActivity =
      idKey === 'infantUnder3'
        ? 0
        : idKey === 'senior65Plus' || idKey === 'child3To12'
        ? Math.max(0, activityPerBedOccupant - 150) // 博物館長輩／兒童門票減免估算
        : activityPerBedOccupant;

    const totalPerPerson = transportPerPerson + personalLodging + personalActivity;

    perIdentitySplit.push({
      identity: idKey,
      count,
      transportPerPersonTwd: transportPerPerson,
      lodgingPerPersonTwd: personalLodging,
      activityPerPersonTwd: personalActivity,
      totalPerPersonTwd: totalPerPerson,
      appliedDiscounts,
    });

    totalTransportTwd += transportPerPerson * count;
    totalLodgingSumTwd += personalLodging * count;
    totalActivitySumTwd += personalActivity * count;
    totalOriginalTwd += (fullAdultTransport + personalLodging + activityPerBedOccupant) * count;
  }

  const discountedTotalTwd = totalTransportTwd + totalLodgingSumTwd + totalActivitySumTwd;
  const savedTotalTwd = Math.max(0, totalOriginalTwd - discountedTotalTwd);
  const maxAllowedBudget = budgetPerPersonTwd * totalTravelers;
  const isOverBudget = discountedTotalTwd > maxAllowedBudget;

  return {
    originalTotalTwd: Math.max(totalOriginalTwd, discountedTotalTwd),
    discountedTotalTwd,
    savedTotalTwd,
    transportTwd: totalTransportTwd,
    lodgingTwd: totalLodgingSumTwd,
    activityAndFoodTwd: totalActivitySumTwd,
    isOverBudget,
    weekdayShiftSavingHint,
    perIdentitySplit,
  };
}
