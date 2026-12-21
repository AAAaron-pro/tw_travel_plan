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

  it('同地區同時有 curated 與 gov_open 且無偏好標籤時，第 1 天優先排 curated（不受 id 字典序影響）', () => {
    const sample: CuratedSpot[] = [
      {
        id: 'gov-001',
        region: 'tainan',
        name: '開放資料景點甲',
        category: 'sightseeing',
        lat: 22.99,
        lng: 120.2,
        stayMinutes: 75,
        closedDays: [],
        isIndoor: false,
        wheelchairAndStrollerFriendly: false,
        estimatedCostTwd: 100,
        source: 'gov_open',
      },
      {
        id: 'gov-002',
        region: 'tainan',
        name: '開放資料景點乙',
        category: 'sightseeing',
        lat: 22.995,
        lng: 120.205,
        stayMinutes: 75,
        closedDays: [],
        isIndoor: false,
        wheelchairAndStrollerFriendly: false,
        estimatedCostTwd: 100,
        source: 'gov_open',
      },
      {
        id: 'tn-curated-1',
        region: 'tainan',
        name: '精選景點一',
        category: 'sightseeing',
        lat: 22.9347,
        lng: 120.2261,
        stayMinutes: 90,
        closedDays: [],
        isIndoor: true,
        wheelchairAndStrollerFriendly: true,
        estimatedCostTwd: 200,
        source: 'curated',
      },
      {
        id: 'tn-curated-2',
        region: 'tainan',
        name: '精選景點二',
        category: 'sightseeing',
        lat: 23.0016,
        lng: 120.1606,
        stayMinutes: 75,
        closedDays: [],
        isIndoor: false,
        wheelchairAndStrollerFriendly: true,
        estimatedCostTwd: 70,
        source: 'curated',
      },
    ];
    const tainanInput: TripInput = {
      ...base,
      destination: 'tainan',
      days: 2,
      pace: 'relaxed',
      preferredTags: undefined,
      mustVisit: undefined,
    };
    const perDay = idsOf(buildDayPlans(tainanInput, sample));
    // 當天順序會依遠近重排，所以只檢查兩個精選都排進第 1 天、且第 1 站是精選
    expect(perDay[0]).toEqual(expect.arrayContaining(['tn-curated-1', 'tn-curated-2']));
    expect(perDay[0][0]).toBe('tn-curated-1');
  });
});
