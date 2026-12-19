import {
  countTravelers,
  type BudgetTradeoffOption,
  type BudgetTradeoffProposal,
  type CuratedSpot,  type TripInput,
} from '../schema/trip';
import { calculateBudgetAndSplits, type HolidayMap } from './pricing';

export type { BudgetTradeoffOption, BudgetTradeoffProposal };

function countPayingTravelers(group: TripInput["group"]): number {
  const total = Math.max(1, countTravelers(group));
  const g = group as Record<string, unknown>;
  const infants = Math.max(0, Number(g?.infantUnder3 ?? g?.infants ?? 0));
  return Math.max(1, total - infants);
}

type IdentityShareItem = {
  identity: string;
  count: number;
  transportPerPersonTwd: number;
  lodgingPerPersonTwd: number;
  activityPerPersonTwd: number;
  totalPerPersonTwd: number;
  appliedDiscounts: string[];
};

function addMustVisitToSplit<T extends IdentityShareItem[]>(
  split: T,
  perPersonAdd: number,
  targetTotalTwd?: number,
): T {
  const mapped = perPersonAdd <= 0
    ? split.map((item) => ({ ...item }))
    : split.map((item) => {
        if (item.identity === "infantUnder3") return { ...item };
        return {
          ...item,
          activityPerPersonTwd: item.activityPerPersonTwd + perPersonAdd,
          totalPerPersonTwd: item.totalPerPersonTwd + perPersonAdd,
        };
      });

  if (typeof targetTotalTwd === "number") {
    const splitSum = mapped.reduce((sum, item) => sum + item.count * item.totalPerPersonTwd, 0);
    const diff = Math.round(targetTotalTwd - splitSum);
    if (diff !== 0) {
      const idx = mapped.findIndex((item) => item.identity === "adult" && item.count > 0);
      const fallbackIdx = idx >= 0
        ? idx
        : mapped.findIndex((item) => item.identity !== "infantUnder3" && item.count > 0);
      if (fallbackIdx >= 0) {
        const target = mapped[fallbackIdx];
        const perUnitDelta = Math.trunc(diff / target.count);
        const remainder = diff - perUnitDelta * target.count;
        mapped[fallbackIdx] = {
          ...target,
          totalPerPersonTwd: target.totalPerPersonTwd + perUnitDelta + remainder,
        };
      }
    }
  }
  return mapped as T;
}
export function proposeBudgetTradeoffs(
  input: TripInput,
  mustVisitSpots: CuratedSpot[] = [],
  holidays?: HolidayMap,
  advanceDays = 7,
): BudgetTradeoffProposal {
  const lockedMustVisits = mustVisitSpots.slice(0, 3);
  const travelers = Math.max(1, countTravelers(input.group));
  const mustVisitPerPersonTwd = lockedMustVisits.reduce(
    (sum, spot) => sum + Math.max(0, Math.round(spot.estimatedCostTwd)),
    0,
  );
  const payingTravelers = countPayingTravelers(input.group);
  const mustVisitCostTwd = mustVisitPerPersonTwd * payingTravelers;
  const baselineBudget = calculateBudgetAndSplits(input, holidays, advanceDays);
  const currentProjectedTotalTwd = baselineBudget.discountedTotalTwd + mustVisitCostTwd;
  const budgetTotalTwd = input.budgetPerPersonTwd * travelers;

  const floorBudget = calculateBudgetAndSplits(
    {
      ...input,
      lodgingTier: input.lodgingTier === 'none' ? 'none' : 'budget',
    },
    holidays,
    advanceDays,
  );
  const minimumFeasibleTotalTwd = floorBudget.discountedTotalTwd + mustVisitCostTwd;
  const belowPhysicalFloor = budgetTotalTwd > 0 && minimumFeasibleTotalTwd > budgetTotalTwd;
  const isOverBudget = budgetTotalTwd > 0 && currentProjectedTotalTwd > budgetTotalTwd;

  if (!isOverBudget) {
    return {
      isOverBudget: false,
      currentProjectedTotalTwd,
      budgetTotalTwd,
      minimumFeasibleTotalTwd,
      belowPhysicalFloor: false,
      options: [],
    };
  }

  const keptMustVisitIds = lockedMustVisits.map((s) => s.id);
  const options: BudgetTradeoffOption[] = [];

  // 方案 A：住宿降為平價並搭配免費／銅板順路點
  if (input.lodgingTier !== 'budget' && input.lodgingTier !== 'none') {
    const budgetLodgingCalc = calculateBudgetAndSplits(
      { ...input, lodgingTier: 'budget' },
      holidays,
      advanceDays,
    );
    const projectedTotalTwd = budgetLodgingCalc.discountedTotalTwd + mustVisitCostTwd;
    const savedTotalTwd = currentProjectedTotalTwd - projectedTotalTwd;
    if (savedTotalTwd > 0) {
      options.push({
        optionId: 'opt-budget-lodging-free-spots',
        title: '改住平價民宿＋空檔排免費／銅板順路點',
        summary: `保留 ${keptMustVisitIds.length} 個必去點，住宿改平價並搭免費或銅板點，預估總計 NT$${projectedTotalTwd.toLocaleString()}（省 NT$${savedTotalTwd.toLocaleString()}）`,
        projectedTotalTwd,
        savedTotalTwd,
        projectedPerIdentity: addMustVisitToSplit(budgetLodgingCalc.perIdentitySplit, mustVisitPerPersonTwd, projectedTotalTwd),
        fitsBudget: projectedTotalTwd <= budgetTotalTwd,
        keptMustVisitIds,
        patch: {
          lodgingTier: 'budget',
          preferFreeSideSpots: true,
        },
      });
    }
  }

  // 方案 B：調整較平價交通運具（例如高鐵改台鐵）
  if (input.preferredTransport.includes('hsr') && !input.preferredTransport.includes('tra')) {
    const trainCalc = calculateBudgetAndSplits(
      { ...input, preferredTransport: ['tra'] },
      holidays,
      advanceDays,
    );
    const projectedTotalTwd = trainCalc.discountedTotalTwd + mustVisitCostTwd;
    const savedTotalTwd = currentProjectedTotalTwd - projectedTotalTwd;
    if (savedTotalTwd > 0) {
      options.push({
        optionId: 'opt-switch-train',
        title: '調整長途交通為較平價運具（台鐵／客運）',
        summary: `維持原住宿等級與必去點，改搭較平價運具，預估總計 NT$${projectedTotalTwd.toLocaleString()}（省 NT$${savedTotalTwd.toLocaleString()}）`,
        projectedTotalTwd,
        savedTotalTwd,
        projectedPerIdentity: addMustVisitToSplit(trainCalc.perIdentitySplit, mustVisitPerPersonTwd, projectedTotalTwd),
        fitsBudget: projectedTotalTwd <= budgetTotalTwd,
        keptMustVisitIds,
        patch: {
          preferredTransport: ['tra'],
        },
      });
    }
  }

  // 方案 C：若目前有平日省錢建議，實際重算改期後總價
  if (
    baselineBudget.weekdayShiftSavingHint &&
    baselineBudget.weekdayShiftSavingHint.estimatedSaveTwd > 0
  ) {
    const hint = baselineBudget.weekdayShiftSavingHint;
    const shiftedCalc = calculateBudgetAndSplits(
      { ...input, startDate: hint.suggestedStartDate },
      holidays,
      advanceDays,
    );
    const projectedTotalTwd = shiftedCalc.discountedTotalTwd + mustVisitCostTwd;
    const savedTotalTwd = currentProjectedTotalTwd - projectedTotalTwd;
    if (savedTotalTwd > 0) {
      options.push({
        optionId: 'opt-shift-weekday',
        title: `改從 ${hint.suggestedStartDate} 出發避開假日高房價`,
        summary: `${hint.reason}，保住所有必去點，預估總計 NT$${projectedTotalTwd.toLocaleString()}`,
        projectedTotalTwd,
        savedTotalTwd,
        projectedPerIdentity: addMustVisitToSplit(shiftedCalc.perIdentitySplit, mustVisitPerPersonTwd, projectedTotalTwd),
        fitsBudget: projectedTotalTwd <= budgetTotalTwd,
        keptMustVisitIds,
        patch: {
          startDate: hint.suggestedStartDate,
        },
      });
    }
  }

  return {
    isOverBudget: true,
    currentProjectedTotalTwd,
    budgetTotalTwd,
    minimumFeasibleTotalTwd,
    belowPhysicalFloor,
    options: options.slice(0, 3),
  };
}
