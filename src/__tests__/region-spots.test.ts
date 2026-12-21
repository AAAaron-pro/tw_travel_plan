import { describe, expect, it } from 'vitest';
import { engineMutations } from '../lib/engineAdapter';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import type { RegionCode, TripInput } from '../../schema/trip';

const TEST_REGIONS: RegionCode[] = [
  'taipei', 'hualien_taitung',
  'new_taipei', 'keelung', 'taoyuan', 'hsinchu', 'miaoli', 'taichung', 'changhua',
  'nantou', 'yunlin', 'chiayi', 'kaohsiung', 'pingtung', 'yilan',
];

const tripTo = (destination: RegionCode): TripInput => ({
  ...mockPenghuTripPlan.input,
  destination,
  days: 3,
  mustVisit: undefined,
  avoidRainOutdoor: false,
  preferredTransport: ['rental_car'],
});

describe('分區景點接上排程', () => {
  it.each(TEST_REGIONS)('%s 每天都排得出景點，無重複、且不拿文化資產碑墓或一般餐廳湊數', async (region) => {
    const plan = await engineMutations.generatePlan(tripTo(region));
    const seen = new Set<string>();
    for (const day of plan.days) {
      expect(day.stops.length).toBeGreaterThan(0);
      for (const stop of day.stops) {
        expect(stop.spot.region).toBe(region);
        expect(seen.has(stop.spot.id)).toBe(false);
        seen.add(stop.spot.id);
        expect(
          stop.spot.id.startsWith('boch-') &&
            (/墓|碑|塚|宗祠|家廟|公廳|牌坊/.test(stop.spot.name) || (stop.spot.popularity ?? 0) < 50)
        ).toBe(false);
        expect(stop.spot.category === 'food' && stop.spot.source !== 'curated').toBe(false);
      }
    }
  });
});
