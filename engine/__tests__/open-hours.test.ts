import { describe, expect, it } from 'vitest';
import { parseOpenHours } from '../../services/scripts/parse-open-time';
import type { CuratedSpot, TripInput } from '../../schema/trip';
import { generateCompleteTripPlan } from '../index';
import { insertDayStop, reorderDayStops } from '../mutations';
import { isOpenAt, isOutsideKnownHours, openHoursText, openWaitMinutes, parseOsmHours } from '../openHours';

const spot = (id: string, over: Partial<CuratedSpot> = {}): CuratedSpot => ({
  id,
  region: 'tainan',
  name: id,
  category: 'sightseeing',
  lat: 22.99,
  lng: 120.2,
  stayMinutes: 60,
  closedDays: [],
  isIndoor: false,
  wheelchairAndStrollerFriendly: true,
  estimatedCostTwd: 0,
  source: 'curated',
  ...over,
});
const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

describe('營業時間文字解析', () => {
  it.each([
    ['每日08:00-12:00；13:00-17:00', [{ open: '08:00', close: '12:00' }, { open: '13:00', close: '17:00' }]],
    ['每日08:00-17:00 (12:00~13:30休息)', [{ open: '08:00', close: '12:00' }, { open: '13:30', close: '17:00' }]],
    ['上午9點至下午5點', [{ open: '09:00', close: '17:00' }]],
    ['18:00~01:00', [{ open: '18:00', close: '01:00' }]],
    ['24小時開放', [{ open: '00:00', close: '24:00' }]],
    ['平日10:00-18:00；假日09:00-19:00', [
      { days: [0, 6], open: '09:00', close: '19:00' },
      { days: [1, 2, 3, 4, 5], open: '10:00', close: '18:00' },
    ]],
  ])('%s', (text, expected) => {
    expect(parseOpenHours(text)).toEqual(expected);
  });

  it.each(['5月-9月：09:00-18:00／10月-4月：09:00-17:00', '09:00-05:30', '12:00-13:00午休', '電洽', ''])(
    '有歧義或寫錯的不收：%s',
    (text) => expect(parseOpenHours(text)).toBeUndefined(),
  );

  it('逐日列出、有公休的寫法', () => {
    const text = '星期一: 休息星期二: 11:00 – 14:00星期三: 11:00 – 14:00星期四: 11:00 – 14:00星期五: 11:00 – 14:00星期六: 11:00 – 15:00星期日: 11:00 – 14:00';
    expect(parseOpenHours(text, [1])).toEqual([
      { days: [0, 2, 3, 4, 5], open: '11:00', close: '14:00' },
      { days: [6], open: '11:00', close: '15:00' },
    ]);
  });

  it('OpenStreetMap 寫法', () => {
    expect(parseOsmHours('Mo-Fr 09:00-17:00; Sa 10:00-12:00; PH off')).toEqual({
      closedDays: [0],
      openHours: [
        { days: [1, 2, 3, 4, 5], open: '09:00', close: '17:00' },
        { days: [6], open: '10:00', close: '12:00' },
      ],
    });
    expect(parseOsmHours('Mo-Su 17:00+')).toBeUndefined();
    expect(parseOsmHours('18:00-26:00')?.openHours).toEqual([{ open: '18:00', close: '02:00' }]);
  });
});

describe('營業時間判斷', () => {
  const lunchDinner = spot('x', {
    openHours: [{ open: '11:00', close: '14:00' }, { open: '17:00', close: '20:00' }],
  });
  it('開門前等、午休和快打烊算沒開', () => {
    expect(openWaitMinutes(lunchDinner, min('10:30'), 1)).toBe(30);
    expect(openWaitMinutes(lunchDinner, min('09:00'), 1)).toBe(0);
    expect(isOpenAt(lunchDinner, min('12:00'), 1)).toBe(true);
    expect(isOpenAt(lunchDinner, min('15:00'), 1)).toBe(false);
    expect(isOpenAt(lunchDinner, min('19:45'), 1)).toBe(false);
    expect(openHoursText(lunchDinner, 1)).toBe('11:00–14:00、17:00–20:00');
  });
  it('開到隔天凌晨', () => {
    const bar = spot('bar', { openHours: [{ open: '18:00', close: '01:00' }] });
    expect(isOpenAt(bar, min('23:00'), 1)).toBe(true);
  });
  it('沒登記時間的展館排程先當 17:00 關，但不跳提醒', () => {
    const museum = spot('m', { isIndoor: true });
    expect(isOpenAt(museum, min('18:00'), 1)).toBe(false);
    expect(isOutsideKnownHours(museum, min('18:00'), 1)).toBe(false);
  });
});

describe('排程避開沒開的時段', () => {
  const input: TripInput = {
    destination: 'tainan',
    origin: 'taipei_keelung',
    days: 2,
    startDate: '2027-03-09',
    preferredTransport: ['rental_car'],
    budgetPerPersonTwd: 9000,
    lodgingTier: 'standard',
    group: { adult: 2, collegeStudent: 0, senior65Plus: 0, child3To12: 0, infantUnder3: 0, disabled: 0, disabledCompanion: 0, offshoreResidentCount: 0, },
    passes: {},
    pace: 'balanced',
  } as unknown as TripInput;
  const near = (i: number) => ({ lat: 22.99 + i * 0.004, lng: 120.2 + i * 0.004 });
  const pool = [
    spot('late', { ...near(0), popularity: 95, openHours: [{ open: '13:00', close: '18:00' }] }),
    spot('early', { ...near(1), popularity: 94, openHours: [{ open: '08:00', close: '12:00' }] }),
    ...[2, 3, 4, 5, 6, 7, 8, 9].map((i) => spot(`any${i}`, { ...near(i), popularity: 90 - i })),
  ];
  const plan = generateCompleteTripPlan(input, pool);

  it('每一站到的時候都有開', () => {
    expect(plan.days.flatMap((d) => d.stops).length).toBeGreaterThan(4);
    for (const day of plan.days)
      for (const s of day.stops) expect(isOpenAt(s.spot, min(s.startTime), day.weekday), s.spot.id).toBe(true);
  });

  it('手動加景點會放進有開的位置；移到沒開的時段會提醒', () => {
    const bare = generateCompleteTripPlan(input, pool.filter((s) => s.id !== 'late'));
    const day = bare.days[1];
    const added = insertDayStop(bare, 2, pool[0], pool);
    const at = added.days[1].stops.findIndex((s) => s.spot.id === 'late');
    expect(isOpenAt(pool[0], min(added.days[1].stops[at].startTime), day.weekday)).toBe(true);
    expect(added.reviewWarnings.some((w) => w.code === 'CLOSED_HOURS')).toBe(false);
    const moved = reorderDayStops(added, 2, at, 0);
    expect(moved.reviewWarnings.some((w) => w.code === 'CLOSED_HOURS' && w.message.includes('late'))).toBe(true);
  });
});
