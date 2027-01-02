import { beforeAll, describe, expect, it } from 'vitest';
import { loadSpotsByRegion } from '../../data/curated/index';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import { TripPlanResultSchema, type DayPlan, type RegionCode, type TransportPreference, type TripPlanResult } from '../../schema/trip';
import { generateCompleteTripPlan } from '../index';
import { isOpenAt } from '../openHours';
import { hhMmToMinutes as at, isProperMeal, minutesToHhMm } from '../planner';
import { dayProgress, rescueDay, type Situation } from '../today';

const group = { ...mockPenghuTripPlan.input.group, adult: 2, senior65Plus: 0, child3To12: 0, infantUnder3: 0, disabled: 0, disabledCompanion: 0 };
const make = async (destination: RegionCode, days: number, preferredTransport: TransportPreference[]) =>
  generateCompleteTripPlan(
    { ...mockPenghuTripPlan.input, origin: 'taipei_keelung', destination, days, startDate: '2027-01-12', pace: 'packed', mustVisit: undefined, preferredTransport, group },
    await loadSpotsByRegion(destination),
  );

let trips: TripPlanResult[];
let tainan: TripPlanResult;
beforeAll(async () => {
  trips = await Promise.all([
    make('tainan', 3, ['hsr', 'taiwan_tourist_shuttle', 'youbike']),
    make('hualien_taitung', 3, ['tra', 'rental_car']),
    make('penghu', 3, ['domestic_air', 'scooter']),
    make('xiaoliuqiu', 2, ['ferry', 'hsr', 'scooter']),
  ]);
  tainan = trips[0];
});
const middle = (d: DayPlan) => Math.round((at(d.stops[1].startTime) + at(d.stops[1].endTime)) / 2);

describe('現在走到哪', () => {
  it('正在逛、在路上、還沒開始、走完了都分得出來', () => {
    const [day] = tainan.days;
    const inStop = dayProgress(day, at(day.stops[1].startTime));
    expect(inStop).toMatchObject({ visitedCount: 2, current: day.stops[1], next: day.stops[2] });
    const leg = day.legs.find((l) => l.to === day.stops[2].spot.name)!;
    expect(dayProgress(day, at(leg.departureTime!))).toMatchObject({ current: undefined, next: day.stops[2], leg, isOnTheWay: true });
    expect(dayProgress(day, 0)).toMatchObject({ visitedCount: 0, next: day.stops[0], isOnTheWay: false });
    const done = dayProgress(tainan.days[2], 23 * 60 + 50);
    expect(done.next).toBeUndefined();
    expect(done.leg?.train).toBeDefined();
  });
});

describe('有狀況時重排今天', () => {
  it('每個選項：去過的不動、時間不倒退、到的時候有開、別天和回程車票不變', () => {
    let checked = 0;
    for (const plan of trips) {
      for (const day of plan.days) {
        for (const now of [540, 660, 800, 945, 1080]) {
          const situations: Situation[] = [
            { kind: 'late', minutes: 30 },
            { kind: 'late', minutes: 90 },
            { kind: 'tired' },
            { kind: 'rain' },
            { kind: 'overslept', leaveAt: now + 30 },
          ];
          for (const situation of situations) {
            const { options, message } = rescueDay(plan, day.dayIndex, now, situation);
            expect(options.length > 0 || Boolean(message)).toBe(true);
            expect(options.length).toBeLessThanOrEqual(3);
            const visited = situation.kind === 'overslept' ? 0 : dayProgress(day, now).visitedCount;
            for (const { plan: next } of options) {
              checked++;
              expect(TripPlanResultSchema.safeParse(next).success).toBe(true);
              const after = next.days[day.dayIndex - 1];
              after.stops.forEach((stop, i) => {
                const prev = after.stops[i - 1];
                if (i < visited) expect(stop.startTime).toBe(day.stops[i].startTime);
                if (prev) {
                  expect(stop.startTime >= prev.endTime).toBe(true);
                  expect(after.legs.some((l) => l.from === prev.spot.name && l.to === stop.spot.name)).toBe(true);
                }
                const before = day.stops.find((s) => s.stopId === stop.stopId)!;
                if (i >= visited && isOpenAt(before.spot, at(before.startTime), day.weekday)) {
                  expect(isOpenAt(stop.spot, at(stop.startTime), day.weekday)).toBe(true);
                }
              });
              next.days.forEach((d, i) => {
                if (i !== day.dayIndex - 1) expect(d.stops).toEqual(plan.days[i].stops);
              });
              if (day.dayIndex === plan.days.length) {
                const [was, is] = [day.legs.at(-1)!, after.legs.at(-1)!];
                expect([is.departureTime, is.train?.trainNo]).toEqual([was.departureTime, was.train?.trainNo]);
              }
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(300);
  });

  it('會晚到：在這站待久一點，下一站往後延', () => {
    const day = tainan.days[1];
    const { options } = rescueDay(tainan, 2, middle(day), { kind: 'late', minutes: 60 });
    const next = options[0].plan.days[1];
    expect(at(next.stops[1].endTime)).toBe(at(day.stops[1].endTime) + 60);
  });

  it('最後一站拖太久，會說幾點前要去搭回程的車', () => {
    const day = tainan.days[2];
    const { options, message } = rescueDay(tainan, 3, at(day.stops.at(-1)!.startTime), { kind: 'late', minutes: 180 });
    expect(options).toEqual([]);
    expect(message).toMatch(/趕不上 .+次.*\d\d:\d\d 前就出發/);
  });

  it('第一天睡過頭會換晚一點的車，並提醒改票', () => {
    const { options } = rescueDay(tainan, 1, 9 * 60, { kind: 'overslept', leaveAt: 9 * 60 + 30 });
    for (const option of options) {
      const [out] = option.plan.days[0].legs;
      expect(out.departureTime! >= minutesToHhMm(10 * 60)).toBe(true);
      expect(option.points.join()).toContain(`${out.train!.trainNo} 次，已經買票的話要先改票`);
    }
    expect(options.length).toBeGreaterThan(0);
  });

  it('飛機趕不上時不亂排，請使用者先改票', () => {
    const { options, message } = rescueDay(trips[2], 1, 12 * 60, { kind: 'overslept', leaveAt: 12 * 60 + 30 });
    expect(options).toEqual([]);
    expect(message).toContain('先改票');
  });

  it('累了只逛兩站時，吃飯照舊；一定要去的會留著', () => {
    const sightsOf = (d: DayPlan) => d.stops.slice(1).filter((s) => !isProperMeal(s.spot));
    // 只有三個景點時，「只逛兩站」和「少去一站」是同一件事，不會另外列
    const day = tainan.days.find((d) => sightsOf(d).length > 3)!;
    const sights = sightsOf(day);
    const least = [...sights].sort((a, b) => (a.spot.popularity ?? 0) - (b.spot.popularity ?? 0))[0];
    const plan = { ...tainan, input: { ...tainan.input, mustVisit: [{ kind: 'library' as const, spotId: least.spot.id }] } };
    const { options } = rescueDay(plan, day.dayIndex, at(day.stops[0].startTime), { kind: 'tired' });
    const few = options.find((o) => o.id === 'few')!.plan.days[day.dayIndex - 1].stops;
    expect(few.map((s) => s.spot.id)).toContain(least.spot.id);
    expect(few.some((s) => isProperMeal(s.spot))).toBe(true);
    expect(few.slice(1).filter((s) => !isProperMeal(s.spot))).toHaveLength(2);
  });

  it('下雨只換後面的戶外景點', () => {
    const swaps = trips.flatMap((plan) =>
      plan.days.flatMap((day) => {
        const { options } = rescueDay(plan, day.dayIndex, at(day.stops[0].startTime), { kind: 'rain' });
        const indoor = options.find((o) => o.id === 'indoor');
        return indoor ? [{ day, stops: indoor.plan.days[day.dayIndex - 1].stops }] : [];
      }),
    );
    expect(swaps.length).toBeGreaterThan(0);
    for (const { day, stops } of swaps) {
      expect(stops[0].spot.id).toBe(day.stops[0].spot.id);
      expect(stops.slice(1).some((s) => s.isUsingBackup && s.spot.isIndoor)).toBe(true);
    }
  });
});
