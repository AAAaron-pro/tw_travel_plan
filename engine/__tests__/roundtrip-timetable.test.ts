import { describe, expect, it } from 'vitest';
import { buildDayPlans, FERRY_TIMETABLE_NOTE, ROUNDTRIP_LEG_NOTE } from '../planner';
import { CURATED_SPOTS } from '../../data/curated/index';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import type { DayPlan, OriginRegion, RegionCode, TransportPreference } from '../../schema/trip';

const plan = (
  origin: OriginRegion,
  destination: RegionCode,
  days: number,
  preferredTransport: TransportPreference[],
) =>
  buildDayPlans(
    { ...mockPenghuTripPlan.input, origin, destination, days, mustVisit: undefined, preferredTransport },
    CURATED_SPOTS,
  );

const roundtrip = (d: DayPlan) => d.legs.filter((l) => l.discountNotes.includes(ROUNDTRIP_LEG_NOTE));

describe('去回程船班照時刻表', () => {
  it('高雄→澎湖搭船：去程 09:00 開、13:30 到，第 1 天景點到港後才開始', () => {
    const days = plan('kaohsiung', 'penghu', 3, ['ferry', 'scooter']);
    const [out] = roundtrip(days[0]);
    expect(out).toMatchObject({ mode: 'ferry', departureTime: '09:00', arrivalTime: '13:30' });
    expect(out.discountNotes).toContain(FERRY_TIMETABLE_NOTE);
    expect(days[0].stops[0].startTime >= '14:00').toBe(true);
  });

  it('北北基→馬祖：夜航船標前一晚出發，最後一天景點在回程船前 1 小時結束', () => {
    const days = plan('taipei_keelung', 'matsu', 2, ['ferry']);
    const [out] = roundtrip(days[0]);
    expect(out).toMatchObject({ departureTime: '22:00', arrivalTime: '06:30' });
    expect(out.discountNotes).toContain('前一晚出發的夜航船');
    const last = days[days.length - 1];
    const back = roundtrip(last).at(-1)!;
    expect(back.departureTime).toBe('09:30');
    expect(last.stops.every((s) => s.endTime <= '08:30')).toBe(true);
    expect(back.from).not.toBe('matsu');
  });
});

describe('同區出發不排去回程', () => {
  it('台南→台南：沒有跨區去回程段', () => {
    const days = plan('tainan', 'tainan', 2, ['rental_car']);
    expect(days.flatMap(roundtrip)).toHaveLength(0);
  });

  it('北北基→台南：仍有去回程段', () => {
    const days = plan('taipei_keelung', 'tainan', 2, ['hsr']);
    expect(roundtrip(days[0])).toHaveLength(1);
    expect(roundtrip(days[1])).toHaveLength(1);
  });
});
