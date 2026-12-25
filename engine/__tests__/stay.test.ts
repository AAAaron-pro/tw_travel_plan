import { describe, expect, it } from 'vitest';
import { loadSpotsByRegion } from '../../data/curated/index';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import { TripPlanResultSchema } from '../../schema/trip';
import { addBreakfast, generateCompleteTripPlan, localFaresTwd, MORNING_MOVE_NOTE, pickBreakfast, setStay, STAY_BACK_NOTE, STAY_OUT_NOTE } from '../index';

const hotel = { name: '測試旅館', city: '臺南市', town: '中西區', lat: 22.992, lng: 120.2 };
const setup = async () => {
  const spots = await loadSpotsByRegion('tainan');
  const plan = generateCompleteTripPlan(
    {
      ...mockPenghuTripPlan.input, origin: 'taipei_keelung', destination: 'tainan', days: 3, startDate: '2027-01-12',
      mustVisit: undefined, lodgingTier: 'standard', preferredTransport: ['hsr', 'taiwan_tourist_shuttle'],
    },
    spots,
  );
  return { spots, plan };
};

describe('先選定住處', () => {
  it('當晚回住處、隔天從住處出發，車資算進總花費；取消就還原', async () => {
    const { plan } = await setup();
    const next = setStay(plan, 1, 'tainan', hotel);
    TripPlanResultSchema.parse(next);
    expect(next.days[0].legs.at(-1)).toMatchObject({ to: hotel.name, from: next.days[0].stops.at(-1)!.spot.name });
    expect(next.days[0].legs.at(-1)!.discountNotes).toContain(STAY_BACK_NOTE);
    expect(next.days[1].legs[0]).toMatchObject({ from: hotel.name, to: next.days[1].stops[0].spot.name });
    // 離第一站遠的用長途移動的說明
    expect([STAY_OUT_NOTE, `${MORNING_MOVE_NOTE}（時間為估計）`]).toContain(next.days[1].legs[0].discountNotes[0]);
    expect(next.days[1].googleMapsRouteUrl).toContain('origin=');
    expect(next.budget.discountedTotalTwd - plan.budget.discountedTotalTwd)
      .toBe(localFaresTwd(next.days) - localFaresTwd(plan.days));
    const back = setStay(next, 1, 'tainan', null);
    expect(back.input.stays).toBeUndefined();
    expect(back.budget.discountedTotalTwd - plan.budget.discountedTotalTwd)
      .toBe(localFaresTwd(back.days) - localFaresTwd(plan.days));
    expect(JSON.stringify(back)).not.toContain(hotel.name);
  });

  it('早餐排在隔天第一站，不會重複加', async () => {
    const { plan, spots } = await setup();
    const next = setStay(plan, 1, 'tainan', hotel);
    const picks = pickBreakfast(next, 2, spots);
    expect(picks.length).toBeGreaterThan(0);
    const after = addBreakfast(next, 2, picks[0].spot);
    TripPlanResultSchema.parse(after);
    expect(after.days[1].stops[0].spot.id).toBe(picks[0].spot.id);
    expect(after.days[1].stops[0].startTime >= '07:00').toBe(true);
    expect(after.days[1].stops).toHaveLength(next.days[1].stops.length + 1);
    expect(addBreakfast(after, 2, picks[0].spot)).toBe(after);
    expect(pickBreakfast(after, 2, spots)).toEqual([]);
  });
});
