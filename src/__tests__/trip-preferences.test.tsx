// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildClarificationQuestions } from '../../engine/clarifier';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import type { RegionCode, TripInput } from '../../schema/trip';
import { SurveyWizard } from '../components/SurveyWizard';
import { canKeepStops, engineMutations, ensureRegionSpots, searchRegionSpots } from '../lib/engineAdapter';
import type { TripDraftInput } from '../types/mutations';

afterEach(cleanup);

const tripTo = (destination: RegionCode, patch: Partial<TripInput> = {}): TripInput => ({
  ...mockPenghuTripPlan.input,
  destination,
  startDate: '2027-03-09',
  days: 2,
  pace: 'balanced',
  group: { ...mockPenghuTripPlan.input.group, adult: 2, senior65Plus: 0, child3To12: 0, infantUnder3: 0 },
  mustVisit: undefined,
  avoidRainOutdoor: false,
  tripFocus: undefined,
  preferredTransport: ['rental_car'],
  ...patch,
});

const isMarket = (tags?: string[]) => Boolean(tags?.includes('night_market'));

describe('美食與景點比例', () => {
  it.each([
    ['more_food', 2],
    ['balanced', 1],
    ['more_sights', 0],
  ] as const)('台南、台北選 %s 時，每天有 %i 站是吃的', async (foodBalance, meals) => {
    for (const region of ['tainan', 'taipei'] as const) {
      const plan = await engineMutations.generatePlan(tripTo(region, { foodBalance }));
      for (const day of plan.days) {
        // 補下午空檔會多排景點；最後一天要趕回家，等不到晚餐就只留午餐
        expect(day.stops.length).toBeGreaterThanOrEqual(4);
        const eaten = day.stops.filter((s) => s.spot.category === 'food' && !isMarket(s.spot.tags));
        const isLastDay = day.dayIndex === plan.days.length;
        expect(eaten.length).toBeGreaterThanOrEqual(isLastDay ? Math.min(meals, 1) : meals);
        expect(eaten.length).toBeLessThanOrEqual(meals);
      }
    }
  });

  it('喜歡夜市時一天最多一個，而且排在當天最後', async () => {
    const plan = await engineMutations.generatePlan(
      tripTo('taipei', { foodBalance: 'more_sights', preferredTags: ['old_street', 'night_market'] })
    );
    for (const day of plan.days) {
      const flags = day.stops.map((s) => isMarket(s.spot.tags));
      expect(flags.filter(Boolean)).toHaveLength(1);
      expect(flags.at(-1)).toBe(true);
    }
  });

  it('選吃好料時，夜市不會排在白天，每天都有午餐', async () => {
    for (const startDate of ['2027-01-19', '2027-01-20', '2027-01-22']) {
      const plan = await engineMutations.generatePlan(
        tripTo('tainan', {
          startDate, days: 3, tripFocus: ['food'], foodBalance: 'more_food',
          preferredTags: ['street_food', 'night_market'], preferredTransport: ['hsr'],
        })
      );
      for (const day of plan.days) {
        const label = `${startDate} 第 ${day.dayIndex} 天`;
        for (const s of day.stops.filter((x) => isMarket(x.spot.tags))) expect(s.startTime >= '16:30', label).toBe(true);
        expect(day.stops.some((s) => s.spot.category === 'food' && s.startTime >= '10:30' && s.startTime <= '13:30'), label).toBe(true);
        expect(day.stops.length, label).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('自己指定的夜市留著，等不到晚上就提醒還沒擺攤', async () => {
    const market = (await ensureRegionSpots('tainan')).find((s) => s.name.includes('武聖夜市'))!;
    const plan = await engineMutations.generatePlan(
      tripTo('tainan', { startDate: '2027-01-20', days: 1, mustVisit: [{ kind: 'library', spotId: market.id }] })
    );
    const stop = plan.days[0].stops.find((s) => s.spot.id === market.id)!;
    expect(stop).toBeDefined();
    const warned = plan.reviewWarnings.some((w) => w.code === 'CLOSED_HOURS' && w.message.includes(market.name));
    expect(stop.startTime < '16:30').toBe(true);
    expect(warned).toBe(true);
  });

  it('表單選過比例就不再出風格反問卡；改比例要重新排景點', () => {
    const tags = [
      { tag: 'family' as const, label: '親子', count: 5 },
      { tag: 'temple' as const, label: '宗教廟宇', count: 4 },
    ];
    const input = tripTo('tainan');
    expect(buildClarificationQuestions(input, [], tags)).toHaveLength(1);
    const chosen: TripInput = { ...input, foodBalance: 'balanced' };
    expect(buildClarificationQuestions(chosen, [], tags)).toHaveLength(0);
    expect(canKeepStops(chosen, input)).toBe(false);
  });
});

describe('一定要去的地方', () => {
  it('指定的景點會排進行程，避開公休日，也不會讓預算方案多算一次門票', async () => {
    const pool = await ensureRegionSpots('tainan');
    // 2027-03-08 是週一，第一天公休的點要排到第二天
    const picked = pool.find(
      (s) => s.region === 'tainan' && s.closedDays.join() === '1' && s.estimatedCostTwd > 0
    )!;
    const plan = await engineMutations.generatePlan(
      tripTo('tainan', {
        startDate: '2027-03-08',
        mustVisit: [{ kind: 'library', spotId: picked.id }],
      })
    );
    expect(plan.days[1].stops.map((s) => s.spot.id)).toContain(picked.id);
    expect(engineMutations.proposeBudgetTradeoffs!(plan.input, undefined, plan.days).currentProjectedTotalTwd).toBe(
      plan.budget.discountedTotalTwd
    );
  });

  it('名稱中間隔著字也找得到，找得到完全符合的就不放寬', async () => {
    const names = async (region: RegionCode, q: string) =>
      (await searchRegionSpots(region, q)).map((s) => s.name);
    expect(await names('taipei', '士林夜市')).toContain('士林觀光夜市');
    expect((await names('tainan', '赤崁')).every((n) => n.includes('赤崁'))).toBe(true);
    expect(await names('tainan', '不存在的地方')).toEqual([]);
  });

  it('排不進去時會提醒', async () => {
    const plan = await engineMutations.generatePlan(
      tripTo('tainan', { mustVisit: [{ kind: 'library', spotId: 'not-in-library' }] })
    );
    expect(plan.reviewWarnings.some((w) => w.message.includes('一定要去'))).toBe(true);
  });
});

describe('表單', () => {
  const setup = () => {
    const onSubmit = vi.fn();
    const latest: { value?: TripDraftInput } = {};
    const Harness = () => {
      const [value, setValue] = useState<TripDraftInput>({ ...tripTo('tainan'), startDate: '2099-03-10' });
      latest.value = value;
      return <SurveyWizard value={value} onChange={setValue} onSubmit={onSubmit} />;
    };
    render(<Harness />);
    return { onSubmit, latest };
  };
  const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

  it('可以選比例與類型，再按一次就取消', () => {
    const { latest } = setup();
    expect(screen.getByRole('button', { name: '重點：還沒選' })).toBeTruthy();
    press(/^美食多一點/);
    press('老街夜市');
    expect(latest.value).toMatchObject({
      foodBalance: 'more_food',
      preferredTags: ['old_street', 'night_market'],
    });
    expect(screen.getByRole('button', { name: '重點：美食多一點、老街夜市' })).toBeTruthy();
    press(/^美食多一點/);
    press('老街夜市');
    expect(latest.value?.foodBalance).toBeUndefined();
    expect(latest.value?.preferredTags).toBeUndefined();
  });

  it('排之前先問重點：最多兩個，會帶出類型與美食比例，選「都可以」就清掉', () => {
    const { latest, onSubmit } = setup();
    press('開始排行程、算優惠');
    expect(screen.getByRole('alert').textContent).toBe('請選這趟的重點');
    press(/^吃好料/);
    press(/^看風景/);
    expect(latest.value).toMatchObject({ tripFocus: ['food', 'scenery'], foodBalance: 'more_food' });
    expect(latest.value?.preferredTags).toEqual(expect.arrayContaining(['street_food', 'scenic']));
    press(/^在地文化/);
    expect(latest.value).toMatchObject({ tripFocus: ['scenery', 'culture'] });
    expect(latest.value?.foodBalance).toBeUndefined();
    expect(latest.value?.preferredTags).not.toContain('street_food');
    press(/^都可以/);
    expect(latest.value).toMatchObject({ tripFocus: ['any'], preferredTags: undefined });
    press('開始排行程、算優惠');
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('可以搜尋、選超過 3 個並分類列出、移除；換目的地會清空', async () => {
    const { latest } = setup();
    press(/^一定要去的地方/);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '奇美博物館' } });
    fireEvent.click(await screen.findByRole('button', { name: '一定要去奇美博物館' }));
    for (let i = 0; i < 4; i++) {
      fireEvent.click((await screen.findAllByRole('button', { name: /^一定要去(?!的地方)/ }))[0]);
    }
    expect(latest.value?.mustVisit).toHaveLength(5);
    expect(screen.getByRole('searchbox')).toBeTruthy();
    const picked = (await screen.findByRole('button', { name: '不去奇美博物館' })).closest('ul')!;
    expect(picked.getAttribute('aria-label')).toMatch(/^已選的(景點|展覽)$/);
    fireEvent.click(await within(picked).findByRole('button', { name: '不去奇美博物館' }));
    expect(latest.value?.mustVisit).toHaveLength(4);
    press(/^目的地/);
    press('澎湖');
    expect(latest.value?.mustVisit).toBeUndefined();
  });
});

describe('知名景點可以指定', () => {
  it.each([
    ['tainan', ['四草', '億載金城']],
    ['taichung', ['彩虹眷村', '國家歌劇院']],
    ['kaohsiung', ['蓮池潭', '六合夜市']],
    ['hualien_taitung', ['清水斷崖']],
    ['pingtung', ['海生館', '龍磐公園', '船帆石']],
  ] as const)('%s 的 %j 找得到，也排在有開的日子', async (region, names) => {
    const spots = await Promise.all(names.map(async (n) => (await searchRegionSpots(region, n))[0]!));
    const plan = await engineMutations.generatePlan(
      tripTo(region, { days: 3, mustVisit: spots.map((s) => ({ kind: 'library', spotId: s.id })) })
    );
    for (const spot of spots) {
      const day = plan.days.find((d) => d.stops.some((s) => s.spot.id === spot.id));
      expect(day, spot.name).toBeDefined();
      expect(spot.closedDays).not.toContain(new Date(`${day!.date}T00:00:00Z`).getUTCDay());
    }
  });
});
