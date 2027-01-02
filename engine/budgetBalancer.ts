import {
  countTravelers,
  type BudgetTradeoffOption,
  type BudgetTradeoffProposal,
  type CuratedSpot,
  type IdentityKey,
  type TripInput,
} from '../schema/trip';
import { calculateActivityCost, calculateBudgetAndSplits, type HolidayMap } from './pricing';
import type { tripActivityCosts } from './planner';

export type { BudgetTradeoffOption, BudgetTradeoffProposal };

function countPayingTravelers(group: TripInput["group"]): number {
  const total = Math.max(1, countTravelers(group));
  const g = group as Record<string, unknown>;
  const infants = Math.max(0, Number(g?.infantUnder3 ?? g?.infants ?? 0));
  return Math.max(1, total - infants);
}

type IdentityShareItem = {
  identity: IdentityKey;
  count: number;
  transportPerPersonTwd: number;
  lodgingPerPersonTwd: number;
  activityPerPersonTwd: number;
  totalPerPersonTwd: number;
  appliedDiscounts: string[];
};

function applyDeltaToShare<T extends IdentityShareItem>(
  item: T,
  delta: number,
  note?: string,
): T | null {
  if (delta === 0) {
    return note
      ? { ...item, appliedDiscounts: [...item.appliedDiscounts, note] }
      : { ...item };
  }
  const fields = ['lodgingPerPersonTwd', 'activityPerPersonTwd', 'transportPerPersonTwd'] as const;
  for (const field of fields) {
    if (item[field] + delta >= 0) {
      return {
        ...item,
        [field]: item[field] + delta,
        totalPerPersonTwd: item.totalPerPersonTwd + delta,
        appliedDiscounts: note ? [...item.appliedDiscounts, note] : item.appliedDiscounts,
      };
    }
  }
  return null;
}

function addMustVisitToSplit<T extends IdentityShareItem[]>(
  split: T,
  addFor: (identity: IdentityKey) => number,
  targetTotalTwd?: number,
): T {
  const mapped: IdentityShareItem[] = split.map((item) => {
    const perPersonAdd = item.identity === 'infantUnder3' ? 0 : addFor(item.identity);
    if (perPersonAdd === 0) {
      return { ...item };
    }
    return {
      ...item,
      activityPerPersonTwd: item.activityPerPersonTwd + perPersonAdd,
      totalPerPersonTwd: item.totalPerPersonTwd + perPersonAdd,
    };
  });

  if (typeof targetTotalTwd !== 'number') {
    return mapped as T;
  }

  const splitSum = mapped.reduce((sum, item) => sum + item.count * item.totalPerPersonTwd, 0);
  const diff = Math.round(targetTotalTwd - splitSum);
  if (diff === 0) {
    return mapped as T;
  }

  // 1) 優先由單人非嬰兒身分完整吸收尾差，避免多人乘倍
  for (let i = 0; i < mapped.length; i++) {
    const item = mapped[i];
    if (item.identity !== 'infantUnder3' && item.count === 1) {
      const adjusted = applyDeltaToShare(item, diff);
      if (adjusted) {
        mapped[i] = adjusted;
        return mapped as T;
      }
    }
  }

  // 2) 若有非嬰兒身分可整除差額（優先 adult），均攤而不產生餘數
  const adultIdx = mapped.findIndex((item) => item.identity === 'adult' && item.count > 0);
  const evenCandidates = [
    ...(adultIdx >= 0 ? [adultIdx] : []),
    ...mapped.map((_, i) => i).filter((i) => i !== adultIdx && mapped[i].identity !== 'infantUnder3' && mapped[i].count > 0),
  ];
  for (const idx of evenCandidates) {
    const item = mapped[idx];
    if (diff % item.count === 0) {
      const adjusted = applyDeltaToShare(item, diff / item.count);
      if (adjusted) {
        mapped[idx] = adjusted;
        return mapped as T;
      }
    }
  }

  // 3) 多人且無法整除時，拆出 1 人單獨吸收餘數，確保 Σ(count × totalPerPersonTwd) 精準等於總額
  const primaryIdx =
    adultIdx >= 0
      ? adultIdx
      : mapped.findIndex((item) => item.identity !== 'infantUnder3' && item.count > 0);
  const targetIdx = primaryIdx >= 0 ? primaryIdx : mapped.findIndex((item) => item.count > 0);
  if (targetIdx < 0) {
    return mapped as T;
  }

  const target = mapped[targetIdx];
  const perUnit = Math.trunc(diff / target.count);
  const remainder = diff - perUnit * target.count;
  const note =
    remainder !== 0
      ? `尾差調整 ${remainder > 0 ? '+' : ''}${remainder} 元`
      : undefined;
  const oneWithRemainder = applyDeltaToShare(target, perUnit + remainder, note);
  const restAdjusted = target.count > 1 ? applyDeltaToShare(target, perUnit) : target;

  if (oneWithRemainder && restAdjusted) {
    const next: IdentityShareItem[] = [];
    for (let i = 0; i < mapped.length; i++) {
      if (i !== targetIdx) {
        next.push(mapped[i]);
      } else {
        next.push({ ...oneWithRemainder, count: 1 });
        if (target.count > 1) {
          next.push({ ...restAdjusted, count: target.count - 1 });
        }
      }
    }
    return next as T;
  }

  return mapped as T;
}
export function proposeBudgetTradeoffs(
  input: TripInput,
  mustVisitSpots: CuratedSpot[] = [],
  holidays?: HolidayMap,
  advanceDays = 7,
  /** 行程裡已經算出來的當地車資；換方案時照樣要付 */
  localFaresTwd = 0,
  /** 照排好的行程算的門票餐費（已含必去點）；沒給就用每天的估算，必去點另外加 */
  activity?: ReturnType<typeof tripActivityCosts>,
): BudgetTradeoffProposal {
  const lockedMustVisits = mustVisitSpots;
  const travelers = Math.max(1, countTravelers(input.group));
  const payingTravelers = countPayingTravelers(input.group);
  const estimate = calculateActivityCost(input);
  const mustVisitFeeTwd = lockedMustVisits.reduce(
    (sum, spot) => sum + Math.max(0, Math.round(spot.estimatedCostTwd)),
    0,
  );
  const addFor = (identity: IdentityKey) =>
    (activity ? activity.perPersonTwd[identity] - estimate.perPersonTwd : mustVisitFeeTwd) +
    Math.floor(localFaresTwd / payingTravelers);
  const mustVisitCostTwd =
    (activity ? activity.totalTwd - estimate.totalTwd : mustVisitFeeTwd * payingTravelers) + localFaresTwd;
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
    const projectedTotalTwd = Math.max(
      minimumFeasibleTotalTwd,
      budgetLodgingCalc.discountedTotalTwd + mustVisitCostTwd,
    );
    const savedTotalTwd = currentProjectedTotalTwd - projectedTotalTwd;
    if (savedTotalTwd > 0) {
      options.push({
        optionId: 'opt-budget-lodging-free-spots',
        title: '改住平價民宿＋空檔排免費／銅板順路點',
        summary: `${keptMustVisitIds.length > 0 ? `保留 ${keptMustVisitIds.length} 個必去點，` : ''}住宿改平價並搭免費或銅板點，預估總計 NT$${projectedTotalTwd.toLocaleString()}（省 NT$${savedTotalTwd.toLocaleString()}）`,
        projectedTotalTwd,
        savedTotalTwd,
        projectedPerIdentity: addMustVisitToSplit(budgetLodgingCalc.perIdentitySplit, addFor, projectedTotalTwd),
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
    const projectedTotalTwd = Math.max(
      minimumFeasibleTotalTwd,
      trainCalc.discountedTotalTwd + mustVisitCostTwd,
    );
    const savedTotalTwd = currentProjectedTotalTwd - projectedTotalTwd;
    if (savedTotalTwd > 0) {
      options.push({
        optionId: 'opt-switch-train',
        title: '調整長途交通為較平價運具（台鐵／客運）',
        summary: `維持原住宿等級與必去點，改搭較平價運具，預估總計 NT$${projectedTotalTwd.toLocaleString()}（省 NT$${savedTotalTwd.toLocaleString()}）`,
        projectedTotalTwd,
        savedTotalTwd,
        projectedPerIdentity: addMustVisitToSplit(trainCalc.perIdentitySplit, addFor, projectedTotalTwd),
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
    const projectedTotalTwd = Math.max(
      minimumFeasibleTotalTwd,
      shiftedCalc.discountedTotalTwd + mustVisitCostTwd,
    );
    const savedTotalTwd = currentProjectedTotalTwd - projectedTotalTwd;
    if (savedTotalTwd > 0) {
      options.push({
        optionId: 'opt-shift-weekday',
        title: `改從 ${hint.suggestedStartDate} 出發避開假日高房價`,
        summary: `${hint.reason}，保住所有必去點，預估總計 NT$${projectedTotalTwd.toLocaleString()}`,
        projectedTotalTwd,
        savedTotalTwd,
        projectedPerIdentity: addMustVisitToSplit(shiftedCalc.perIdentitySplit, addFor, projectedTotalTwd),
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
