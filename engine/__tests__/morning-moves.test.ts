import { describe, expect, it } from 'vitest';
import { loadSpotsByRegion } from '../../data/curated/index';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import { TripPlanResultSchema, type DayPlan, RegionCode, TransportPreference } from '../../schema/trip';
import { generateCompleteTripPlan } from '../index';
import { reorderDayStops } from '../mutations';
import { distanceKm, estimateShuttleMinutes, MORNING_MOVE_NOTE } from '../planner';
import { calculateBudgetAndSplits } from '../pricing';

const plan = async (destination: RegionCode, preferredTransport: TransportPreference[], days = 4) =>
  generateCompleteTripPlan(
    {
      ...mockPenghuTripPlan.input, origin: 'taipei_keelung', destination, days, startDate: '2027-01-12',
      mustVisit: undefined, preferredTransport,
    },
    await loadSpotsByRegion(destination),
  );
const morningLeg = (d: DayPlan) => d.legs.find((l) => l.discountNotes[0]?.startsWith(MORNING_MOVE_NOTE));
const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

describe('隔天早上的長途移動', () => {
  it.each(['hualien_taitung', 'pingtung', 'kaohsiung', 'yunlin'] as RegionCode[])(
    '%s：離得遠就列出來，而且來得及到第一站',
    async (region) => {
      for (const pref of [['tra', 'taiwan_tourist_shuttle'], ['rental_car']] as TransportPreference[][]) {
        const { days } = await plan(region, pref);
        days.slice(1).forEach((day, i) => {
          const from = days[i].stops.at(-1)!.spot;
          const first = day.stops[0];
          const needed = estimateShuttleMinutes([from], first.spot, pref);
          const leg = morningLeg(day);
          expect(Boolean(leg), `${region} 第 ${day.dayIndex} 天`).toBe(needed >= 40);
          if (!leg) return;
          expect(leg.from).toBe(from.name);
          expect(leg.departureTime! >= '08:00').toBe(true);
          expect(leg.arrivalTime! <= first.startTime).toBe(true);
          expect(min(leg.arrivalTime!) - min(leg.departureTime!)).toBe(leg.estimatedMinutes);
        });
      }
    },
  );

  it('花東 4 天一路往同一個方向走，不來回跑', async () => {
    const { days } = await plan('hualien_taitung', ['rental_car']);
    const lats = days.map((d) => d.stops[0].spot.lat);
    const sorted = [...lats].sort((a, b) => a - b);
    expect([sorted, [...sorted].reverse()]).toContainEqual(lats);
  });

  it('改前一天的最後一站，隔天早上的移動跟著更新，移回來就還原', async () => {
    const before = await plan('hualien_taitung', ['rental_car']);
    const target = before.days.find((d, i) => i > 0 && morningLeg(d))!;
    const prev = before.days[target.dayIndex - 2];
    const last = prev.stops.length - 1;
    const after = reorderDayStops(before, prev.dayIndex, last, last - 1);
    const newLast = after.days[prev.dayIndex - 1].stops.at(-1)!.spot;
    const leg = morningLeg(after.days[target.dayIndex - 1]);
    if (distanceKm(newLast, target.stops[0].spot) > 30) expect(leg?.from).toBe(newLast.name);
    expect(reorderDayStops(after, prev.dayIndex, last - 1, last).days).toEqual(before.days);
  });

  const morningFares = (days: DayPlan[]) => days.reduce((sum, d) => sum + (morningLeg(d)?.groupTotalFareTwd ?? 0), 0);

  it.each([['tra', 'taiwan_tourist_shuttle'], ['rental_car']] as TransportPreference[][])(
    '早上移動的車資算進總花費，改景點只補差額（%s）',
    async (...pref) => {
      const input = {
        ...mockPenghuTripPlan.input, origin: 'taipei_keelung' as const, destination: 'hualien_taitung' as const, days: 4,
        startDate: '2027-01-12', mustVisit: undefined, preferredTransport: pref,
        group: { ...mockPenghuTripPlan.input.group, adult: 2, senior65Plus: 1, infantUnder3: 1, disabled: 1, disabledCompanion: 1 },
      };
      const before = generateCompleteTripPlan(input, await loadSpotsByRegion('hualien_taitung'), undefined, undefined, 30);
      const base = calculateBudgetAndSplits(input, undefined, 30);
      const fares = morningFares(before.days);
      expect(fares).toBeGreaterThan(0);
      expect(before.budget.transportTwd).toBe(base.transportTwd + fares);
      expect(before.budget.discountedTotalTwd).toBe(base.discountedTotalTwd + fares);
      const infant = (b: typeof base) => b.perIdentitySplit.find((s) => s.identity === 'infantUnder3')!.transportPerPersonTwd;
      expect(infant(before.budget)).toBe(infant(base));

      const day = before.days.find((d, i) => i > 0 && morningLeg(d))!.dayIndex - 1;
      const last = before.days[day - 1].stops.length - 1;
      const after = reorderDayStops(before, day, last, 0);
      TripPlanResultSchema.parse(after);
      expect(after.budget.transportTwd).toBe(base.transportTwd + morningFares(after.days));
      expect(reorderDayStops(after, day, 0, last).budget).toEqual(before.budget);
    },
  );
});
