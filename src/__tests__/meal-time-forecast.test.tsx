// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import type { DayPlan, TripInput } from '../../schema/trip';
import { DayForecast } from '../components/DayForecast';
import { SurveyWizard } from '../components/SurveyWizard';
import { canKeepStops, engineMutations } from '../lib/engineAdapter';
import { countyFor, daysUntil, parseWeekForecast } from '../lib/weekForecast';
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
    expect(day.legs.some((l) => l.discountNotes.some((n) => n.includes('空檔')))).toBe(true);
    const edited = engineMutations.removeStop(plan, 1, day.stops[1].stopId);
    expect(edited.days[0].stops.at(-1)!.startTime).toBe('18:00');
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
const file = (date: string, summary: string, update = new Date().toISOString()) => {
  const times = (day: string, night: string) => [
    { startTime: `${date}T06:00:00+08:00`, parameter: { parameterName: day } },
    { startTime: `${date}T18:00:00+08:00`, parameter: { parameterName: night } },
  ];
  return {
    cwaopendata: {
      dataset: {
        datasetInfo: { update },
        location: [
          {
            locationName: '澎湖縣',
            weatherElement: [
              { elementName: 'Wx', time: times(summary, '多雲') },
              { elementName: 'MaxT', time: times('22', '19') },
              { elementName: 'MinT', time: times('18', '16') },
            ],
          },
        ],
      },
    },
  };
};

describe('一週天氣預報', () => {
  const penghuDay = (date: string): DayPlan => ({ ...mockPenghuTripPlan.days[0], date });

  it('取白天的天氣與全天高低溫；過舊、格式不對、沒有縣市都不採用', () => {
    const date = dayFromNow(2);
    expect(parseWeekForecast(file(date, '陰短暫雨'), '澎湖縣')).toEqual({
      [date]: { summary: '陰短暫雨', minTempC: 16, maxTempC: 22 },
    });
    expect(parseWeekForecast(file(date, '晴', '2026-01-01T00:00:00+08:00'), '澎湖縣')).toBeNull();
    expect(parseWeekForecast({}, '澎湖縣')).toBeNull();
    expect(parseWeekForecast(file(date, '晴'), '臺北市')).toEqual({});
  });

  it('花東依緯度分縣市，天數用台灣時間算', () => {
    expect(countyFor('hualien_taitung', 23.9)).toBe('花蓮縣');
    expect(countyFor('hualien_taitung', 22.8)).toBe('臺東縣');
    expect(daysUntil('2027-01-05', Date.parse('2027-01-03T17:00:00Z'))).toBe(1);
  });

  it('一週內顯示預報，下雨時提醒帶傘', async () => {
    const date = dayFromNow(2);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(file(date, '陰短暫雨')))));
    render(<DayForecast day={penghuDay(date)} />);
    const text = (await screen.findByRole('note', { name: '天氣預報' })).textContent!;
    expect(text).toContain('澎湖縣預報陰短暫雨，16～22°C，記得帶傘');
  });

  it('超過一週只說明，不抓資料；抓不到時不顯示', async () => {
    const fetchMock = vi.fn(async () => Promise.reject(new TypeError('offline')));
    vi.stubGlobal('fetch', fetchMock);
    const { container, rerender } = render(<DayForecast day={penghuDay(dayFromNow(7))} />);
    expect(container.textContent).toContain('天氣預報只有一週');
    expect(fetchMock).not.toHaveBeenCalled();
    rerender(<DayForecast day={penghuDay(dayFromNow(1))} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(container.textContent).toBe('');
  });
});
