import { describe, expect, it } from 'vitest';
import { loadSpotsByRegion } from '../../data/curated/index';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import type { CuratedSpot, DayPlan } from '../../schema/trip';
import { generateCompleteTripPlan } from '../index';
import { localFaresTwd, tripActivityCosts } from '../planner';
import { proposeBudgetTradeoffs } from '../budgetBalancer';

const day = (...spots: Partial<CuratedSpot>[]) => ({ stops: spots.map((spot) => ({ spot })) }) as unknown as DayPlan;
const ticket = (estimatedCostTwd: number): Partial<CuratedSpot> => ({ name: '景點', category: 'sightseeing', estimatedCostTwd, tags: [] });
const meal = (estimatedCostTwd: number): Partial<CuratedSpot> => ({ category: 'food', estimatedCostTwd, tags: ['meal'] });
const group = { adult: 1, collegeStudent: 0, senior65Plus: 0, child3To12: 0, infantUnder3: 0, disabled: 0, disabledCompanion: 0, offshoreResidentCount: 0 };
const nightMarket: Partial<CuratedSpot> = { category: 'sightseeing', estimatedCostTwd: 200, tags: ['night_market'] };

describe('門票餐費照排到的行程算', () => {
  it.each([
    ['兩頓都排了：早餐 80＋門票＋兩頓', [day(ticket(1100), meal(250), meal(300))], 1730],
    ['全免費又沒排餐廳：早餐 80＋兩頓各 200', [day(ticket(0), ticket(0))], 480],
    ['逛夜市就是晚餐', [day(meal(250), nightMarket)], 530],
    ['每天分開算，不會拿第一天多的一頓去抵', [day(meal(100), meal(100), meal(100)), day()], 860],
  ])('%s', (_, days, twd) => {
    expect(tripActivityCosts(days, group).totalTwd).toBe(twd);
  });

  it('門票照身分打折，餐費不打折', () => {
    const everyone = { ...group, adult: 2, senior65Plus: 1, child3To12: 1, infantUnder3: 1, disabled: 1, disabledCompanion: 1 };
    // 早餐 80＋兩頓 500＝580；門票 1000＋100
    const { perPersonTwd, totalTwd } = tripActivityCosts([day(ticket(1000), ticket(100), meal(250), meal(250))], everyone);
    expect(perPersonTwd).toEqual({
      adult: 1680, collegeStudent: 1680, senior65Plus: 1130, child3To12: 1380, infantUnder3: 0, disabled: 1130, disabledCompanion: 1130,
    });
    expect(totalTwd).toBe(2 * 1680 + 1130 + 1380 + 1130 + 1130);
  });

  it.each([
    ['體驗課程', { isActivity: true }],
    ['在地小店', { style: '選物店' }],
    ['自己填的費用', { priceSource: 'user_input' as const }],
    ['老街', { name: '鹿港老街' }],
    ['小吃圈', { name: '新竹城隍廟口' }],
    ['夜市', nightMarket],
  ])('%s不是門票，長輩不打折', (_, extra) => {
    const { perPersonTwd } = tripActivityCosts([day({ ...ticket(200), ...extra })], group);
    expect(perPersonTwd.senior65Plus).toBe(perPersonTwd.adult);
  });

  it('排到貴的樂園總花費就變高，各身分加起來等於總額，嬰兒不收，超預算方案用同一個數字', async () => {
    const spots = await loadSpotsByRegion('nantou');
    const park = spots.find((s) => s.name === '九族文化村')!;
    const input = {
      ...mockPenghuTripPlan.input, origin: 'taipei_keelung' as const, destination: 'nantou' as const, days: 2, startDate: '2027-04-14',
      preferredTransport: ['rental_car' as const], budgetPerPersonTwd: 2000, mustVisit: [{ kind: 'library' as const, spotId: park.id }],
      group: { adult: 2, collegeStudent: 0, senior65Plus: 0, child3To12: 1, infantUnder3: 1, disabled: 0, disabledCompanion: 0, offshoreResidentCount: 0 },
    };
    const plan = generateCompleteTripPlan(input, spots);
    const cheap = generateCompleteTripPlan(input, spots.map((s) => (s === park ? { ...s, estimatedCostTwd: 0 } : s)));
    expect(plan.budget.activityAndFoodTwd - cheap.budget.activityAndFoodTwd).toBe(2 * 1100 + 825);
    expect(plan.budget.activityAndFoodTwd).toBe(tripActivityCosts(plan.days, input.group).totalTwd);
    const { perIdentitySplit, roundingRemainderTwd, discountedTotalTwd } = plan.budget;
    expect(perIdentitySplit.find((s) => s.identity === 'infantUnder3')!.activityPerPersonTwd).toBe(0);
    expect(perIdentitySplit.reduce((sum, s) => sum + s.count * s.totalPerPersonTwd, 0) + roundingRemainderTwd).toBe(discountedTotalTwd);
    const proposal = proposeBudgetTradeoffs(input, [], undefined, 7, localFaresTwd(plan.days), tripActivityCosts(plan.days, input.group));
    expect(proposal.currentProjectedTotalTwd).toBe(discountedTotalTwd);
    for (const option of proposal.options) {
      for (const s of option.projectedPerIdentity) expect(s.activityPerPersonTwd).toBeGreaterThanOrEqual(0);
      expect(option.projectedPerIdentity.reduce((sum, s) => sum + s.count * s.totalPerPersonTwd, 0)).toBe(option.projectedTotalTwd);
    }
  });
});
