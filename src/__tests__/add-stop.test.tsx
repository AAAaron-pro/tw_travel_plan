// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { insertDayStop, removeDayStop } from '../../engine';
import { proposeBudgetTradeoffs } from '../../engine/budgetBalancer';
import { mockPenghuTripPlan, mockTainanTripPlan } from '../../schema/mockTripData';
import type { CuratedSpot, TripPlanResult } from '../../schema/trip';
import { App } from '../App';
import { describeLateDay, engineMutations, ensureRegionSpots } from '../lib/engineAdapter';

vi.mock('../components/TaiwanMap', () => ({ TaiwanMap: () => null, default: () => null }));

const makeSpot = (id: string, lng: number, overrides: Partial<CuratedSpot> = {}): CuratedSpot => ({
  id,
  region: 'tainan',
  name: `測試點 ${id}`,
  category: 'sightseeing',
  lat: 23,
  lng,
  stayMinutes: 60,
  closedDays: [],
  isIndoor: true,
  wheelchairAndStrollerFriendly: true,
  estimatedCostTwd: 0,
  source: 'curated',
  ...overrides,
});

const base = mockTainanTripPlan;
const emptyDay = base.days[0].stops.reduce(
  (p, s) => removeDayStop(p, 1, s.stopId),
  base as TripPlanResult
);
const ids = (p: TripPlanResult) => p.days[0].stops.map((s) => s.spot.id);
const add = (p: TripPlanResult, spot: CuratedSpot, pool: CuratedSpot[] = []) =>
  insertDayStop(p, 1, spot, pool);

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState({}, '', '/');
});
afterEach(cleanup);

describe('insertDayStop', () => {
  const line = [makeSpot('a', 120.1), makeSpot('c', 120.3)].reduce((p, s) => add(p, s), emptyDay);

  it('插在增加距離最少的位置，原本順序不變，時間接續重算', () => {
    expect(ids(line)).toEqual(['a', 'c']);
    expect(ids(add(line, makeSpot('mid', 120.2)))).toEqual(['a', 'mid', 'c']);
    expect(ids(add(line, makeSpot('west', 120.0)))).toEqual(['west', 'a', 'c']);
    const east = add(line, makeSpot('east', 120.4));
    expect(ids(east)).toEqual(['a', 'c', 'east']);
    const { stops } = east.days[0];
    for (let i = 1; i < stops.length; i++) {
      expect(stops[i].startTime > stops[i - 1].endTime).toBe(true);
    }
  });

  it('空的一天從 09:00 開始', () => {
    expect(emptyDay.days[0].stops).toHaveLength(0);
    expect(line.days[0].stops[0].startTime).toBe('09:00');
  });

  it('已在行程中的景點與雨備不重複加入', () => {
    const indoor = makeSpot('indoor', 120.1);
    const withBackup = add(emptyDay, makeSpot('out', 120.1, { isIndoor: false }), [indoor]);
    expect(add(line, makeSpot('a', 120.1))).toBe(line);
    expect(add(withBackup, indoor)).toBe(withBackup);
  });

  it('換過景點後再把原本的加回來，stopId 不重複', () => {
    const swapped = structuredClone(line);
    swapped.days[0].stops[0].spot = makeSpot('b', 120.1);
    const stopIds = add(swapped, makeSpot('a', 120.1)).days[0].stops.map((s) => s.stopId);
    expect(stopIds).toHaveLength(3);
    expect(new Set(stopIds).size).toBe(3);
  });

  it('戶外景點配最近、當天有開、整趟沒用過的室內雨備；室內景點不配', () => {
    const { weekday } = emptyDay.days[0];
    const pool = [
      makeSpot('a', 120.1),
      makeSpot('closed', 120.1, { closedDays: [weekday] }),
      makeSpot('open', 120.12),
    ];
    const outdoor = add(line, makeSpot('out', 120.1, { isIndoor: false }), pool);
    const backupOf = (p: TripPlanResult, id: string) =>
      p.days[0].stops.find((s) => s.spot.id === id)?.backupSpot?.id;
    expect(backupOf(outdoor, 'out')).toBe('open');
    expect(backupOf(add(line, makeSpot('in', 120.1), pool), 'in')).toBeUndefined();
  });
});

describe('時間不倒退、超時要提醒', () => {
  const expectInOrder = (day: TripPlanResult['days'][number]) => {
    const first = day.stops[0];
    const outbound = day.legs.find((l) => l.to === first.spot.name);
    if (outbound) expect(outbound.arrivalTime! <= first.startTime).toBe(true);
    day.stops.forEach((s, i) => {
      expect(s.startTime <= s.endTime).toBe(true);
      if (i > 0) expect(s.startTime >= day.stops[i - 1].endTime).toBe(true);
    });
  };

  const farTrip = () =>
    engineMutations.generatePlan({
      ...base.input,
      origin: 'taipei_keelung',
      destination: 'kaohsiung',
      days: 2,
      preferredTransport: ['tra'],
      // 只看去程與時間銜接，不排吃飯
      foodBalance: 'more_sights',
      mustVisit: undefined,
    });

  it('加在第一站前面，去程抵達時間仍早於第一站', async () => {
    const full = await farTrip();
    // 只留前兩站：後面的站可能折回來，反方向就不一定排第一
    const trip = full.days[0].stops.slice(2).reduce((p, s) => removeDayStop(p, 1, s.stopId), full);
    const [first, second] = trip.days[0].stops;
    const plan = add(
      trip,
      makeSpot('first', first.spot.lng + (first.spot.lng - second.spot.lng) / 10, {
        lat: first.spot.lat + (first.spot.lat - second.spot.lat) / 10,
      })
    );
    expect(ids(plan)[0]).toBe('first');
    expect(plan.days[0].stops[0].startTime).toBe(first.startTime);
    expect(plan.days[0].legs[0].to).toBe('測試點 first');
    expectInOrder(plan.days[0]);
  });

  it('第一天刪光後再加，要等去程到了才開始', async () => {
    const trip = await farTrip();
    const { startTime } = trip.days[0].stops[0];
    expect(startTime > '09:00').toBe(true);
    const cleared = trip.days[0].stops.reduce((p, s) => removeDayStop(p, 1, s.stopId), trip);
    const day = add(cleared, trip.days[0].stops[0].spot).days[0];
    expect(day.stops[0].startTime).toBe(startTime);
    expectInOrder(day);
  });

  it('加到超過合理時間會提醒，正常行程不會', async () => {
    const plan = await engineMutations.generatePlan({ ...base.input, mustVisit: undefined });
    for (const d of plan.days) expect(describeLateDay(d)).toBeNull();
    const last = plan.days.length;
    const addLong = (p: TripPlanResult, day: number, id: string, minutes: number) => {
      const { lat, lng } = p.days[day - 1].stops.at(-1)!.spot;
      return insertDayStop(p, day, makeSpot(id, lng, { lat, stayMinutes: minutes }), []);
    };
    const homeLate = addLong(plan, last, 'x', 420).days[last - 1];
    expectInOrder(homeLate);
    expect(describeLateDay(homeLate)).toMatch(/趕不上 .* 的回程|超過 23:00/);
    const dayLate = addLong(plan, 1, 'y', 600).days[0];
    expectInOrder(dayLate);
    expect(describeLateDay(dayLate)).toContain('有點晚');
  });

  it('回程船班固定時，排到開船之後會提醒趕不上', async () => {
    const plan = await engineMutations.generatePlan({
      ...mockPenghuTripPlan.input,
      origin: 'pingtung',
      destination: 'green_island',
      preferredTransport: ['ferry'],
      mustVisit: undefined,
    });
    const day = plan.days.at(-1)!;
    const { lat, lng } = day.stops.at(-1)!.spot;
    const spot = makeSpot('late', lng, { lat, region: 'green_island', stayMinutes: 600 });
    const next = insertDayStop(plan, day.dayIndex, spot, []).days.at(-1)!;
    expect(next.legs.at(-1)!.departureTime).toBe(day.legs.at(-1)!.departureTime);
    expect(describeLateDay(day)).toBeNull();
    expect(describeLateDay(next)).toContain('趕不上');
  });
});

describe('findSpotsToAdd', () => {
  it('沒打關鍵字時列 10 筆當天有開、還沒排進行程的景點', async () => {
    const found = await engineMutations.findSpotsToAdd(base, 1, ' ');
    const inPlan = base.days.flatMap((d) =>
      d.stops.flatMap((s) => [s.spot.id, s.backupSpot?.id])
    );
    expect(found).toHaveLength(10);
    for (const c of found) {
      expect(c.isClosed).toBe(false);
      expect(c.nearestKm).toBeTypeOf('number');
      expect(inPlan).not.toContain(c.spot.id);
    }
  });

  it('臺與台視為相同，鄉鎮也能搜，最多 20 筆，公休會標出來', async () => {
    const names = async (keyword: string) =>
      (await engineMutations.findSpotsToAdd(emptyDay, 1, keyword)).map((c) => c.spot.name);
    expect(await names('台南市美術館')).toContain('臺南市美術館 2 館');
    expect(await names('臺南市美術館')).toEqual(await names('台南市美術館'));

    const byArea = await engineMutations.findSpotsToAdd(emptyDay, 1, '中西區');
    expect(byArea).toHaveLength(20);

    const closedSpot = (await ensureRegionSpots('tainan')).find(
      (s) => s.region === 'tainan' && s.closedDays.length > 0 && s.category !== 'lodging'
    )!;
    const plan = structuredClone(emptyDay);
    plan.days = plan.days.map((d) => ({ ...d, stops: [], weekday: closedSpot.closedDays[0] }));
    const hit = (await engineMutations.findSpotsToAdd(plan, 1, closedSpot.name)).find(
      (c) => c.spot.id === closedSpot.id
    );
    expect(hit?.isClosed).toBe(true);
  });

  it('不列出要搭船才到得了的另一座島', async () => {
    const found = await engineMutations.findSpotsToAdd(mockPenghuTripPlan, 1, '七美鄉');
    const hasQimei = mockPenghuTripPlan.days[0].stops.some((s) => s.spot.area === '七美鄉');
    expect(hasQimei).toBe(false);
    expect(found).toEqual([]);
  });
});

describe('介面流程', () => {
  it('開彈窗、搜尋、加入，再按復原', async () => {
    render(<App initialPlan={base} initialView="dashboard" />);
    const timeline = screen.getByLabelText('每日時間軸與微調');
    fireEvent.click(within(timeline).getByRole('button', { name: '加景點' }));
    const dialog = screen.getByRole('dialog', { name: '第 1 天加景點' });
    const search = within(dialog).getByLabelText('搜尋景點名稱或鄉鎮');

    fireEvent.change(search, { target: { value: '沒有這種地方' } });
    expect(await within(dialog).findByText(/找不到還沒排進行程的「沒有這種地方」/)).toBeTruthy();

    const [target] = await engineMutations.findSpotsToAdd(base, 1, '');
    const { name } = target.spot;
    fireEvent.change(search, { target: { value: name } });
    fireEvent.click(await within(dialog).findByRole('button', { name: new RegExp(name) }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(timeline).getByRole('heading', { name })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toMatch(
      new RegExp(`^已加入「${name}」，排在第 \\d 站$`)
    );
    fireEvent.click(screen.getByRole('button', { name: '復原' }));
    expect(within(timeline).queryByRole('heading', { name })).toBeNull();
  }, 20_000);

  it('當天沒景點也有「加景點」；唯讀分享沒有', async () => {
    render(<App initialPlan={emptyDay} initialView="dashboard" />);
    expect(screen.getByRole('button', { name: '加景點' })).toBeTruthy();
    cleanup();

    window.history.replaceState({}, '', '/#trip=x');
    render(
      <App
        shareClient={{
          createReadOnlyShare: vi.fn(),
          loadSharedPlan: async () => base,
        }}
      />
    );
    await screen.findByLabelText('每日時間軸與微調');
    expect(screen.queryByRole('button', { name: '加景點' })).toBeNull();
  });

  it('套用預算方案只播報一次，兩個分頁都看得到結果；沒有必去點就不提', async () => {
    const plan = await engineMutations.generatePlan({
      ...base.input,
      budgetPerPersonTwd: 1000,
      lodgingTier: 'standard',
      mustVisit: undefined,
    });
    const [option] = proposeBudgetTradeoffs(plan.input).options;
    expect(option.optionId).toBe('opt-budget-lodging-free-spots');
    expect(option.summary).not.toContain('必去點');

    render(<App initialPlan={plan} initialView="dashboard" />);
    fireEvent.click(screen.getAllByRole('button', { name: '套用這個方案' })[0]);
    await waitFor(() => expect(screen.getAllByText(/^已套用「/)).toHaveLength(2));
    const announced = screen
      .getAllByRole('status', { hidden: true })
      .filter((el) => el.textContent?.includes('已套用'));
    expect(announced).toHaveLength(1);
  }, 20_000);
});
