import { describe, expect, it } from 'vitest';
import { loadSpotsByRegion } from '../../data/curated/index';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import type { RegionCode, TripInput } from '../../schema/trip';
import { generateCompleteTripPlan } from '../index';
import { isOpenAt } from '../openHours';
import { distanceKm, hhMmToMinutes, isProperMeal, pickRainBackupSpot } from '../planner';

const plan = async (destination: RegionCode, over: Partial<TripInput> = {}) =>
  generateCompleteTripPlan(
    { ...mockPenghuTripPlan.input, destination, days: 3, startDate: '2027-03-13', mustVisit: undefined, ...over },
    await loadSpotsByRegion(destination),
  );
const REGIONS: RegionCode[] = ['taipei', 'tainan', 'hualien_taitung'];

describe('在地店家排進行程', () => {
  it('每趟都有在地店家，但不會蓋過景點；酒吧不自動排', async () => {
    for (const region of REGIONS) {
      const stops = (await plan(region)).days.flatMap((d) => d.stops);
      const locals = stops.filter((s) => s.spot.isLocalPick);
      expect(locals.length, region).toBeGreaterThan(0);
      expect(stops.filter((s) => !s.spot.isLocalPick).length, region).toBeGreaterThanOrEqual(stops.length / 3);
      expect(locals.filter((s) => s.spot.isActivity && s.spot.category === 'food')).toEqual([]);
    }
  });

  it('想多吃一點時，夜市不會被擠到白天，兩頓正餐也不會連著吃', async () => {
    for (const region of REGIONS) {
      for (const day of (await plan(region, { foodBalance: 'more_food' })).days) {
        const market = day.stops.find((s) => s.spot.tags?.includes('night_market'));
        if (market) expect(market.startTime >= '16:00', `${region} ${market.spot.name} ${market.startTime}`).toBe(true);
        const meals = day.stops.filter((s) => isProperMeal(s.spot)).map((s) => hhMmToMinutes(s.startTime));
        if (meals.length > 1) expect(meals[1] - meals[0], `${region} 第 ${day.dayIndex} 天`).toBeGreaterThanOrEqual(120);
      }
    }
  });

  it('一天最多兩頓正餐，中間至少隔兩個半小時', async () => {
    for (const region of [...REGIONS, 'taichung', 'yilan', 'kaohsiung'] as RegionCode[]) {
      for (const foodBalance of [undefined, 'more_food'] as const) {
        for (const day of (await plan(region, { foodBalance, startDate: '2027-01-04' })).days) {
          const meals = day.stops.filter((s) => isProperMeal(s.spot)).map((s) => hhMmToMinutes(s.startTime));
          const label = `${region} ${foodBalance ?? '沒指定'} 第 ${day.dayIndex} 天`;
          expect(meals.length, label).toBeLessThanOrEqual(2);
          if (meals.length === 2) expect(meals[1] - meals[0], label).toBeGreaterThanOrEqual(150);
        }
      }
    }
  });

  it('雨天備案不會叫人改去吃一頓正餐，也不會之後又排進行程', async () => {
    const spots = await loadSpotsByRegion('pingtung');
    for (const s of spots.filter((x) => !x.isIndoor && x.category === 'sightseeing')) {
      const backup = pickRainBackupSpot(s, spots, new Set());
      if (backup) expect(isProperMeal(backup), `${s.name} → ${backup.name}`).toBe(false);
    }
    const { days } = await plan('pingtung');
    const stops = days.flatMap((d) => d.stops);
    const ids = new Set(stops.map((s) => s.spot.id));
    expect(stops.filter((s) => s.backupSpot && ids.has(s.backupSpot.id))).toEqual([]);
  });

  it('不為了小店繞遠路，到的時候有開', async () => {
    for (const region of REGIONS) {
      for (const day of (await plan(region)).days) {
        day.stops.forEach((s, i) => {
          if (!s.spot.isLocalPick) return;
          expect(isOpenAt(s.spot, hhMmToMinutes(s.startTime), day.weekday), s.spot.name).toBe(true);
          if (i > 0) expect(distanceKm(day.stops[i - 1].spot, s.spot), s.spot.name).toBeLessThan(25);
        });
      }
    }
  });
});
