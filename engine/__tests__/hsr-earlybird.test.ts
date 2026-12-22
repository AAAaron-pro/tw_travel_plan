import { describe, expect, it } from 'vitest';
import { CURATED_SPOTS } from '../../data/curated';
import type { TripInput } from '../../schema/trip';
import { generateCompleteTripPlan } from '../index';
import { localFaresTwd } from '../planner';

function makeTripInput(
  overrides: Pick<TripInput, 'origin' | 'destination' | 'preferredTransport'>,
): TripInput {
  return {
    ...overrides,
    startDate: '2026-07-10',
    days: 3,
    budgetPerPersonTwd: 12000,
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
    pace: 'balanced',
  };
}

describe('高鐵早鳥折扣依實際運具判斷', () => {
  it('中彰投→屏東勾 [hsr, tra]（advanceDays = 30）：實際搭台鐵不可打高鐵早鳥，去回程合計等於交通費', () => {
    const plan = generateCompleteTripPlan(
      makeTripInput({
        origin: 'taichung_changhua_nantou',
        destination: 'pingtung',
        preferredTransport: ['hsr', 'tra'],
      }),
      CURATED_SPOTS,
      undefined,
      undefined,
      30,
    );
    const outLeg = plan.days[0].legs[0];
    const backLeg = plan.days[plan.days.length - 1].legs.at(-1)!;
    const allDiscounts = plan.budget.perIdentitySplit.flatMap(
      (s) => s.appliedDiscounts,
    );

    expect(outLeg.mode).toBe('tra');
    expect(backLeg.mode).toBe('tra');
    expect(plan.budget.transportTwd).toBe(665 * 2 * 2 + localFaresTwd(plan.days));
    expect(allDiscounts.some((d) => d.includes('高鐵早鳥'))).toBe(false);
    // 去回程之外還有當地車資
    expect(plan.days.flatMap((d) => d.legs).reduce((sum, l) => sum + l.groupTotalFareTwd, 0)).toBe(
      plan.budget.transportTwd,
    );
  });

  it('北北基→台南只勾 [hsr]（advanceDays = 30）：實際搭高鐵仍須打早鳥 65 折，去回程合計等於交通費', () => {
    const plan = generateCompleteTripPlan(
      makeTripInput({
        origin: 'taipei_keelung',
        destination: 'tainan',
        preferredTransport: ['hsr'],
      }),
      CURATED_SPOTS,
      undefined,
      undefined,
      30,
    );
    const outLeg = plan.days[0].legs[0];
    const backLeg = plan.days[plan.days.length - 1].legs.at(-1)!;
    const allDiscounts = plan.budget.perIdentitySplit.flatMap(
      (s) => s.appliedDiscounts,
    );

    expect(outLeg.mode).toBe('hsr');
    expect(backLeg.mode).toBe('hsr');
    expect(outLeg.groupTotalFareTwd + backLeg.groupTotalFareTwd).toBe(Math.round(1350 * 2 * 2 * 0.65));
    expect(allDiscounts.some((d) => d.includes('高鐵早鳥 65 折'))).toBe(true);
    // 去回程之外還有當地車資
    expect(plan.days.flatMap((d) => d.legs).reduce((sum, l) => sum + l.groupTotalFareTwd, 0)).toBe(
      plan.budget.transportTwd,
    );
  });

  it('北北基→澎湖勾 [hsr, domestic_air]（advanceDays = 30）：實際搭國內線飛機不可打高鐵早鳥，去回程合計等於交通費', () => {
    const plan = generateCompleteTripPlan(
      makeTripInput({
        origin: 'taipei_keelung',
        destination: 'penghu',
        preferredTransport: ['hsr', 'domestic_air'],
      }),
      CURATED_SPOTS,
      undefined,
      undefined,
      30,
    );
    const outLeg = plan.days[0].legs[0];
    const backLeg = plan.days[plan.days.length - 1].legs.at(-1)!;
    const allDiscounts = plan.budget.perIdentitySplit.flatMap(
      (s) => s.appliedDiscounts,
    );

    expect(outLeg.mode).toBe('domestic_air');
    expect(backLeg.mode).toBe('domestic_air');
    expect(outLeg.groupTotalFareTwd + backLeg.groupTotalFareTwd).toBe(2260 * 2 * 2);
    expect(allDiscounts.some((d) => d.includes('高鐵早鳥'))).toBe(false);
    // 去回程之外還有當地車資
    expect(plan.days.flatMap((d) => d.legs).reduce((sum, l) => sum + l.groupTotalFareTwd, 0)).toBe(
      plan.budget.transportTwd,
    );
  });
});
