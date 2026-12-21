import { describe, expect, it } from 'vitest';
import { engineMutations } from '../lib/engineAdapter';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import type { RegionCode, TripInput } from '../../schema/trip';

const NEW_REGIONS: RegionCode[] = [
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
  it.each(NEW_REGIONS)('%s 每天都排得出景點，且不拿文化資產碑墓或一般餐廳湊數', async (region) => {
    const plan = await engineMutations.generatePlan(tripTo(region));
    for (const day of plan.days) {
      expect(day.stops.length).toBeGreaterThan(0);
      for (const stop of day.stops) {
        expect(stop.spot.region).toBe(region);
        expect(stop.spot.id.startsWith('boch-')).toBe(false);
        expect(stop.spot.category === 'food' && stop.spot.source !== 'curated').toBe(false);
      }
    }
  });
});
