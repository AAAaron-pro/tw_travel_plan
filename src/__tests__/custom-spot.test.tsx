// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildDayPlans, generateCompleteTripPlan } from '../../engine';
import { mockTainanTripPlan } from '../../schema/mockTripData';
import type { CuratedSpot, TripInput } from '../../schema/trip';
import { CustomSpotForm } from '../components/CustomSpotForm';
import { parseOsmHours } from '../../engine/openHours';
import { buildCustomSpot, guessKind, lookupPlace, parseCoords, spotKind } from '../lib/customSpot';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const place = { label: '某處', lat: 22.99, lng: 120.2 };
const custom = (name: string, patch: Partial<Parameters<typeof buildCustomSpot>[0]> = {}) =>
  buildCustomSpot({ name, kind: '景點', region: 'tainan', place, stayMinutes: 60, costTwd: 0, closedDays: [], ...patch });
const trip = (patch: Partial<TripInput> = {}): TripInput => ({
  ...mockTainanTripPlan.input,
  origin: 'tainan',
  destination: 'tainan',
  days: 2,
  pace: 'balanced',
  startDate: '2027-07-06',
  foodBalance: undefined,
  preferredTags: undefined,
  mustVisit: undefined,
  ...patch,
});

describe('分類', () => {
  it('地圖登記的類型優先，沒有才看名稱', () => {
    expect(guessKind('阿堂鹹粥', { type: 'restaurant' })).toBe('小吃');
    expect(guessKind('某某', { type: 'restaurant' })).toBe('美食');
    expect(guessKind('某某', { type: 'cafe' })).toBe('咖啡點心');
    expect(guessKind('花園夜市')).toBe('夜市');
    expect(guessKind('某某陶藝教室')).toBe('體驗活動');
    expect(guessKind('一棵大樹')).toBe('景點');
  });

  it('自己加的地方，加進去後分類不變', () => {
    for (const kind of ['美食', '小吃', '咖啡點心', '夜市', '景點', '體驗活動', '展覽'] as const) {
      expect(spotKind(custom('x', { kind }))).toBe(kind);
    }
  });

  it('營業時間只認看得懂的寫法', () => {
    expect(parseOsmHours('We-Mo 05:00-12:00')?.closedDays).toEqual([2]);
    expect(parseOsmHours('Mo-Fr 09:00-17:00; Sa 10:00-12:00; PH off')?.closedDays).toEqual([0]);
    expect(parseOsmHours('Mo-Su 10:00-20:00; Tu off')?.closedDays).toEqual([2]);
    expect(parseOsmHours('10:00-20:00')?.closedDays).toEqual([]);
    expect(parseOsmHours('Mar-Oct Mo-Su 10:00-20:00')).toBeUndefined();
    expect(parseOsmHours('看心情')).toBeUndefined();
  });

  it('座標與 Google 地圖網址讀得出位置，台灣以外的不收', () => {
    expect(parseCoords('22.99, 120.20')).toEqual({ lat: 22.99, lng: 120.2 });
    expect(parseCoords('https://www.google.com/maps/place/x/@22.9,120.1,17z/data=!3m1!3d22.991!4d120.202')).toEqual({ lat: 22.991, lng: 120.202 });
    expect(parseCoords('35.68, 139.76')).toBeNull();
    expect(parseCoords('台南市中西區西門路一段728號')).toBeNull();
  });

  it('查地點：讀出分區、類型和公休日', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([
      { lat: '22.98', lon: '120.19', name: '阿堂鹹粥', display_name: '阿堂鹹粥, 臺南市', category: 'amenity', type: 'restaurant', address: { suburb: '中西區', 'ISO3166-2-lvl4': 'TW-TNN' }, extratags: { opening_hours: 'We-Mo 05:00-12:00' } },
      { lat: '22.3', lon: '120.37', display_name: '某店, 琉球鄉, 屏東縣', address: { 'ISO3166-2-lvl4': 'TW-PIF' }, extratags: null },
      { lat: 'x' },
    ]))));
    const [a, b, ...rest] = await lookupPlace('阿堂鹹粥');
    expect(a).toMatchObject({ region: 'tainan', area: '中西區', kind: '小吃', closedDays: [2], hours: '週三-週一 05:00-12:00', label: '阿堂鹹粥, 台南市' });
    expect(b.region).toBe('xiaoliuqiu');
    expect(rest).toEqual([]);
  });
});

describe('必去清單排程', () => {
  const at = (id: string, lat: number, patch: Partial<CuratedSpot> = {}): CuratedSpot => ({
    ...custom(id, { place: { ...place, lat } }), id, ...patch,
  });
  const run = (spots: CuratedSpot[], patch: Partial<TripInput> = {}) =>
    buildDayPlans(trip({ mustVisit: spots.map((spot) => ({ kind: 'external', spot })), ...patch }), []).map((d) =>
      d.stops.map((s) => s.spot.id)
    );

  it('超過 3 個也全排，離得近的放同一天', () => {
    const days = run([at('n1', 23.3), at('s1', 22.9), at('n2', 23.31), at('s2', 22.91), at('n3', 23.32), at('s3', 22.92)]);
    expect(days.map((d) => [...d].sort().join()).sort()).toEqual(['n1,n2,n3', 's1,s2,s3']);
  });

  it('避開公休日，夜市和正餐分到不同天', () => {
    // 2027-07-06 是週二
    const days = run([
      at('tueClosed', 22.99, { closedDays: [2] }), at('a', 22.99), at('b', 22.99),
      at('m1', 22.99, { tags: ['night_market'] }), at('m2', 22.99, { tags: ['night_market'] }),
    ]);
    expect(days[1]).toContain('tueClosed');
    expect(days.map((d) => d.filter((id) => /^m\d/.test(id)).length)).toEqual([1, 1]);
  });

  it('真的排不下的會列出名字', () => {
    const spots = Array.from({ length: 14 }, (_, i) => at(`p${i}`, 22.9 + i / 100, { stayMinutes: 180 }));
    const plan = generateCompleteTripPlan(trip({ days: 1, mustVisit: spots.map((spot) => ({ kind: 'external', spot })) }), []);
    const scheduled = plan.days[0].stops.length;
    expect(scheduled).toBeGreaterThan(0);
    expect(plan.reviewWarnings.filter((w) => w.message.includes('一定要去的')).length).toBe(14 - scheduled);
  });
});

it('查不到位置時，選鄉鎮也能加，並標明是大概位置', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('[]')));
  const onAdd = vi.fn();
  const pool = [{ ...custom('館'), area: '中西區' }];
  render(<CustomSpotForm regions={['tainan']} pool={pool} initialName="阿嬤的麵攤" onAdd={onAdd} onCancel={() => {}} />);
  const add = screen.getByRole('button', { name: '加進必去清單' }) as HTMLButtonElement;
  expect(add.disabled).toBe(true);
  expect(screen.getByRole('button', { name: '小吃' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.change(screen.getByRole('combobox', { name: '查不到就選鄉鎮' }), { target: { value: 'tainan|中西區' } });
  fireEvent.click(screen.getByRole('button', { name: '週一公休' }));
  fireEvent.click(add);
  expect(onAdd).toHaveBeenCalledWith(
    expect.objectContaining({ name: '阿嬤的麵攤', category: 'food', area: '中西區', closedDays: [1], source: 'user_input' })
  );
  expect(onAdd.mock.calls[0][0].tips).toContain('只抓到鄉鎮');
});
