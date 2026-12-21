import { describe, expect, it } from 'vitest';
import {
  BudgetTradeoffProposalSchema,
  ClarificationQuestionSchema,
  type CuratedSpot,
  type TripInput,
} from '../../schema/trip';
import { buildClarificationQuestions } from '../clarifier';
import { proposeBudgetTradeoffs } from '../budgetBalancer';
import { buildDayPlans } from '../planner';
import { calculateBudgetAndSplits } from '../pricing';

function makeSpot(
  overrides: Partial<CuratedSpot> & { id: string; region: CuratedSpot['region']; name: string },
): CuratedSpot {
  return {
    id: overrides.id,
    name: overrides.name,
    region: overrides.region,
    category: overrides.category ?? 'sightseeing',
    lat: overrides.lat ?? 23.57,
    lng: overrides.lng ?? 119.57,
    stayMinutes: overrides.stayMinutes ?? 60,
    estimatedCostTwd: overrides.estimatedCostTwd ?? 0,
    closedDays: overrides.closedDays ?? [],
    isIndoor: overrides.isIndoor ?? false,
    source: overrides.source ?? 'curated',
    ...(overrides.tags ? { tags: overrides.tags } : {}),
  } as CuratedSpot;
}

const basePenghuInput: TripInput = {
  origin: 'taipei_keelung',
  destination: 'penghu',
  startDate: '2026-12-18',
  days: 3,
  group: {
    adult: 2,
    collegeStudent: 0,
    senior65Plus: 0,
    child3To12: 0,
    infantUnder3: 0,
    disabled: 0,
    disabledCompanion: 0,
    offshoreResidentCount: 0,
  },
  passes: {
    tpassRegion: 'none',
  },
  budgetPerPersonTwd: 6500,
  lodgingTier: 'standard',
  preferredTransport: ['domestic_air'],
  pace: 'balanced',
  avoidRainOutdoor: false,
};

describe('Task 4：漸進式反問、必去點排程與預算配平', () => {
  it('出題器每輪最多 3 題、選項介於 2-5 個、多輪不重複已填欄位，第 4 輪回傳空陣列', () => {
    const qRound1 = buildClarificationQuestions(
      {},
      [{ spotId: 'ext-1', spotName: '私房秘境海釣' }],
      [
        { tag: 'ocean_view', label: '看海沙灘', count: 10 },
        { tag: 'seafood', label: '在地海鮮', count: 8 },
        { tag: 'free_spot', label: '免費景點', count: 6 },
      ],
      1,
    );
    expect(qRound1.length).toBeLessThanOrEqual(3);
    expect(qRound1[0].kind).toBe('spot_price_tier');
    for (const q of qRound1) {
      expect(() => ClarificationQuestionSchema.parse(q)).not.toThrow();
      expect(q.options.length).toBeGreaterThanOrEqual(2);
      expect(q.options.length).toBeLessThanOrEqual(5);
    }

    // 第 2 輪：已補上 origin、startDate、days、group 與 unresolvedSpots，僅剩風格偏好題
    const qRound2 = buildClarificationQuestions(
      {
        origin: 'taipei_keelung',
        startDate: '2026-12-18',
        days: 3,
        group: basePenghuInput.group,
      },
      [],
      [
        { tag: 'ocean_view', label: '看海沙灘', count: 10 },
        { tag: 'seafood', label: '在地海鮮', count: 8 },
      ],
      2,
    );
    expect(qRound2).toHaveLength(1);
    expect(qRound2[0].kind).toBe('style_preference');
    expect(() => ClarificationQuestionSchema.parse(qRound2[0])).not.toThrow();

    const qRound4 = buildClarificationQuestions({}, [], [], 4);
    expect(qRound4).toEqual([]);
  });

  it('鎖定必去點（最多 3 個）不被剔除、過濾跨區必去點，並優先依 preferredTags 補齊空檔', () => {
    const spots: CuratedSpot[] = [
      makeSpot({ id: 'p-1', region: 'penghu', name: '七美浮潛', estimatedCostTwd: 1200, tags: ['paid_experience'] }),
      makeSpot({ id: 'p-2', region: 'penghu', name: '新鮮海鮮餐', estimatedCostTwd: 900, tags: ['seafood'] }),
      makeSpot({ id: 'p-3', region: 'penghu', name: '跨海大橋', estimatedCostTwd: 0, tags: ['ocean_view'] }),
      makeSpot({ id: 'p-4', region: 'penghu', name: '海洋地質館', estimatedCostTwd: 100, tags: ['indoor_ac', 'seafood'] }),
      makeSpot({ id: 'p-5', region: 'penghu', name: '老街豆花', estimatedCostTwd: 60, tags: ['night_market'] }),
      makeSpot({ id: 'p-6', region: 'penghu', name: '第四個必去點', estimatedCostTwd: 50, tags: ['easy_walk'] }),
      makeSpot({ id: 't-other', region: 'tainan', name: '台南跨區點', estimatedCostTwd: 0, tags: ['seafood'] }),
    ];

    const days = buildDayPlans(basePenghuInput, spots, undefined, undefined, {
      mustVisit: ['p-1', 'p-2', 'p-3', 'p-6', 't-other'],
      preferredTags: ['seafood'],
    });

    const allScheduledIds = days.flatMap((d) => d.stops.map((s) => s.spot.id));
    expect(allScheduledIds).toContain('p-1');
    expect(allScheduledIds).toContain('p-2');
    expect(allScheduledIds).toContain('p-3');
    expect(allScheduledIds).not.toContain('t-other');
    expect(allScheduledIds).toContain('p-4');
  });

  it('必去點遇到公休日仍保留不被剔除，且 preferredTags 命中數高者優先排入同日空檔', () => {
    const spots: CuratedSpot[] = [
      // 全週公休的必去點，仍必須保留在行程內不可刪除
      makeSpot({
        id: 'p-must-closed',
        region: 'penghu',
        name: '秘境預約體驗',
        estimatedCostTwd: 800,
        closedDays: [0, 1, 2, 3, 4, 5, 6],
      }),
      // 無偏好標籤（0 分）
      makeSpot({
        id: 'p-fill-none',
        region: 'penghu',
        name: '一般公園',
        tags: ['easy_walk'],
      }),
      // 命中 1 個偏好標籤（10 分）
      makeSpot({
        id: 'p-fill-one',
        region: 'penghu',
        name: '漁港海鮮',
        tags: ['seafood'],
      }),
      // 命中 2 個偏好標籤（20分），應排在 p-fill-one 與 p-fill-none 之前
      makeSpot({
        id: 'p-fill-two',
        region: 'penghu',
        name: '海景海鮮餐廳',
        tags: ['seafood', 'ocean_view'],
      }),
    ];

    const relaxedInput: TripInput = {
      ...basePenghuInput,
      days: 1,
      pace: 'relaxed', // 每日上限 3 站：1 個必去點 + 2 個空檔
    };

    const days = buildDayPlans(relaxedInput, spots, undefined, undefined, {
      mustVisit: [{ kind: 'library', spotId: 'p-must-closed' }],
      preferredTags: ['seafood', 'ocean_view'],
    });

    expect(days).toHaveLength(1);
    const day1Ids = days[0].stops.map((s) => s.spot.id);
    expect(day1Ids).toContain('p-must-closed');
    expect(day1Ids).toEqual(['p-must-closed', 'p-fill-two', 'p-fill-one']);
    expect(day1Ids).not.toContain('p-fill-none');
  });

  it('每人 6,500 元超支時產出改平價民宿方案且通過 Schema；每人 1,200 元時 belowPhysicalFloor 為 true 且尾差守恆', () => {
    const mustVisits: CuratedSpot[] = [
      makeSpot({ id: 'p-snorkel', region: 'penghu', name: '七美浮潛', estimatedCostTwd: 1200 }),
      makeSpot({ id: 'p-seafood', region: 'penghu', name: '海鮮餐', estimatedCostTwd: 900 }),
    ];

    const overProposal = proposeBudgetTradeoffs(basePenghuInput, mustVisits);
    expect(() => BudgetTradeoffProposalSchema.parse(overProposal)).not.toThrow();
    expect(overProposal.isOverBudget).toBe(true);
    expect(overProposal.options.some((o) => o.patch.lodgingTier === 'budget')).toBe(true);
    for (const opt of overProposal.options) {
      expect(opt.keptMustVisitIds).toEqual(['p-snorkel', 'p-seafood']);
    }

    const lowBudgetInput: TripInput = {
      ...basePenghuInput,
      budgetPerPersonTwd: 1200,
    };
    const floorProposal = proposeBudgetTradeoffs(lowBudgetInput, mustVisits);
    expect(() => BudgetTradeoffProposalSchema.parse(floorProposal)).not.toThrow();
    expect(floorProposal.belowPhysicalFloor).toBe(true);
    expect(floorProposal.minimumFeasibleTotalTwd).toBeGreaterThan(floorProposal.budgetTotalTwd);

    const budgetCheck = calculateBudgetAndSplits(basePenghuInput);
    const splitSum = budgetCheck.perIdentitySplit.reduce(
      (acc, item) => acc + item.count * item.totalPerPersonTwd,
      0,
    );
    expect(splitSum + budgetCheck.roundingRemainderTwd).toBe(budgetCheck.discountedTotalTwd);
  });

  it('2A+0C+1I 搭配必去點尾差時不會把餘數乘上人數', () => {
    const groupInput: TripInput = {
      origin: 'taipei_keelung',
      destination: 'penghu',
      days: 3,
      startDate: '2027-01-13',
      budgetPerPersonTwd: 2000,
      lodgingTier: 'standard',
      roomCount: 1,
      group: {
        adult: 2,
        collegeStudent: 0,
        senior65Plus: 0,
        child3To12: 0,
        infantUnder3: 1,
        disabled: 0,
        disabledCompanion: 0,
        offshoreResidentCount: 0,
      },
      passes: { tpassRegion: 'none' },
      preferredTransport: ['domestic_air', 'ferry'],
      pace: 'balanced',
    };
    const spots: CuratedSpot[] = [
      {
        id: 'p-diff-minus-1',
        name: '微調票價景點',
        region: 'penghu',
        category: 'sightseeing',
        estimatedCostTwd: -1,
        stayMinutes: 60,
        tags: ['culture_history'],
        closedDays: [],
        googlePlaceId: 'place-p-diff-minus-1',
        lat: 23.571,
        lng: 119.579,
        isIndoor: true,
        sourceUrl: 'https://example.com/penghu-spot',
        wheelchairAndStrollerFriendly: true,
      },
    ];
    const proposal = proposeBudgetTradeoffs(groupInput, spots);
    expect(() => BudgetTradeoffProposalSchema.parse(proposal)).not.toThrow();
    for (const opt of proposal.options) {
      const sum = opt.projectedPerIdentity.reduce(
        (acc, item) => acc + item.count * item.totalPerPersonTwd,
        0,
      );
      expect(Math.abs(sum - opt.projectedTotalTwd)).toBeLessThanOrEqual(1);
    }
  });
});
