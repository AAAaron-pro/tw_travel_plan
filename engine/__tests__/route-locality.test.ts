import { describe, expect, it } from 'vitest';
import { buildDayPlans, distanceKm, estimateLocalLeg } from '../planner';
import { CURATED_SPOTS } from '../../data/curated/index';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import type { RegionCode, TripInput } from '../../schema/trip';

const REGIONS: RegionCode[] = [
  'penghu', 'xiaoliuqiu', 'taipei', 'tainan', 'hualien_taitung',
  'kinmen', 'matsu', 'green_island', 'orchid_island',
];

const tripTo = (destination: RegionCode): TripInput => ({
  ...mockPenghuTripPlan.input,
  destination,
  days: 3,
  pace: 'balanced',
  mustVisit: undefined,
  // 故意只勾高鐵：區域內移動仍不該被標成高鐵
  preferredTransport: ['hsr'],
});

const maxPairKm = (pts: { lat: number; lng: number }[]) => {
  let max = 0;
  for (const a of pts) for (const b of pts) max = Math.max(max, distanceKm(a, b));
  return max;
};

describe('排程順路（P0-1）', () => {
  it('花東 3 天：同一天任兩站相距不超過 40 公里（不會台東花蓮來回跑）', () => {
    const days = buildDayPlans(tripTo('hualien_taitung'), CURATED_SPOTS);
    for (const d of days) {
      expect(maxPairKm(d.stops.map((s) => s.spot))).toBeLessThanOrEqual(40);
    }
  });

  it('各區景點之間的移動不用高鐵、飛機、船，車程隨距離變長', () => {
    for (const region of REGIONS) {
      for (const d of buildDayPlans(tripTo(region), CURATED_SPOTS)) {
        const intraLegs = d.legs.filter(
          (l) => !l.discountNotes.some((n) => n.includes('去回程')),
        );
        for (const leg of intraLegs) {
          expect(['hsr', 'domestic_air', 'ferry']).not.toContain(leg.mode);
        }
      }
    }
    const near = estimateLocalLeg({ lat: 23.99, lng: 121.6 }, { lat: 23.995, lng: 121.605 }, ['rental_car']);
    const far = estimateLocalLeg({ lat: 23.99, lng: 121.6 }, { lat: 23.1, lng: 121.2 }, ['rental_car']);
    expect(near.minutes).toBeLessThan(far.minutes);
    expect(far.minutes).toBeGreaterThanOrEqual(120);
  });

  it('YouBike 只用在 5 公里內；景點之間不標台鐵（兩點不一定有車站）', () => {
    const a = { lat: 22.99, lng: 120.2 };
    expect(estimateLocalLeg(a, { lat: 22.995, lng: 120.205 }, ['youbike', 'tra']).mode).toBe('youbike');
    expect(estimateLocalLeg(a, { lat: 23.3, lng: 120.3 }, ['youbike', 'tra']).mode).toBe('taiwan_tourist_shuttle');
  });

  it('當天順序由近到遠接續，不折返：每一站的下一站是剩下的點中最近的', () => {
    // 有營業時間時會為了開門調整順序，這裡只看順路
    const alwaysOpen = CURATED_SPOTS.map((s) => ({ ...s, openHours: [{ open: '00:00', close: '24:00' }] }));
    for (const region of REGIONS) {
      for (const d of buildDayPlans(tripTo(region), alwaysOpen)) {
        const pts = d.stops.map((s) => s.spot);
        for (let i = 0; i + 2 < pts.length; i++) {
          const next = distanceKm(pts[i], pts[i + 1]);
          for (const later of pts.slice(i + 2)) {
            expect(next).toBeLessThanOrEqual(distanceKm(pts[i], later) + 1e-9);
          }
        }
      }
    }
  });
});
