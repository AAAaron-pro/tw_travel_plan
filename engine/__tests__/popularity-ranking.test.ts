import { describe, expect, it } from 'vitest';
import { buildDayPlans } from '../planner';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import type { CuratedSpot } from '../../schema/trip';

const baseSpot = (overrides: Partial<CuratedSpot>): CuratedSpot => ({
  id: 's-base',
  region: 'yilan',
  name: '測試景點',
  category: 'sightseeing',
  lat: 24.75,
  lng: 121.75,
  stayMinutes: 60,
  closedDays: [],
  isIndoor: false,
  wheelchairAndStrollerFriendly: false,
  estimatedCostTwd: 0,
  source: 'gov_open',
  ...overrides,
});

describe('engine/planner.ts popularity 排序升級', () => {
  it('有 popularity 時優先依分數高低排入，不受 id 前綴或來源限制', () => {
    const spots: CuratedSpot[] = [
      baseSpot({ id: 'gov-low', name: '低分觀光署點', source: 'gov_open', popularity: 40, lat: 24.75, lng: 121.75 }),
      baseSpot({ id: 'boch-high', name: '高分國定古蹟', source: 'gov_open', popularity: 92, lat: 24.755, lng: 121.755 }),
      baseSpot({ id: 'osm-mid', name: '中分熱門地標', source: 'osm', popularity: 75, lat: 24.76, lng: 121.76 }),
      baseSpot({ id: 'cur-lower', name: '較低分手選點', source: 'curated', popularity: 60, lat: 24.765, lng: 121.765 }),
    ];

    const days = buildDayPlans(
      {
        ...mockPenghuTripPlan.input,
        destination: 'yilan',
        days: 1,
        pace: 'relaxed',
        mustVisit: undefined,
        avoidRainOutdoor: false,
        preferredTransport: ['rental_car'],
        group: { ...mockPenghuTripPlan.input.group, adult: 2, senior65Plus: 0, child3To12: 0, infantUnder3: 0 },
      },
      spots
    );

    const pickedNames = days[0].stops.map((s) => s.spot.name);
    // relaxed 每日 3 站，必須挑中 92、75、60，排除 40
    expect(pickedNames).toContain('高分國定古蹟');
    expect(pickedNames).toContain('中分熱門地標');
    expect(pickedNames).toContain('較低分手選點');
    expect(pickedNames).not.toContain('低分觀光署點');
  });

  it('缺少 popularity 欄位時，仍安全回退舊來源層級排序', () => {
    const spots: CuratedSpot[] = [
      baseSpot({ id: 'boch-legacy', name: '無分數文資', source: 'gov_open', lat: 24.75, lng: 121.75 }),
      baseSpot({ id: 'cur-legacy', name: '無分數精選', source: 'curated', lat: 24.751, lng: 121.751 }),
      baseSpot({ id: 'gov-legacy', name: '無分數觀光署', source: 'gov_open', lat: 24.752, lng: 121.752 }),
    ];

    const days = buildDayPlans(
      {
        ...mockPenghuTripPlan.input,
        destination: 'yilan',
        days: 1,
        pace: 'relaxed',
        mustVisit: undefined,
        avoidRainOutdoor: false,
        preferredTransport: ['rental_car'],
        group: { ...mockPenghuTripPlan.input.group, adult: 2, senior65Plus: 0, child3To12: 0, infantUnder3: 0 },
      },
      spots
    );

    expect(days[0].stops[0].spot.name).toBe('無分數精選');
  });
});
