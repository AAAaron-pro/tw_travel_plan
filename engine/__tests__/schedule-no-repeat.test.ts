import { describe, expect, it } from 'vitest';
import { buildDayPlans } from '../planner';
import { CURATED_SPOTS } from '../../data/curated/index';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import type { CuratedSpot, TripInput } from '../../schema/trip';

const base: TripInput = { ...mockPenghuTripPlan.input, days: 3, pace: 'balanced', mustVisit: undefined };
const idsOf = (days: ReturnType<typeof buildDayPlans>) => days.map((d) => d.stops.map((s) => s.spot.id));

describe('排程跨天不重複（#25）', () => {
  it('澎湖 3 天：同一個景點不會出現在兩天', () => {
    const perDay = idsOf(buildDayPlans(base, CURATED_SPOTS));
    const all = perDay.flat();
    expect(new Set(all).size).toBe(all.length);
    expect(perDay[0].length).toBeGreaterThan(0);
    expect(perDay[1].length).toBeGreaterThan(0);
  });

  it('景點不夠時少排，不重複；整趟用完的那天才借用，且不是空的', () => {
    const tiny: CuratedSpot[] = CURATED_SPOTS.filter((s) => s.region === 'penghu').slice(0, 5);
    const perDay = idsOf(buildDayPlans(base, tiny));
    // 5 個點、每天上限 4 站：第 1 天 4 站、第 2 天剩 1 站，前兩天不重複
    expect(perDay[0].length + perDay[1].length).toBe(5);
    expect(new Set([...perDay[0], ...perDay[1]]).size).toBe(5);
    // 第 3 天沒有新點，回頭借用但不留空，且避開第 2 天排過的點
    expect(perDay[2].length).toBeGreaterThan(0);
    expect(perDay[2].some((id) => perDay[1].includes(id))).toBe(false);
  });
});
