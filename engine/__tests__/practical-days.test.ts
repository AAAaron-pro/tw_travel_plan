import { describe, expect, it } from 'vitest';
import { loadSpotsByRegion } from '../../data/curated/index';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import type { CuratedSpot, RegionCode, TransportPreference, TripInput } from '../../schema/trip';
import { proposeBudgetTradeoffs } from '../budgetBalancer';
import { tripActivityCosts, generateCompleteTripPlan } from '../index';
import { isOpenAt, stayMinutesAt } from '../openHours';
import { localFaresTwd, WALK_NOTE } from '../planner';
import { calculateBudgetAndSplits } from '../pricing';

const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const WED = 3;
/** 最晚幾點到還去得成 */
const latestStart = (spot: CuratedSpot) => {
  let t = min('21:00');
  while (!isOpenAt(spot, t, WED)) t -= 5;
  return t;
};
const plan = async (route: [RegionCode, number][], over: Partial<TripInput>) => {
  const spots = (await Promise.all(route.map(([r]) => loadSpotsByRegion(r)))).flat();
  return generateCompleteTripPlan(
    {
      ...mockPenghuTripPlan.input,
      startDate: '2027-03-17',
      mustVisit: undefined,
      destination: route[0][0],
      days: route.reduce((sum, [, d]) => sum + d, 0),
      ...(route.length > 1 ? { route: route.map(([region, days]) => ({ region, days })) } : {}),
      ...over,
    },
    spots,
  );
};

describe('照著走不會出包', () => {
  it('停留時間不會超過閉館', async () => {
    const palace = (await loadSpotsByRegion('taipei')).find((s) => s.name.includes('故宮'))!;
    expect(stayMinutesAt(palace, min('10:00'), WED)).toBe(palace.stayMinutes);
    const latest = latestStart(palace);
    expect(latest + palace.stayMinutes).toBeGreaterThan(min('17:00'));
    expect(latest + stayMinutesAt(palace, latest, WED)).toBe(min('17:00'));
  });

  it('沒寫營業時間的戶外點，停留會在天黑前結束；夜景不受限', async () => {
    const palace = (await loadSpotsByRegion('taipei')).find((s) => s.name.includes('故宮'))!;
    const trail: CuratedSpot = {
      ...palace, id: 'trail', name: '測試步道', isIndoor: false, openHours: undefined, tags: ['easy_walk'], stayMinutes: 90,
    };
    const latest = latestStart(trail);
    expect(latest + stayMinutesAt(trail, latest, WED)).toBe(min('19:00'));
    expect(isOpenAt({ ...trail, id: 'view', tags: ['night_view'] }, min('20:00'), WED)).toBe(true);
  });

  it('換縣市沒有順的直達車時改抓轉車時間，不會半夜才到', async () => {
    const p = await plan([['tainan', 1], ['yilan', 1], ['yunlin', 1]], {
      origin: 'chiayi_yunlin',
      pace: 'relaxed',
      preferredTransport: ['hsr', 'tra', 'taiwan_tourist_shuttle'],
    });
    for (const day of p.days.slice(1)) {
      expect(day.stops[0].startTime < '16:00', `第 ${day.dayIndex} 天 ${day.stops[0].startTime} 才到`).toBe(true);
      expect(day.stops.length).toBeGreaterThan(1);
    }
  });

  it.each([['taiwan_tourist_shuttle'], ['rental_car']] as TransportPreference[][])(
    '在地玩不收去回程車票，每一段車資加起來等於交通費，預算卡也同價（%s）',
    async (...preferredTransport) => {
      const p = await plan([['tainan', 2]], { origin: 'tainan', preferredTransport });
      expect(calculateBudgetAndSplits(p.input).transportTwd).toBe(0);
      const legs = p.days.flatMap((d) => d.legs);
      expect(p.budget.transportTwd).toBe(localFaresTwd(p.days));
      expect(p.budget.transportTwd).toBe(legs.reduce((sum, l) => sum + l.groupTotalFareTwd, 0));
      expect(p.budget.transportTwd).toBeGreaterThan(0);
      for (const l of legs) expect(l.groupTotalFareTwd === 0).toBe(l.discountNotes.includes(WALK_NOTE));
      expect(
        proposeBudgetTradeoffs(p.input, [], undefined, 7, localFaresTwd(p.days), tripActivityCosts(p.days, p.input.group)).currentProjectedTotalTwd,
      ).toBe(p.budget.discountedTotalTwd);
    },
  );

  it('開車去回程列出油錢，加起來就是交通費', async () => {
    const p = await plan([['taichung', 2]], { origin: 'kaohsiung', preferredTransport: ['rental_car'] });
    const legs = p.days.flatMap((d) => d.legs);
    expect(legs[0].groupTotalFareTwd).toBeGreaterThan(300);
    expect(legs.at(-1)!.groupTotalFareTwd).toBe(legs[0].groupTotalFareTwd);
    expect(legs[0].discountNotes.join()).toContain('租車費和過路費另計');
    expect(p.budget.transportTwd).toBe(legs.reduce((sum, l) => sum + l.groupTotalFareTwd, 0));
  });

  it('開車的油錢算每台車，不算每個人', async () => {
    const group = { ...mockPenghuTripPlan.input.group, collegeStudent: 0, senior65Plus: 0, child3To12: 0 };
    const fuel = async (adult: number) => {
      const p = await plan([['tainan', 2]], {
        origin: 'tainan',
        preferredTransport: ['rental_car'],
        group: { ...group, adult },
      });
      return p.budget.transportTwd;
    };
    const [two, five, six] = [await fuel(2), await fuel(5), await fuel(6)];
    expect(five).toBe(two);
    expect(six).toBe(two * 2);
  });
});
