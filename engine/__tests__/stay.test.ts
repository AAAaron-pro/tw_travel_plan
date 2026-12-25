import { describe, expect, it } from 'vitest';
import { loadSpotsByRegion } from '../../data/curated/index';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import { TripPlanResultSchema } from '../../schema/trip';
import { addBreakfast, bookedNights, MOVE_HOTEL_NOTE, nightsToExtend, generateCompleteTripPlan, localFaresTwd, MORNING_MOVE_NOTE, pickBreakfast, setStay, STAY_BACK_NOTE, STAY_OUT_NOTE } from '../index';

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
    const next = setStay(plan, [1], hotel);
    TripPlanResultSchema.parse(next);
    expect(next.days[0].legs.at(-1)).toMatchObject({ to: hotel.name, from: next.days[0].stops.at(-1)!.spot.name });
    expect(next.days[0].legs.at(-1)!.discountNotes).toContain(STAY_BACK_NOTE);
    expect(next.days[1].legs[0]).toMatchObject({ from: hotel.name, to: next.days[1].stops[0].spot.name });
    // 離第一站遠的用長途移動的說明
    expect([STAY_OUT_NOTE, `${MORNING_MOVE_NOTE}（時間為估計）`]).toContain(next.days[1].legs[0].discountNotes[0]);
    expect(next.days[1].googleMapsRouteUrl).toContain('origin=');
    expect(next.budget.discountedTotalTwd - plan.budget.discountedTotalTwd)
      .toBe(localFaresTwd(next.days) - localFaresTwd(plan.days));
    const back = setStay(next, [1], null);
    expect(back.input.stays).toBeUndefined();
    expect(back.budget.discountedTotalTwd - plan.budget.discountedTotalTwd)
      .toBe(localFaresTwd(back.days) - localFaresTwd(plan.days));
    expect(JSON.stringify(back)).not.toContain(hotel.name);
  });

  it('每晚可以住不同間：只動那一晚，當天從前一間走到下一間，並提醒行李', async () => {
    const { plan } = await setup();
    const other = { ...hotel, name: '安平旅館', town: '安平區', lat: 23.0, lng: 120.16 };
    const one = setStay(plan, [1], hotel);
    expect(one.input.stays?.map((s) => s.dayIndex)).toEqual([1]);
    expect(nightsToExtend(one, 1)).toEqual([2]);

    const both = setStay(one, [2], other);
    expect(both.input.stays?.map((s) => s.name)).toEqual([hotel.name, other.name]);
    expect(nightsToExtend(both, 1)).toEqual([]);
    const day2 = both.days[1];
    expect(day2.legs[0].from).toBe(hotel.name);
    expect(day2.legs[0].discountNotes).toContain(`${MOVE_HOTEL_NOTE}，行李可以先拿到下一間寄放`);
    expect(day2.legs.at(-1)!.to).toBe(other.name);
    expect(both.days[2].legs[0].from).toBe(other.name);

    // 換掉第 1 晚不影響第 2 晚；取消第 2 晚不影響第 1 晚
    expect(setStay(both, [1], { ...hotel, name: '第三間' }).input.stays?.map((s) => s.name)).toEqual(['第三間', other.name]);
    expect(setStay(both, [2], null).input.stays?.map((s) => s.name)).toEqual([hotel.name]);

    const stayed = setStay(one, nightsToExtend(one, 1), hotel);
    expect(bookedNights(stayed, 2)).toEqual([1, 2]);
    expect(JSON.stringify(stayed)).not.toContain(MOVE_HOTEL_NOTE);
  });

  it('換當晚住處時，早上已排好的早餐留在第一站', async () => {
    const { plan, spots } = await setup();
    const one = setStay(plan, [1], hotel);
    const fed = addBreakfast(one, 2, pickBreakfast(one, 2, spots)[0].spot);
    const moved = setStay(fed, [2], { ...hotel, name: '安平旅館', lat: 23.0, lng: 120.16 });
    expect(moved.days[1].stops[0].stopId).toBe(fed.days[1].stops[0].stopId);
    expect(moved.days[1].stops).toHaveLength(fed.days[1].stops.length);
    // 早餐是照第 1 晚的住處挑的，換掉第 1 晚就拿掉
    expect(setStay(moved, [1], null).days[1].stops).toHaveLength(one.days[1].stops.length);
  });

  it('早餐排在隔天第一站，不會重複加', async () => {
    const { plan, spots } = await setup();
    const next = setStay(plan, [1], hotel);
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
