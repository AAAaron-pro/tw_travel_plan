function extractAirportCode(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const m = raw.match(/\(([A-Z]{3})\)/);
  return m ? m[1] : raw.trim();
}

import {
  countTravelers,
  type BudgetBreakdown,
  type IdentityCostShare,
  type IdentityKey,
  type LodgingTier,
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

import curatedRoutes from '../data/curated/routes.json';

type RouteFareTable = Record<string, Record<string, number | undefined> | undefined>;

function resolveCuratedRoundTripTransportBase(
  origin: string,
  destination: string,
  preferredTransport: readonly string[],
  fallbackBase: number,
): number {
  const airTable = curatedRoutes.domesticAirOneWayFullFareTwd as RouteFareTable;
  const originHubs = curatedRoutes.originHubs as Record<string, { airport?: string } | undefined>;
  const hsrTable = curatedRoutes.hsrOneWayFullFareTwd as RouteFareTable;
  const traTable = curatedRoutes.traOneWayFullFareTwd as RouteFareTable;

  for (const mode of preferredTransport) {
    if (mode === 'domestic_air') {
      const hubEntry = originHubs[origin] as { airport?: string; airportCode?: string } | undefined;
      const airport = hubEntry?.airportCode ?? extractAirportCode(hubEntry?.airport);
      const oneWay =
        (airport ? airTable[destination]?.[airport] : undefined) ??
        airTable[origin]?.[destination];
      if (typeof oneWay === 'number' && oneWay > 0) return oneWay * 2;
    }
    if (mode === 'hsr') {
      const oneWay = hsrTable[origin]?.[destination];
      if (typeof oneWay === 'number' && oneWay > 0) return oneWay * 2;
    }
    if (mode === 'tra') {
      const oneWay = traTable[origin]?.[destination];
      if (typeof oneWay === 'number' && oneWay > 0) return oneWay * 2;
    }
  }
  return fallbackBase;
}


export function calculateBudgetAndSplits(
  input: TripInput,
  holidays?: HolidayMap,
  advanceDays = 7,
): BudgetBreakdown {
  const totalTravelers = Math.max(1, countTravelers(input.group));
  const roomCount = input.roomCount ?? Math.max(1, Math.ceil(totalTravelers / 2));

  const isOffshore =
    input.destination === 'penghu' ||
    input.destination === 'xiaoliuqiu' ||
    input.destination === 'kinmen' ||
    input.destination === 'matsu' ||
    input.destination === 'green_island' ||
    input.destination === 'orchid_island';

  const baseTransportPerPerson = resolveCuratedRoundTripTransportBase(input.origin, input.destination, input.preferredTransport, isOffshore ? 2400 : 1200);
  const canApplyHsrEarlyBird =
    !isOffshore && input.preferredTransport.includes('hsr');
  const earlyBirdFactor = canApplyHsrEarlyBird
    ? getHsrEarlyBirdDiscount(advanceDays)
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

  const lodgingInfo = calculateLodgingCost(
    input.startDate,
    input.days,
    input.lodgingTier,
    roomCount,
    holidays,
  );

  // 3 歲以下嬰兒不計入付費活動人數，避免未分攤金額流入尾差
  const payingActivityTravelers = Math.max(
    0,
    totalTravelers - input.group.infantUnder3,
  );
  const activityPerPayingPerson = input.days * 900;
  const originalActivityTotal = payingActivityTravelers * activityPerPayingPerson;
  const discountedActivityTotal = Math.round(originalActivityTotal * 0.95);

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
      discounts.push(`高鐵早鳥 ${formatDiscountLabel(effectiveEarlyBird)}`);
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
      key === 'infantUnder3' || payingActivityTravelers === 0
        ? 0
        : Math.round(discountedActivityTotal / payingActivityTravelers);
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
