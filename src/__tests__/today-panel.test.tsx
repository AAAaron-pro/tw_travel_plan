// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadSpotsByRegion } from '../../data/curated/index';
import { generateCompleteTripPlan } from '../../engine/index';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import type { CuratedSpot, TripPlanResult } from '../../schema/trip';
import App from '../App';
import { saveActivePlanCache } from '../lib/takeaway';

let plan: TripPlanResult;
let spots: CuratedSpot[];
beforeAll(async () => {
  spots = await loadSpotsByRegion('tainan');
  plan = generateCompleteTripPlan(
    {
      ...mockPenghuTripPlan.input, origin: 'taipei_keelung', destination: 'tainan', days: 3, startDate: '2027-01-12',
      mustVisit: undefined, preferredTransport: ['hsr', 'rental_car'],
    },
    spots,
  );
});
beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
const setNow = (date: string, hhmm: string) => vi.setSystemTime(new Date(`${date}T${hhmm}:00`));
const panel = () => within(screen.getByRole('region', { name: /站|正在前往|今天|接下來/ }));

describe('旅途當天', () => {
  it('有設定金鑰才放路線圖，從上一站或昨晚的住處出發', () => {
    const day = plan.days[1];
    const route = () => {
      cleanup();
      render(<App />);
      const frame = screen.queryByTitle(/的路線圖$/);
      return frame && new URL(frame.getAttribute('src')!).searchParams;
    };
    const at = ({ lat, lng }: { lat: number; lng: number }) => `${lat},${lng}`;
    setNow(day.date, day.stops[1].startTime);
    saveActivePlanCache(plan);
    vi.stubEnv('VITE_GOOGLE_MAPS_EMBED_KEY', '');
    expect(route()).toBeNull();

    vi.stubEnv('VITE_GOOGLE_MAPS_EMBED_KEY', 'test-key');
    expect(route()!.get('origin')).toBe(at(day.stops[1].spot));
    expect(route()!.get('destination')).toBe(at(day.stops[2].spot));
    expect(route()!.get('key')).toBe('test-key');

    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    expect(route()).toBeNull();
    online.mockRestore();

    // 第一天還在家，不知道從哪裡出發
    setNow(plan.days[0].date, '05:00');
    expect(route()).toBeNull();

    const stay = { dayIndex: 1, region: 'tainan' as const, name: '測試旅館', city: '臺南市', town: '中西區', lat: 22.99, lng: 120.2 };
    const withStay = generateCompleteTripPlan({ ...plan.input, stays: [stay] }, spots);
    setNow(day.date, '06:00');
    saveActivePlanCache(withStay);
    expect(route()!.get('origin')).toBe('22.99,120.2');
  });

  it('出發前打開是填條件的畫面，不會出現今天模式', () => {
    setNow('2027-01-10', '10:00');
    saveActivePlanCache(plan);
    render(<App />);
    expect(screen.queryByText('計畫有變？')).toBeNull();
    expect(screen.getByRole('button', { name: /繼續上次/ })).toBeTruthy();
  });

  it('旅途中打開直接是今天，導航只給目的地、從手機現在的位置出發', () => {
    const day = plan.days[1];
    setNow(day.date, day.stops[1].startTime);
    saveActivePlanCache(plan);
    render(<App />);
    expect(screen.getByRole('button', { name: /^第 2 天，今天/, pressed: true })).toBeTruthy();
    const link = panel().getByRole('link', { name: `導航到${day.stops[2].spot.name}` });
    const url = new URL(link.getAttribute('href')!);
    expect(url.searchParams.get('destination')).toBe(`${day.stops[2].spot.lat},${day.stops[2].spot.lng}`);
    expect(url.searchParams.get('origin')).toBeNull();
    expect(url.searchParams.get('travelmode')).toBe('driving');
  });

  it('累了 → 選一個 → 行程換掉，按復原會回來', () => {
    const day = plan.days[1];
    setNow(day.date, day.stops[0].startTime);
    saveActivePlanCache(plan);
    render(<App />);
    const stopCount = () => document.querySelectorAll('[data-timeline-kind="stop"]').length;
    const before = stopCount();
    fireEvent.click(panel().getByRole('button', { name: '累了' }));
    fireEvent.click(panel().getAllByRole('button', { name: /^選「不去|^選「少去/ })[0]);
    expect(stopCount()).toBeLessThan(before);
    expect(screen.getByText(/時間都重新算好了/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '復原' }));
    expect(stopCount()).toBe(before);
  });

  it('看別天時可以回到今天；朋友分享來的行程只看不能改', async () => {
    const day = plan.days[1];
    setNow(day.date, day.stops[0].startTime);
    const { unmount } = render(<App initialPlan={plan} initialView="dashboard" />);
    fireEvent.click(screen.getByRole('button', { name: /^第 1 天/ }));
    expect(screen.queryByText('計畫有變？')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '回到今天的行程' }));
    expect(screen.getByText('計畫有變？')).toBeTruthy();
    unmount();
    const shareClient = { createReadOnlyShare: vi.fn(), loadSharedPlan: vi.fn(async () => plan) };
    window.history.replaceState(null, '', '/?share=x');
    render(<App shareClient={shareClient} />);
    expect(await screen.findByRole('link', { name: /^導航到/ })).toBeTruthy();
    expect(screen.queryByText('計畫有變？')).toBeNull();
    window.history.replaceState(null, '', '/');
  });

  it('最後一天回到家之後就說走完了', () => {
    setNow(plan.days[2].date, '23:30');
    render(<App initialPlan={plan} initialView="dashboard" />);
    expect(screen.getByRole('heading', { name: /今天走完了/ })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /^導航到/ })).toBeNull();
  });
});
