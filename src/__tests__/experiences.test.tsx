// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildDayPlans } from '../../engine';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import type { CuratedSpot, TripInput } from '../../schema/trip';
import { AddStopModal } from '../components/AddStopModal';
import { bookingLinks } from '../lib/bookingLinks';
import { engineMutations } from '../lib/engineAdapter';
import { parseExhibitions } from '../lib/exhibitions';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const spot = (id: string, patch: Partial<CuratedSpot> = {}): CuratedSpot => ({
  id,
  region: 'tainan',
  name: `景點 ${id}`,
  category: 'sightseeing',
  lat: 22.99 + Number(id.replace(/\D/g, '') || 0) / 1000,
  lng: 120.2,
  stayMinutes: 60,
  closedDays: [],
  isIndoor: false,
  wheelchairAndStrollerFriendly: true,
  estimatedCostTwd: 0,
  source: 'curated',
  popularity: 50,
  ...patch,
});
const trip = (patch: Partial<TripInput> = {}): TripInput => ({
  ...mockPenghuTripPlan.input,
  origin: 'tainan',
  destination: 'tainan',
  startDate: '2027-07-06',
  days: 2,
  pace: 'balanced',
  group: { ...mockPenghuTripPlan.input.group, adult: 2, senior65Plus: 0, child3To12: 0, infantUnder3: 0 },
  mustVisit: undefined,
  preferredTags: undefined,
  avoidRainOutdoor: false,
  preferredTransport: ['rental_car'],
  ...patch,
});

describe('體驗活動', () => {
  const sights = Array.from({ length: 12 }, (_, i) => spot(`s${i + 1}`));
  const crafts = [21, 22, 23].map((n) =>
    spot(`c${n}`, { popularity: 95, isActivity: true, isIndoor: true, tags: ['diy_experience'] })
  );
  const surf = spot('w31', { popularity: 95, isActivity: true, tags: ['water_sports'] });
  const pool = [...sights, ...crafts, surf];
  const booked = (input: TripInput) =>
    buildDayPlans(input, pool).map((d) => d.stops.filter((s) => s.spot.isActivity).map((s) => s.spot.id));

  it('沒選那種玩法就不自動排，也不當雨備', () => {
    expect(booked(trip())).toEqual([[], []]);
    const backups = buildDayPlans(trip(), pool).flatMap((d) => d.stops.map((s) => s.backupSpot));
    expect(backups.filter(Boolean)).toEqual([]);
  });

  it('選了手作體驗就排，一天最多一個；只選別種不會混進來', () => {
    for (const day of booked(trip({ preferredTags: ['diy_experience'] }))) expect(day).toHaveLength(1);
    expect(booked(trip({ preferredTags: ['old_street'] })).flat()).toEqual([]);
  });

  it('水上活動只在四到十月自動排', () => {
    expect(booked(trip({ preferredTags: ['water_sports'] })).flat()).toEqual(['w31']);
    expect(booked(trip({ preferredTags: ['water_sports'], startDate: '2027-01-05' })).flat()).toEqual([]);
  });

  it('人數湊不滿、當月沒開的不自動排', () => {
    // 離島居民已算在成人裡，不能重複加
    const group = { ...trip().group, collegeStudent: 0, offshoreResidentCount: 2 };
    const run = (patch: Partial<CuratedSpot>, date = '2027-07-06') =>
      buildDayPlans(trip({ preferredTags: ['diy_experience'], startDate: date, group }), [
        ...sights,
        { ...crafts[0], ...patch },
      ]).some((d) => d.stops.some((s) => s.spot.isActivity));
    expect(run({ minPeople: 2 })).toBe(true);
    expect(run({ minPeople: 3 })).toBe(false);
    expect(run({ openMonths: [7] })).toBe(true);
    expect(run({ openMonths: [7] }, '2027-08-03')).toBe(false);
  });

  it('給介紹頁與訂購平台的搜尋連結；一般景點沒有', () => {
    const links = bookingLinks({ ...crafts[0], sourceUrl: 'https://example.com/a' });
    expect(links.map((l) => l.label)).toEqual(['活動介紹', 'Klook 找同類活動', 'KKday 找同類活動']);
    expect(decodeURIComponent(links[1].url)).toContain('台南 手作體驗');
    expect(decodeURIComponent(bookingLinks({ ...surf, name: '某某衝浪店' })[0].url)).toContain('台南 衝浪');
    expect(bookingLinks(sights[0])).toEqual([]);
  });
});

describe('依季節推薦', () => {
  const sights = Array.from({ length: 8 }, (_, i) => spot(`s${i + 1}`));
  const spring = spot('h41', { name: '某某溫泉', popularity: 95, tags: ['hot_spring'] });
  const museum = spot('m42', { name: '溫泉博物館', popularity: 95, tags: ['hot_spring'] });
  const cold = spot('c43', { name: '某某冷泉', popularity: 95 });
  const planned = (patch: Partial<TripInput>) =>
    buildDayPlans(trip(patch), [...sights, spring, museum, cold]).flatMap((d) => d.stops.map((s) => s.spot.id));

  it('溫泉天冷才推薦、冷泉夏天才推薦，博物館不分季節', () => {
    const summer = planned({ startDate: '2027-07-06' });
    expect(summer).toEqual(expect.arrayContaining(['m42', 'c43']));
    expect(summer).not.toContain('h41');
    const winter = planned({ startDate: '2027-01-05' });
    expect(winter).toEqual(expect.arrayContaining(['m42', 'h41']));
    expect(winter).not.toContain('c43');
  });

  it('加進必去清單或自己選了泡溫泉，夏天也照排', () => {
    expect(planned({ mustVisit: [{ kind: 'library', spotId: 'h41' }] })).toContain('h41');
    expect(planned({ preferredTags: ['hot_spring'] })).toContain('h41');
  });
});

const show = (UID: string, patch: Record<string, unknown> = {}, info: Record<string, unknown> = {}) => ({
  UID,
  title: `展覽 ${UID}`,
  startDate: '2026/01/01',
  endDate: '2099/12/31',
  sourceWebPromote: 'https://example.com/show',
  webSales: '',
  showInfo: [
    { location: '臺南市中西區中正路1號', locationName: '某館', price: '', latitude: '22.992', longitude: '120.203', ...info },
  ],
  ...patch,
});

describe('文化部展覽', () => {
  const library = [spot('s1', { lat: 22.9 }), spot('s2', { lat: 23.1, name: '臺南市測試美術館', closedDays: [1] })];
  const parse = (...items: unknown[]) => parseExhibitions(items, 'tainan', library).map((e) => e.spot);

  it('用地址分縣市，讀票價，座標標到外縣市的不收', () => {
    const [free, paid] = parse(
      show('a', {}, { price: '免費參觀' }),
      show('b', {}, { price: '全票+1,200;優待票+80' }),
      show('c', {}, { location: '高雄市前金區民生二路37號' }),
      show('d', {}, { latitude: '25.04', longitude: '121.5' }),
      show('e', { title: '線上攝影展' }),
      show('h', { title: '某館常設展' }),
      { broken: true }
    );
    expect(free).toMatchObject({ estimatedCostTwd: 0, area: '中西區', tags: ['exhibition', 'indoor_ac'] });
    expect(paid.estimatedCostTwd).toBe(1200);
    expect(parse(show('h', { title: '某館常設展' }))).toEqual([]);
    expect(parse(show('c', {}, { location: '高雄市前金區' }), show('d', {}, { latitude: '25.04' }))).toEqual([]);
  });

  it('沒有座標時用同名館場的座標與公休日', () => {
    const [found] = parse(show('f', {}, { latitude: '', longitude: '', locationName: '臺南市測試美術館 2樓' }));
    expect(found).toMatchObject({ lat: 23.1, closedDays: [1] });
    expect(parse(show('g', {}, { latitude: '', longitude: '' }))).toEqual([]);
  });

  it('加景點搜尋「看展覽」找得到當天的展覽，並加得進行程；已結束的不出現', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([show('live'), show('over', { endDate: '2026/01/02' })])))
    );
    const plan = await engineMutations.generatePlan(trip());
    const found = await engineMutations.findSpotsToAdd(plan, 1, '看展覽');
    const ids = found.map((c) => c.spot.id).filter((id) => id.startsWith('moc-'));
    expect(ids).toEqual(['moc-exhibition-live']);
    const added = engineMutations.addStop(plan, 1, ids[0]);
    expect(added.days[0].stops.some((s) => s.spot.id === ids[0])).toBe(true);
  });
});

it('加景點可以直接按玩法找，再按一次取消', async () => {
  const onSearch = vi.fn(async () => []);
  render(
    <AddStopModal plan={mockPenghuTripPlan} dayIndex={1} onSearch={onSearch} onAdd={() => {}} onClose={() => {}} />
  );
  const chip = await screen.findByRole('button', { name: '手作體驗' });
  fireEvent.click(chip);
  expect(onSearch).toHaveBeenLastCalledWith(mockPenghuTripPlan, 1, '手作體驗');
  fireEvent.click(chip);
  expect(onSearch).toHaveBeenLastCalledWith(mockPenghuTripPlan, 1, '');
});
