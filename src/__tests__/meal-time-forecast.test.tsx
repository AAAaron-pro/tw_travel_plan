// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import type { DayPlan, TripInput } from '../../schema/trip';
import { DayForecast } from '../components/DayForecast';
import { SurveyWizard } from '../components/SurveyWizard';
import { canKeepStops, engineMutations } from '../lib/engineAdapter';
import {
  countyFor,
  COUNTY_WEEK_URL,
  daysUntil,
  parseSeaForecast,
  parseWeekForecast,
  SEA_URL,
} from '../lib/weekForecast';
import type { TripDraftInput } from '../types/mutations';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const trip = (patch: Partial<TripInput> = {}): TripInput => ({
  ...mockPenghuTripPlan.input,
  destination: 'tainan',
  startDate: '2027-03-09',
  days: 3,
  pace: 'balanced',
  group: { ...mockPenghuTripPlan.input.group, adult: 2, senior65Plus: 0, child3To12: 0, infantUnder3: 0 },
  mustVisit: undefined,
  avoidRainOutdoor: false,
  preferredTransport: ['rental_car'],
  foodBalance: 'balanced',
  ...patch,
});
const isMarket = (s: DayPlan['stops'][number]) => Boolean(s.spot.tags?.includes('night_market'));

describe('用餐時間', () => {
  it.each(['tainan', 'taipei', 'kaohsiung'] as const)('%s 的午餐排在 12 點前後一小時內', async (destination) => {
    const plan = await engineMutations.generatePlan(trip({ destination }));
    for (const day of plan.days) {
      const meal = day.stops.find((s) => s.spot.category === 'food' && !isMarket(s))!;
      expect(Math.abs(toMin(meal.startTime) - 12 * 60), meal.spot.name).toBeLessThanOrEqual(60);
    }
  });

  it('改成 13:00 吃午餐，餐廳就往後排，不早於 13:00', async () => {
    const mealTimes = { lunch: '13:00', dinner: '18:00' };
    const plan = await engineMutations.generatePlan(trip({ mealTimes }));
    const starts = plan.days.map((d) => d.stops.find((s) => s.spot.category === 'food')!.startTime);
    for (const start of starts) expect(start >= '13:00' && start <= '14:00', start).toBe(true);
    expect(canKeepStops(trip({ mealTimes }), trip())).toBe(false);
  });

  it('夜市等到晚餐時間才開始，並寫出空檔；調整行程後照樣保留', async () => {
    const plan = await engineMutations.generatePlan(
      trip({ destination: 'taipei', days: 2, preferredTags: ['night_market'] })
    );
    const day = plan.days[0];
    expect(isMarket(day.stops.at(-1)!)).toBe(true);
    expect(day.stops.at(-1)!.startTime).toBe('18:00');
    const edited = engineMutations.removeStop(plan, 1, day.stops[1].stopId);
    expect(edited.days[0].stops.at(-1)!.startTime).toBe('18:00');
    expect(edited.days[0].legs.some((l) => l.discountNotes.some((n) => n.includes('空檔')))).toBe(true);
  });

  it('美食多一點時，第二頓正餐排在晚餐時間，下午補上附近景點', async () => {
    const plan = await engineMutations.generatePlan(trip({ foodBalance: 'more_food' }));
    for (const day of plan.days) {
      const meals = day.stops.filter((s) => s.spot.category === 'food');
      // 最後一天要趕回家，等不到晚餐就只留午餐
      if (day.dayIndex < plan.days.length) expect(meals).toHaveLength(2);
      if (meals.length > 1) expect(meals[1].startTime >= '18:00', meals[1].startTime).toBe(true);
      const gaps = day.stops.slice(1).map((s, i) => toMin(s.startTime) - toMin(day.stops[i].endTime));
      expect(Math.max(...gaps)).toBeLessThan(150);
      expect(new Set(day.stops.map((s) => s.spot.id)).size).toBe(day.stops.length);
    }
    const ids = plan.days.flatMap((d) => d.stops.map((s) => s.spot.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('不會自動排早餐店當午餐或晚餐', async () => {
    const plan = await engineMutations.generatePlan(trip({ destination: 'penghu', foodBalance: 'more_food' }));
    expect(plan.days.flatMap((d) => d.stops.map((s) => s.spot.name)).filter((n) => n.includes('早餐'))).toEqual([]);
  });

  it('趕船的那天等不到晚餐，只留一頓正餐', async () => {
    const plan = await engineMutations.generatePlan(
      trip({ destination: 'xiaoliuqiu', foodBalance: 'more_food', preferredTransport: ['ferry', 'scooter'] })
    );
    const last = plan.days.at(-1)!;
    expect(last.skipMealWaits).toBe(true);
    const meals = last.stops.filter((s) =>
      s.spot.tags?.some((t) => ['meal', 'street_food', 'seafood'].includes(t)) &&
      !s.spot.tags.includes('afternoon_tea') && s.spot.category === 'food');
    expect(meals.length).toBeLessThanOrEqual(1);
  });

  it('表單可以改，改回預設就不記', () => {
    const latest: { value?: TripDraftInput } = {};
    const Host = () => {
      const [value, setValue] = useState<TripDraftInput>(trip());
      latest.value = value;
      return <SurveyWizard value={value} onChange={setValue} onSubmit={() => {}} />;
    };
    render(<Host />);
    fireEvent.click(screen.getByRole('button', { name: /^玩法/ }));
    fireEvent.change(screen.getByLabelText('午餐'), { target: { value: '13:00' } });
    expect(latest.value?.mealTimes).toEqual({ lunch: '13:00', dinner: '18:00' });
    fireEvent.change(screen.getByLabelText('午餐'), { target: { value: '12:00' } });
    expect(latest.value?.mealTimes).toBeUndefined();
  });
});

const dayFromNow = (n: number) => new Date(Date.now() + 8 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
const slots = (date: string, key: string, day: string, night: string) => ({
  Time: [
    { StartTime: `${date}T06:00:00+08:00`, ElementValue: { [key]: day } },
    { StartTime: `${date}T18:00:00+08:00`, ElementValue: { [key]: night } },
  ],
});
const weekFile = (date: string, summary: string, rain: [string, string] = ['20', '60']) =>
  JSON.stringify(
    ['金門縣', '澎湖縣'].map((LocationName) => ({
      LocationName,
      WeatherElement: [
        slots(date, 'Weather', summary, '多雲'),
        slots(date, 'MaxTemperature', '22', '19'),
        slots(date, 'MinTemperature', '18', '16'),
        slots(date, 'ProbabilityOfPrecipitation', ...rain),
      ],
    })),
    null,
    1
  );
const seaFile = (date: string, wave: string, wind: string, Update = new Date().toISOString().replace('Z', '+00:00')) => ({
  cwaopendata: {
    Dataset: {
      DatasetInfo: { Update },
      Locations: {
        Location: [
          {
            LocationName: '澎湖海面',
            WeatherElement: [
              slots(date, 'BeaufortScaleDescription', wind, wind),
              slots(date, 'WaveHeightDescription', wave, wave),
            ],
          },
        ],
      },
    },
  },
});
/** 氣象署檔案伺服器：HEAD 給長度，帶 Range 時回傳 slice */
const stubCwa = (week: string, sea: unknown, slice = week, modified = new Date().toUTCString()) => {
  const mock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === SEA_URL) return new Response(JSON.stringify(sea));
    const headers = { 'content-length': '1000000', 'last-modified': modified };
    if (init?.method === 'HEAD') return new Response(null, { headers });
    return new Response(init?.headers ? slice : week, { headers });
  });
  vi.stubGlobal('fetch', mock);
  return mock;
};

describe('一週天氣與海象預報', () => {
  const penghuDay = (date: string): DayPlan => ({ ...mockPenghuTripPlan.days[0], date });

  it('只有片段也讀得到自己的縣市；取白天天氣、全天高低溫與最高降雨機率', () => {
    const date = dayFromNow(2);
    const text = weekFile(date, '陰短暫雨');
    const expected = { [date]: { summary: '陰短暫雨', minTempC: 16, maxTempC: 22, rainPct: 60 } };
    expect(parseWeekForecast(text, '澎湖縣')).toEqual(expected);
    expect(parseWeekForecast(text.slice(200), '澎湖縣')).toEqual(expected);
    expect(parseWeekForecast(text.slice(0, -200), '澎湖縣')).toBeNull();
    expect(parseWeekForecast(text, '臺北市')).toBeNull();
    expect(parseWeekForecast(weekFile(date, '晴', ['-', '-']), '澎湖縣')![date]).not.toHaveProperty('rainPct');
  });

  it('海象取當天最大浪高與平均風力；過舊、缺數字、不是這個海域都不採用', () => {
    const date = dayFromNow(2);
    const read = (wave: string, wind: string, update?: string) =>
      parseSeaForecast(seaFile(date, wave, wind, update), 'penghu');
    expect(read('3轉2再轉5公尺', '5至6陣風8級')![date]).toMatchObject({ level: 'red', waveHeightM: 5, windBeaufort: 6 });
    expect(read('2轉3公尺', '4至5陣風7級')![date].level).toBe('orange');
    expect(read('1公尺以下', '3級')![date].level).toBe('green');
    expect(read('', '5級')).toEqual({});
    expect(read('1公尺', '3級', '2026-01-01T00:00:00+08:00')).toBeNull();
    expect(parseSeaForecast(seaFile(date, '1公尺', '3級'), 'kinmen')).toBeNull();
    expect(parseSeaForecast({}, 'penghu')).toBeNull();
  });

  it('花東依緯度分縣市，天數用台灣時間算', () => {
    expect(countyFor('hualien_taitung', 23.9)).toBe('花蓮縣');
    expect(countyFor('hualien_taitung', 22.8)).toBe('臺東縣');
    expect(daysUntil('2027-01-05', Date.parse('2027-01-03T17:00:00Z'))).toBe(1);
  });

  it('一週內顯示天氣、降雨機率與海象，只抓一段檔案', async () => {
    const date = dayFromNow(2);
    const mock = stubCwa(weekFile(date, '陰短暫雨'), seaFile(date, '2轉3公尺', '5級'));
    render(<DayForecast day={penghuDay(date)} />);
    const text = (await screen.findByRole('note', { name: '天氣預報' })).textContent!;
    expect(text).toContain('澎湖縣預報陰短暫雨，16～22°C，降雨機率 60%，記得帶傘');
    expect((await screen.findByRole('note', { name: '海象預報' })).textContent).toContain('橘燈');
    const weekGets = mock.mock.calls.filter(([url, init]) => url === COUNTY_WEEK_URL && !init?.method);
    expect(weekGets).toHaveLength(1);
    expect(weekGets[0][1]?.headers).toHaveProperty('Range');
  });

  it('切到的那段沒有自己的縣市，就改抓整份；檔案太舊就不顯示', async () => {
    const date = dayFromNow(2);
    stubCwa(weekFile(date, '晴'), {}, '沒切到');
    render(<DayForecast day={penghuDay(date)} />);
    expect((await screen.findByRole('note', { name: '天氣預報' })).textContent).toContain('晴');
    cleanup();
    const mock = stubCwa(weekFile(date, '晴'), {}, undefined, 'Thu, 01 Jan 2026 00:00:00 GMT');
    const { container } = render(<DayForecast day={penghuDay(date)} />);
    await waitFor(() => expect(mock).toHaveBeenCalledTimes(4));
    expect(container.textContent).toBe('');
  });

  it('海象還沒報到那天就說明；當天的海象交給即時天氣', async () => {
    stubCwa(weekFile(dayFromNow(6), '晴'), seaFile(dayFromNow(2), '1公尺', '3級'));
    const { container } = render(<DayForecast day={penghuDay(dayFromNow(6))} />);
    await waitFor(() => expect(container.textContent).toContain('海象預報大約只到四天後'));
    cleanup();
    const mock = stubCwa(weekFile(dayFromNow(0), '晴'), seaFile(dayFromNow(0), '5公尺', '8級'));
    render(<DayForecast day={penghuDay(dayFromNow(0))} />);
    await screen.findByRole('note', { name: '天氣預報' });
    expect(mock.mock.calls.some(([url]) => url === SEA_URL)).toBe(false);
  });

  it('超過一週只說明，不抓資料；抓不到時不顯示', async () => {
    const fetchMock = vi.fn(async () => Promise.reject(new TypeError('offline')));
    vi.stubGlobal('fetch', fetchMock);
    const { container, rerender } = render(<DayForecast day={penghuDay(dayFromNow(7))} />);
    expect(container.textContent).toContain('天氣預報只有一週');
    expect(fetchMock).not.toHaveBeenCalled();
    rerender(<DayForecast day={penghuDay(dayFromNow(1))} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(container.textContent).toBe('');
  });
});
