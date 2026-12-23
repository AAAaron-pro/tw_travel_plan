// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { mockPenghuTripPlan, mockTainanTripPlan } from '../../schema/mockTripData';
import type { TripInput, TripPlanResult } from '../../schema/trip';
import { App } from '../App';
import { BudgetTradeoffCards } from '../components/BudgetTradeoffCards';
import {
  applyClarificationAnswersToInput,
  engineMutations,
  getDefaultFutureStartDate,
} from '../lib/engineAdapter';
import type { TripMutationHandlers } from '../types/mutations';

afterEach(() => {
  cleanup();
  localStorage.clear();
  window.history.replaceState({}, '', '/');
});

describe('v4 Task 5：反問選項卡與預算方案卡整合測試', () => {
  it('1. 查無價位的必去點會渲染單選反問選項卡，點選價位後寫回條件並重排移除問題', async () => {
    const externalSpotId = 'ext-penghu-snorkel';
    const basePlan: TripPlanResult = {
      ...structuredClone(mockPenghuTripPlan),
      input: {
        ...structuredClone(mockPenghuTripPlan.input),
        preferredTags: ['ocean_view', 'seafood'],
        mustVisit: [
          {
            kind: 'external',
            spot: {
              id: externalSpotId,
              region: 'penghu',
              name: '私房浮潛體驗',
              category: 'sightseeing',
              lat: 23.56,
              lng: 119.57,
              stayMinutes: 120,
              closedDays: [],
              isIndoor: false,
              wheelchairAndStrollerFriendly: false,
              estimatedCostTwd: 0,
              source: 'user_input',
              hoursVerified: false,
            },
          },
        ],
      },
    };

    const generateSpy = vi.fn(engineMutations.generatePlan);
    const mutations: TripMutationHandlers = {
      ...engineMutations,
      generatePlan: generateSpy,
    };

    render(
      <App
        initialView="dashboard"
        initialPlan={basePlan}
        initialUnresolvedSpots={[
          { spotId: externalSpotId, spotName: '私房浮潛體驗' },
        ]}
        mutations={mutations}
      />
    );

    const card = screen.getByTestId('clarification-cards');
    expect(within(card).getByText('「私房浮潛體驗」每人花費大概落在哪一檔？')).toBeTruthy();

    fireEvent.click(within(card).getByRole('button', { name: /一般餐飲或體驗/ }));

    await waitFor(() => {
      expect(generateSpy).toHaveBeenCalledTimes(1);
    });

    const submittedInput = generateSpy.mock.calls[0][0];
    const updatedExternal = submittedInput.mustVisit?.find(
      (item) => item.kind === 'external' && item.spot.id === externalSpotId
    );
    expect(updatedExternal?.kind).toBe('external');
    if (updatedExternal?.kind === 'external') {
      expect(updatedExternal.spot.estimatedCostTwd).toBe(600);
      expect(updatedExternal.spot.priceSource).toBe('user_input');
    }

    await waitFor(() => {
      expect(screen.queryByTestId('clarification-cards')).toBeNull();
    });
  }, 15_000);

  it('2. 缺少 preferredTags 時顯示多選風格反問卡，選取後套用重排即隱藏，並支援略過按鈕', async () => {
    const basePlan: TripPlanResult = {
      ...structuredClone(mockPenghuTripPlan),
      input: {
        ...structuredClone(mockPenghuTripPlan.input),
        preferredTags: undefined,
        tripFocus: undefined,
      },
    };

    const generateSpy = vi.fn(engineMutations.generatePlan);
    const mutations: TripMutationHandlers = {
      ...engineMutations,
      generatePlan: generateSpy,
    };

    render(
      <App
        initialView="dashboard"
        initialPlan={basePlan}
        mutations={mutations}
      />
    );

    const card = screen.getByTestId('clarification-cards');
    expect(within(card).getByText(/空檔時間比較想逛哪幾類景點/)).toBeTruthy();

    const applyBtn = within(card).getByRole('button', {
      name: '套用選擇並重排行程',
    }) as HTMLButtonElement;
    expect(applyBtn.disabled).toBe(true);

    const tagButtons = within(card)
      .getAllByRole('button')
      .filter((btn) => btn.hasAttribute('aria-pressed'));
    expect(tagButtons.length).toBeGreaterThanOrEqual(2);

    fireEvent.click(tagButtons[0]);
    fireEvent.click(tagButtons[1]);
    expect(applyBtn.disabled).toBe(false);

    fireEvent.click(applyBtn);

    await waitFor(() => {
      expect(generateSpy).toHaveBeenCalledTimes(1);
    });
    expect(generateSpy.mock.calls[0][0].preferredTags?.length).toBe(2);

    await waitFor(() => {
      expect(screen.queryByTestId('clarification-cards')).toBeNull();
    });

    // 另一情境：按下「先略過，維持目前排程」可直接關閉反問選項卡
    cleanup();
    render(<App initialView="dashboard" initialPlan={basePlan} />);
    expect(screen.getByTestId('clarification-cards')).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: '先略過，維持目前排程' })
    );
    expect(screen.queryByTestId('clarification-cards')).toBeNull();
  });

  it('3. 超出預算時顯示 proposeBudgetTradeoffs 方案卡，一鍵套用可重算總價並顯示回饋', async () => {
    const startDate = getDefaultFutureStartDate(14);
    const overBudgetInput: TripInput = {
      origin: 'taipei_keelung',
      destination: 'tainan',
      startDate,
      days: 2,
      budgetPerPersonTwd: 2000,
      lodgingTier: 'standard',
      roomCount: 1,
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
      passes: { tpassRegion: 'none' },
      preferredTransport: ['hsr'],
      pace: 'balanced',
      preferredTags: ['culture_history', 'street_food'],
      avoidRainOutdoor: false,
    };

    const initialPlan = await engineMutations.generatePlan(overBudgetInput);
    const applySpy = vi.fn(engineMutations.applyBudgetTradeoff);
    const mutations: TripMutationHandlers = {
      ...engineMutations,
      applyBudgetTradeoff: applySpy,
    };

    render(
      <App
        initialView="dashboard"
        initialPlan={initialPlan}
        mutations={mutations}
      />
    );

    const tradeoffSection = screen.getByTestId('budget-tradeoff-cards');
    const proposal = engineMutations.proposeBudgetTradeoffs(overBudgetInput);
    expect(proposal.isOverBudget).toBe(true);
    expect(proposal.options.length).toBeGreaterThan(0);

    // 確認顯示引擎計算的預估總計與省下金額
    expect(
      within(tradeoffSection).getByText(
        new RegExp(proposal.options[0].title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      )
    ).toBeTruthy();

    const firstCard = within(tradeoffSection).getByTestId(
      `tradeoff-option-${proposal.options[0].optionId}`
    );
    fireEvent.click(within(firstCard).getByRole('button', { name: '套用這個方案' }));

    await waitFor(() => {
      expect(applySpy).toHaveBeenCalledTimes(1);
    });
    expect(applySpy.mock.calls[0][1].optionId).toBe(proposal.options[0].optionId);

    await waitFor(() => {
      expect(screen.getByTestId('tradeoff-feedback').textContent).toContain(
        proposal.options[0].title
      );
    });
  });

  it('4. 預算低於最低可行門檻時顯示最低金額與調高每人預算按鈕', async () => {
    const startDate = getDefaultFutureStartDate(14);
    const tinyBudgetInput: TripInput = {
      origin: 'taipei_keelung',
      destination: 'tainan',
      startDate,
      days: 2,
      budgetPerPersonTwd: 500,
      lodgingTier: 'standard',
      roomCount: 1,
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
      passes: { tpassRegion: 'none' },
      preferredTransport: ['hsr'],
      pace: 'balanced',
      preferredTags: ['culture_history', 'street_food'],
      avoidRainOutdoor: false,
    };

    const initialPlan = await engineMutations.generatePlan(tinyBudgetInput);
    const generateSpy = vi.fn(engineMutations.generatePlan);
    const mutations: TripMutationHandlers = {
      ...engineMutations,
      generatePlan: generateSpy,
    };

    render(
      <App
        initialView="dashboard"
        initialPlan={initialPlan}
        mutations={mutations}
      />
    );

    const tradeoffSection = screen.getByTestId('budget-tradeoff-cards');
    const raiseBtn = within(tradeoffSection).getByRole('button', {
      name: /調高每人預算至 NT\$/,
    });
    fireEvent.click(raiseBtn);

    await waitFor(() => {
      expect(generateSpy).toHaveBeenCalledTimes(1);
    });
    expect(generateSpy.mock.calls[0][0].budgetPerPersonTwd).toBeGreaterThan(500);
  });

  it('5. 無待反問問題且未超支時，不渲染反問選項卡也不渲染預算方案卡', () => {
    const withinBudgetPlan: TripPlanResult = {
      ...structuredClone(mockTainanTripPlan),
      input: {
        ...structuredClone(mockTainanTripPlan.input),
        budgetPerPersonTwd: 20000,
        preferredTags: ['culture_history', 'street_food'],
      },
    };

    render(<App initialView="dashboard" initialPlan={withinBudgetPlan} />);

    expect(screen.queryByTestId('clarification-cards')).toBeNull();
    expect(screen.queryByTestId('budget-tradeoff-cards')).toBeNull();

    // 順便驗證 applyClarificationAnswersToInput 為純函式、不修改原輸入
    const merged = applyClarificationAnswersToInput(withinBudgetPlan.input, [
      {
        optionId: 'tag-scenic',
        label: '美景',
        fieldKey: 'preferredTags',
        value: ['scenic'],
      },
    ]);
    expect(merged.preferredTags).toContain('scenic');
    expect(withinBudgetPlan.input.preferredTags).not.toContain('scenic');
  });

  it('6. 套用預算方案後，提前 30 天高鐵去回程交通段票價會同步套用早鳥折扣並對齊總交通費', async () => {
    const startDate = getDefaultFutureStartDate(30);
    const hsrInput: TripInput = {
      origin: 'taipei_keelung',
      destination: 'tainan',
      startDate,
      days: 2,
      budgetPerPersonTwd: 6000,
      lodgingTier: 'standard',
      roomCount: 1,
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
      passes: { tpassRegion: 'none' },
      preferredTransport: ['hsr'],
      pace: 'balanced',
      preferredTags: ['culture_history', 'street_food'],
      avoidRainOutdoor: false,
    };

    const initialPlan = await engineMutations.generatePlan(hsrInput);
    const updated = await engineMutations.applyBudgetTradeoff(initialPlan, {
      optionId: 'lodging-downgrade',
      title: '改住經濟型住宿',
      summary: '保留高鐵與早鳥折扣',
      projectedTotalTwd: initialPlan.budget.discountedTotalTwd,
      savedTotalTwd: 0,
      projectedPerIdentity: initialPlan.budget.perIdentitySplit,
      fitsBudget: true,
      keptMustVisitIds: [],
      patch: { lodgingTier: 'budget' },
    });

    const outLeg = updated.days[0].legs[0];
    const backLeg = updated.days[updated.days.length - 1].legs.at(-1);
    expect(outLeg?.mode).toBe('hsr');
    expect(backLeg?.mode).toBe('hsr');
    expect(updated.days.flatMap((d) => d.legs).reduce((sum, l) => sum + l.groupTotalFareTwd, 0)).toBe(
      updated.budget.transportTwd
    );
    expect(updated.budget.transportTwd).toBe(initialPlan.budget.transportTwd);
  });

  it('7. 預算方案卡遇到同身分拆列時顯示人數且不觸發 React 重複 key 警告', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      render(
        <BudgetTradeoffCards
          totalTravelers={3}
          onApplyOption={() => {}}
          proposal={{
            isOverBudget: true,
            currentProjectedTotalTwd: 12000,
            budgetTotalTwd: 10000,
            minimumFeasibleTotalTwd: 9000,
            belowPhysicalFloor: false,
            options: [
              {
                optionId: 'split-adult-test',
                title: '改住經濟型住宿',
                summary: '測試尾差拆列顯示',
                projectedTotalTwd: 10000,
                savedTotalTwd: 2000,
                fitsBudget: true,
                keptMustVisitIds: [],
                patch: { lodgingTier: 'budget' },
                projectedPerIdentity: [
                  {
                    identity: 'adult',
                    count: 1,
                    transportPerPersonTwd: 1000,
                    lodgingPerPersonTwd: 2000,
                    activityPerPersonTwd: 334,
                    totalPerPersonTwd: 3334,
                    appliedDiscounts: [],
                  },
                  {
                    identity: 'adult',
                    count: 2,
                    transportPerPersonTwd: 1000,
                    lodgingPerPersonTwd: 2000,
                    activityPerPersonTwd: 333,
                    totalPerPersonTwd: 3333,
                    appliedDiscounts: [],
                  },
                ],
              },
            ],
          }}
        />
      );

      expect(screen.getByText(/成人 ×1 NT\$ 3,334／人/)).toBeTruthy();
      expect(screen.getByText(/成人 ×2 NT\$ 3,333／人/)).toBeTruthy();
      const duplicateKeyCalls = errorSpy.mock.calls.filter((args) =>
        args.some((arg) => String(arg).includes('same key'))
      );
      expect(duplicateKeyCalls).toHaveLength(0);
    } finally {
      errorSpy.mockRestore();
    }
  });
});
