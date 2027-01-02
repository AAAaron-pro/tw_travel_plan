// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tripActivityPerPerson, distanceKm, estimateMainlandMinutes, islandKey } from '../../engine';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import { countTravelers, RegionCodeSchema, type TripInput, type TripPlanResult } from '../../schema/trip';
import { App } from '../App';
import { canKeepStops, engineMutations, keepPlanStops } from '../lib/engineAdapter';
import {
  createDefaultShareClient,
  loadSavedPlans,
  parseTripFile,
  saveActivePlanCache,
  savePlanToOfflineList,
} from '../lib/takeaway';

vi.mock('../components/TaiwanMap', () => ({ TaiwanMap: () => null, default: () => null }));

const inputFor = (overrides: Partial<TripInput>): TripInput => ({
  ...mockPenghuTripPlan.input,
  origin: 'taipei_keelung',
  startDate: '2027-01-04',
  days: 3,
  mustVisit: undefined,
  avoidRainOutdoor: false,
  ...overrides,
});
const stopIds = (p: TripPlanResult) => p.days.map((d) => d.stops.map((s) => s.spot.id));

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState({}, '', '/');
});
afterEach(cleanup);

describe('分享連結與行程檔', () => {
  it('分享連結把行程放在 # 後面，短到不會被 GitHub Pages 擋掉，並能完整讀回', async () => {
    const client = createDefaultShareClient();
    for (const destination of ['taichung', 'taipei', 'hualien_taitung'] as const) {
      const plan = await engineMutations.generatePlan(inputFor({ destination }));
      const { shareUrl } = await client.createReadOnlyShare(plan);
      const url = new URL(shareUrl);
      expect(url.search).toBe('');
      expect(shareUrl.length, destination).toBeLessThan(10_000);
      expect(await client.loadSharedPlan(`${url.search}${url.hash}`)).toEqual(plan);
    }
  });

  it('壞掉的連結與不是行程檔的內容回傳 null', async () => {
    const client = createDefaultShareClient();
    for (const bad of ['#trip=zAAAA', '#trip=z!!', '#trip=jAAAA', '#other', '?snapshot=abc']) {
      expect(await client.loadSharedPlan(bad)).toBeNull();
    }
    expect(parseTripFile('BEGIN:VCALENDAR')).toBeNull();
    expect(parseTripFile('{"days":[]}')).toBeNull();
    expect(parseTripFile(JSON.stringify(mockPenghuTripPlan))).toEqual(mockPenghuTripPlan);
  });

  it('同一份行程微調後再收藏會更新原本那筆，不會重複', () => {
    savePlanToOfflineList(mockPenghuTripPlan);
    const edited = engineMutations.removeStop(
      mockPenghuTripPlan,
      1,
      mockPenghuTripPlan.days[0].stops[0].stopId
    );
    savePlanToOfflineList(edited);
    expect(loadSavedPlans()).toHaveLength(1);
    expect(stopIds(loadSavedPlans()[0].plan)).toEqual(stopIds(edited));
  });
});

describe('換順路點', () => {
  it('22 區都換到 25 公里內、同一座島、當天有開的景點，連換 4 次不重複', async () => {
    for (const destination of RegionCodeSchema.options) {
      if (destination === 'other_tw') continue;
      let plan = await engineMutations.generatePlan(inputFor({ destination }));
      const day = plan.days[1];
      if (day.stops.length === 0) continue;
      const seen = new Set([day.stops[0].spot.id]);
      for (let i = 0; i < 4; i++) {
        const before = plan.days[1].stops[0];
        const next = engineMutations.replaceStop(plan, 2, before.stopId);
        if (next === plan) break;
        const after = next.days[1].stops[0].spot;
        expect(distanceKm(before.spot, after), destination).toBeLessThanOrEqual(25);
        expect(islandKey(after), destination).toBe(islandKey(before.spot));
        expect(after.closedDays, destination).not.toContain(day.weekday);
        expect(seen.has(after.id), `${destination} ${after.name}`).toBe(false);
        seen.add(after.id);
        plan = next;
      }
    }
  }, 20_000);
});

describe('跨區車程', () => {
  it('依距離估算，西部往花蓮改繞台北', () => {
    const tra = (o: Parameters<typeof estimateMainlandMinutes>[1], d: Parameters<typeof estimateMainlandMinutes>[2]) =>
      estimateMainlandMinutes('tra', o, d);
    expect(tra('taipei_keelung', 'kaohsiung')).toBeGreaterThan(240);
    expect(tra('tainan', 'kaohsiung')).toBeLessThan(75);
    expect(tra('taichung_changhua_nantou', 'hualien_taitung')).toBeGreaterThan(
      tra('taipei_keelung', 'hualien_taitung')
    );
    expect(estimateMainlandMinutes('hsr', 'taipei_keelung', 'kaohsiung')).toBeLessThan(130);
  });

  it('車程長時不會半夜出門，也不會排到趕不回家', async () => {
    const plan = await engineMutations.generatePlan(
      inputFor({ destination: 'kaohsiung', preferredTransport: ['tra'], days: 2 })
    );
    const out = plan.days[0].legs[0];
    const back = plan.days[1].legs.at(-1)!;
    expect(out.departureTime! >= '06:30').toBe(true);
    expect(out.arrivalTime! <= plan.days[0].stops[0].startTime).toBe(true);
    expect(back.arrivalTime! <= '23:00').toBe(true);
    expect(back.arrivalTime! > back.departureTime!).toBe(true);
  });

  it('從別區搭船時提醒要先到碼頭；從當地出發不提醒', async () => {
    const notes = async (origin: TripInput['origin']) =>
      (
        await engineMutations.generatePlan(
          inputFor({ origin, destination: 'green_island', preferredTransport: ['ferry'] })
        )
      ).days[0].legs[0].discountNotes.join();
    expect(await notes('pingtung')).toContain('台東富岡漁港');
    expect(await notes('yilan_hualien_taitung')).not.toContain('要先自行到');
  });
});

describe('改條件保留景點', () => {
  it('換日期與人數後景點照舊，日期、星期與分帳更新，公休雨備會重挑', async () => {
    const old = await engineMutations.generatePlan(inputFor({ destination: 'pingtung' }));
    const edited = engineMutations.removeStop(old, 2, old.days[1].stops[0].stopId);
    const nextInput = {
      ...edited.input,
      startDate: '2027-03-02',
      group: { ...edited.input.group, adult: edited.input.group.adult + 1 },
    };
    expect(canKeepStops(nextInput, edited.input)).toBe(true);
    const fresh = await engineMutations.generatePlan(nextInput);
    const kept = keepPlanStops(fresh, edited);
    expect(stopIds(kept)).toEqual(stopIds(edited));
    expect(kept.days[0].date).toBe('2027-03-02');
    // 景點不同，門票餐費和早上移動的車資會不同，其他花費要跟新條件一樣
    const legFares = (p: typeof kept) => p.days.flatMap((d) => d.legs).reduce((sum, l) => sum + l.groupTotalFareTwd, 0);
    const others = (p: typeof kept) => p.budget.discountedTotalTwd - p.budget.activityAndFoodTwd - legFares(p);
    expect(others(kept)).toBe(others(fresh));
    expect(kept.budget.activityAndFoodTwd).toBe(countTravelers(nextInput.group) * tripActivityPerPerson(kept.days));
    expect(kept.budget.lodgingTwd).toBe(fresh.budget.lodgingTwd);
    expect(kept.days[0].legs[0].to).toBe(kept.days[0].stops[0].spot.name);
    for (const d of kept.days)
      for (const s of d.stops) expect(s.backupSpot?.closedDays ?? []).not.toContain(d.weekday);
  });

  it('改天數或目的地就不能保留', () => {
    const base = mockPenghuTripPlan.input;
    expect(canKeepStops({ ...base, days: base.days + 1 }, base)).toBe(false);
    expect(canKeepStops({ ...base, destination: 'tainan' }, base)).toBe(false);
  });
});

describe('介面流程', () => {
  const importFile = async (text: string, name = 'trip.json') => {
    const file = new File([text], name);
    // jsdom 的 File 沒有 text()
    file.text = async () => text;
    fireEvent.change(screen.getByLabelText('選擇行程檔'), { target: { files: [file] } });
  };

  it('從首頁匯入行程檔後可以刪景點，也可以復原', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: '匯入以前的行程' }));
    await importFile('不是行程', 'x.ics');
    expect((await screen.findByRole('alert')).textContent).toContain('不是本網站的行程檔');

    await importFile(JSON.stringify(mockPenghuTripPlan));
    const timeline = await screen.findByLabelText('每日時間軸與微調');
    expect(screen.queryByRole('dialog')).toBeNull();
    const name = mockPenghuTripPlan.days[0].stops[0].spot.name;
    fireEvent.click(within(timeline).getByRole('button', { name: `調整：${name}` }));
    fireEvent.click(within(timeline).getByRole('button', { name: `刪除：${name}` }));
    expect(within(timeline).queryByRole('heading', { name })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '復原' }));
    expect(within(timeline).getByRole('heading', { name })).toBeTruthy();
  });

  it('貼上分享連結可以匯入', async () => {
    const { shareUrl } = await createDefaultShareClient().createReadOnlyShare(mockPenghuTripPlan);
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: '匯入以前的行程' }));
    fireEvent.change(screen.getByLabelText('貼上分享連結'), { target: { value: shareUrl } });
    fireEvent.click(screen.getByRole('button', { name: '匯入' }));
    await waitFor(() => expect(screen.getByLabelText('每日時間軸與微調')).toBeTruthy());
    expect(screen.queryByText(/旅伴唯讀分享模式/)).toBeNull();
  });

  it('重開網頁可以接回上次的行程', async () => {
    saveActivePlanCache(mockPenghuTripPlan);
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /繼續上次：澎湖/ }));
    expect(screen.getByLabelText('每日時間軸與微調')).toBeTruthy();
  });
});
