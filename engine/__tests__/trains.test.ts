import { describe, expect, it } from 'vitest';
import { CURATED_SPOTS } from '../../data/curated/index';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import type { DayPlan, OriginRegion, RegionCode } from '../../schema/trip';
import { mergePreservingRoundtripLegs } from '../mutations';
import { buildDayPlans } from '../planner';
import { firstTrainAfter, lastTrainArrivingBy, trainsBetween, type Train } from '../trains';

const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const train = (departureTime: string, arrivalTime: string): Train => ({
  trainNo: departureTime, trainType: '自強', fromStation: '甲', toStation: '乙',
  departureTime, arrivalTime, minutes: min(arrivalTime) - min(departureTime),
});
const plan = (origin: OriginRegion, destination: RegionCode, days = 2, mode: 'tra' | 'hsr' = 'tra') =>
  buildDayPlans(
    {
      ...mockPenghuTripPlan.input, origin, destination, days, startDate: '2027-01-12',
      mustVisit: undefined, preferredTransport: [mode, 'taiwan_tourist_shuttle'],
    },
    CURATED_SPOTS,
  );
const trainLeg = (day: DayPlan) => day.legs.filter((l) => l.train);

describe('挑車次', () => {
  const list = [train('07:00', '10:00'), train('07:30', '09:30'), train('08:00', '11:00')];
  it('最早到的優先，不是最早開的', () => {
    expect(firstTrainAfter(list, '06:30')?.departureTime).toBe('07:30');
    expect(firstTrainAfter(list, '07:31')?.departureTime).toBe('08:00');
    expect(firstTrainAfter(list, '08:01')).toBeUndefined();
  });
  it('趕得上的裡面挑最晚出發的', () => {
    expect(lastTrainArrivingBy(list, '10:00')?.departureTime).toBe('07:30');
    expect(lastTrainArrivingBy(list, '09:00')).toBeUndefined();
  });
  it('方向相反、同一站、沒有車站都不會給車', () => {
    const there = trainsBetween('tra', '台北', '花蓮', 2);
    const back = trainsBetween('tra', '花蓮', '台北', 2);
    expect(there.length).toBeGreaterThan(10);
    expect(there.some((t) => back.some((b) => b.trainNo === t.trainNo))).toBe(false);
    expect(trainsBetween('tra', '台北', '台北', 2)).toEqual([]);
    expect(trainsBetween('tra', undefined, '台北', 2)).toEqual([]);
    expect(trainsBetween('ferry', '台北', '花蓮', 2)).toEqual([]);
  });
});

describe('去回程照台鐵車次', () => {
  it('北北基→花東：到站後來得及到第一站，回程在最後一站之後開', () => {
    const days = plan('taipei_keelung', 'hualien_taitung');
    const [out] = trainLeg(days[0]);
    const [back] = trainLeg(days[1]).slice(-1);
    expect(out.train?.fromStation).toBe('台北');
    expect(back.train?.toStation).toBe('台北');
    expect(out.arrivalTime! < days[0].stops[0].startTime).toBe(true);
    expect(back.departureTime! >= days[1].stops.at(-1)!.endTime).toBe(true);
    expect(out.estimatedMinutes).toBe(min(out.arrivalTime!) - min(out.departureTime!));
  });

  it('刪掉最後一站，回程改搭早一點的車', () => {
    const day = plan('taipei_keelung', 'tainan')[1];
    const before = trainLeg(day).at(-1)!;
    const stops = day.stops.slice(0, 1);
    const after = mergePreservingRoundtripLegs(day, 1, 2, stops, []).at(-1)!;
    expect(after.train).toBeDefined();
    expect(after.departureTime! < before.departureTime!).toBe(true);
    expect(after.departureTime! >= stops[0].endTime).toBe(true);
  });
});

describe('去回程照高鐵車次', () => {
  it('北北基→台南：搭高鐵直達車，來得及玩也趕得上回程', () => {
    const days = plan('taipei_keelung', 'tainan', 2, 'hsr');
    const out = trainLeg(days[0])[0];
    const back = trainLeg(days[1]).at(-1)!;
    expect([out.train, back.train]).toMatchObject([
      { trainType: '高鐵', fromStation: '台北', toStation: '台南' },
      { trainType: '高鐵', fromStation: '台南', toStation: '台北' },
    ]);
    expect(out.arrivalTime! < days[0].stops[0].startTime).toBe(true);
    expect(back.departureTime! >= days[1].stops.at(-1)!.endTime).toBe(true);
  });

  it('高雄和屏東之間勾高鐵也改搭台鐵', () => {
    for (const [from, to] of [['kaohsiung', 'pingtung'], ['pingtung', 'kaohsiung']] as const) {
      const legs = plan(from, to, 2, 'hsr').flatMap((d) => d.legs);
      expect(legs.some((l) => l.mode === 'hsr')).toBe(false);
      expect(legs[0].mode).toBe('tra');
      expect(legs[0].groupTotalFareTwd).toBeGreaterThan(0);
    }
  });
});
