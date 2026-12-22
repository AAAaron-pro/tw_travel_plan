// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import { App } from '../App';
import { LiveWeatherCard } from '../components/LiveWeatherCard';
import { fetchLiveWeather, isTripUnderway } from '../lib/liveWeather';
import { createDefaultShareClient } from '../lib/takeaway';

vi.mock('../components/TaiwanMap', () => ({ TaiwanMap: () => null, default: () => null }));

const today = () => new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
const payload = (overrides: Record<string, unknown> = {}) => ({
  region: 'penghu',
  updatedAt: new Date().toISOString(),
  source: 'cache',
  townshipSummary: '澎湖縣：晴時多雲',
  minTempC: 17,
  maxTempC: 21,
  rainProbabilityPct: 20,
  tideSummary: '澎湖縣西嶼鄉 滿潮（03:23）',
  seaRisk: { level: 'green' },
  ...overrides,
});
const fetchMock = vi.fn();
const respond = (body: unknown, status = 200) =>
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(body), { status }));
const card = () => screen.queryByRole('region', { name: '現在的天氣' });

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState({}, '', '/');
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('VITE_LIVE_DATA_URL', 'https://weather.test/');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('fetchLiveWeather', () => {
  it('正常回傳', async () => {
    respond(payload());
    expect(await fetchLiveWeather('penghu')).toMatchObject({ minTempC: 17, maxTempC: 21 });
    expect(fetchMock.mock.calls[0][0]).toBe('https://weather.test/api/weather?region=penghu');
  });

  it('沒設定網址或目的地是其他地區時不發請求', async () => {
    expect(await fetchLiveWeather('other_tw')).toBeNull();
    vi.stubEnv('VITE_LIVE_DATA_URL', '');
    expect(await fetchLiveWeather('penghu')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('5 秒逾時與外部取消都回傳 null', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal!.addEventListener('abort', () => reject(new Error('aborted')));
        })
    );
    let settled = false;
    const timedOut = fetchLiveWeather('penghu').finally(() => (settled = true));
    await vi.advanceTimersByTimeAsync(4_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await timedOut).toBeNull();

    const controller = new AbortController();
    const cancelled = fetchLiveWeather('penghu', controller.signal);
    controller.abort();
    expect(await cancelled).toBeNull();
  });

  it('格式錯誤、地區不符、沒有讀數、資料過舊、HTTP 錯誤與離線都回傳 null', async () => {
    const bad = [
      { hello: 1 },
      payload({ minTempC: '17' }),
      payload({ rainProbabilityPct: 120 }),
      payload({ region: 'taipei' }),
      payload({ minTempC: undefined, maxTempC: undefined, rainProbabilityPct: undefined }),
      payload({ updatedAt: new Date(Date.now() - 7 * 3_600_000).toISOString() }),
    ];
    for (const body of bad) {
      respond(body);
      expect(await fetchLiveWeather('penghu'), JSON.stringify(body)).toBeNull();
    }
    respond({ error: 'invalid_region' }, 400);
    expect(await fetchLiveWeather('penghu')).toBeNull();
    fetchMock.mockImplementation(async () => new Response('<html>'));
    expect(await fetchLiveWeather('penghu')).toBeNull();
    fetchMock.mockRejectedValue(new TypeError('offline'));
    expect(await fetchLiveWeather('penghu')).toBeNull();
  });
});

it('行程日期用台灣時間判斷，只有行程期間算適用', () => {
  const now = Date.parse('2027-01-03T17:00:00Z'); // 台灣 1/4 01:00
  expect(isTripUnderway('2027-01-04', 1, now)).toBe(true);
  expect(isTripUnderway('2027-01-02', 3, now)).toBe(true);
  expect(isTripUnderway('2027-01-03', 1, now)).toBe(false);
  expect(isTripUnderway('2027-01-05', 3, now)).toBe(false);
});

describe('天氣卡', () => {
  it('顯示溫度、降雨與更新時間；沒有浪高風力時不把 green 說成平穩', async () => {
    respond(payload());
    render(<LiveWeatherCard region="penghu" startDate={today()} days={2} />);
    const text = (await screen.findByRole('region', { name: '現在的天氣' })).textContent!;
    expect(text).toContain('17～21°C');
    expect(text).toContain('降雨機率 20%');
    expect(text).toContain('不是整趟行程的預報');
    expect(text).toMatch(/\d{2}:\d{2} 更新/);
    expect(text).toContain('目前沒有浪高與風力資料');
    expect(text).not.toContain('綠燈');
    expect(text).not.toContain('雨備');
  });

  it('海象有讀數時用文字寫出等級與警示，降雨機率高時提醒雨備', async () => {
    respond(
      payload({
        rainProbabilityPct: 60,
        seaRisk: { level: 'red', waveHeightM: 3, warning: '船班可能取消。' },
      })
    );
    render(<LiveWeatherCard region="penghu" startDate={today()} days={2} />);
    const text = (await screen.findByRole('region', { name: '現在的天氣' })).textContent!;
    expect(text).toContain('海象紅燈');
    expect(text).toContain('船班可能取消');
    expect(text).toContain('戶外景點可以改走雨備');
  });

  it('橘燈寫明部分船班可能停開', async () => {
    respond(payload({ seaRisk: { level: 'orange', waveHeightM: 3 } }));
    render(<LiveWeatherCard region="penghu" startDate={today()} days={2} />);
    expect((await screen.findByRole('region', { name: '現在的天氣' })).textContent).toContain(
      '海象橘燈，部分船班可能停開'
    );
  });

  it('本島不顯示海象', async () => {
    respond(payload({ region: 'tainan', townshipSummary: '臺南市：陰天' }));
    render(<LiveWeatherCard region="tainan" startDate={today()} days={1} />);
    expect((await screen.findByRole('region', { name: '現在的天氣' })).textContent).not.toMatch(
      /海象|浪高/
    );
  });

  it('還沒出發時不抓也不顯示；抓取失敗時畫面是空的', async () => {
    const { container, rerender } = render(
      <LiveWeatherCard region="penghu" startDate="2099-01-01" days={3} />
    );
    expect(fetchMock).not.toHaveBeenCalled();
    respond({ error: 'x' }, 502);
    rerender(<LiveWeatherCard region="penghu" startDate={today()} days={3} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(container.innerHTML).toBe('');
  });
});

describe('接進結果頁', { timeout: 30_000 }, () => {
  const openShared = async () => {
    const plan = {
      ...mockPenghuTripPlan,
      input: { ...mockPenghuTripPlan.input, startDate: today() },
    };
    const { shareUrl } = await createDefaultShareClient().createReadOnlyShare(plan);
    window.history.replaceState({}, '', new URL(shareUrl).hash);
    render(<App />);
    await screen.findByLabelText('每日時間軸與微調', {}, { timeout: 15_000 });
  };

  it('唯讀分享也看得到天氣', async () => {
    respond(payload());
    await openShared();
    await waitFor(() => expect(card()).toBeTruthy(), { timeout: 5_000 });
  });

  it('離線時行程照常顯示，沒有天氣卡也沒有錯誤訊息', async () => {
    fetchMock.mockRejectedValue(new TypeError('offline'));
    await openShared();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(card()).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
