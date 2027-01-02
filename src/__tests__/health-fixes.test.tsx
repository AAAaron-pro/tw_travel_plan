// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tripActivityCosts, islandKey, isGatewayIsland, isletOf } from '../../engine';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import type { TripInput, TripPlanResult } from '../../schema/trip';
import { TakeawayToolbar } from '../components/TakeawayToolbar';
import { computeAdvanceDays, engineMutations, ensureRegionSpots } from '../lib/engineAdapter';
import { createDefaultShareClient, loadSavedPlans, savePlanToOfflineList } from '../lib/takeaway';

const inputFor = (overrides: Partial<TripInput>): TripInput => ({
  ...mockPenghuTripPlan.input,
  group: { ...mockPenghuTripPlan.input.group, adult: 2, collegeStudent: 0, senior65Plus: 0, child3To12: 0, infantUnder3: 0, disabled: 0, disabledCompanion: 0, offshoreResidentCount: 0 },
  origin: 'taipei_keelung',
  destination: 'kaohsiung',
  startDate: '2027-05-12',
  days: 2,
  roomCount: 1,
  budgetPerPersonTwd: 9000,
  preferredTransport: ['hsr'],
  mustVisit: undefined,
  avoidRainOutdoor: false,
  ...overrides,
});
const legFares = (p: TripPlanResult) =>
  p.days.flatMap((d) => d.legs).reduce((sum, l) => sum + l.groupTotalFareTwd, 0);
const splitTotal = (p: TripPlanResult) =>
  p.budget.perIdentitySplit.reduce((sum, s) => sum + s.count * s.totalPerPersonTwd, 0) +
  p.budget.roundingRemainderTwd;

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('金額', () => {
  it('早鳥價排好的行程，出發前一天刪景點或換雨備，票價不會變貴', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2027, 2, 30));
    const plan = await engineMutations.generatePlan(inputFor({}));
    expect(computeAdvanceDays('2027-05-12')).toBe(43);

    vi.setSystemTime(new Date(2027, 4, 11));
    const removed = engineMutations.removeStop(plan, 1, plan.days[0].stops[1].stopId);
    expect(removed.budget.transportTwd).toBe(legFares(removed));

    const day = plan.days.find((d) => d.stops.some((s) => s.backupSpot))!;
    const stop = day.stops.find((s) => s.backupSpot)!;
    const swapped = engineMutations.toggleStopRainBackup!(plan, day.dayIndex, stop.stopId);
    expect(swapped).not.toBe(plan);
    expect(swapped.budget.transportTwd).toBe(legFares(swapped));
  });

  it('春節連假的住宿照假日價算，假日也會標出來', async () => {
    const trip = (startDate: string) =>
      engineMutations.generatePlan(inputFor({ destination: 'tainan', startDate, days: 3, lodgingTier: 'standard' }));
    const [usual, holiday] = [await trip('2027-03-09'), await trip('2027-02-09')];
    expect(usual.days.map((d) => d.isHolidayOrWeekend)).toEqual([false, false, false]);
    expect(holiday.days.map((d) => d.isHolidayOrWeekend)).toEqual([true, true, false]);
    expect(holiday.budget.lodgingTwd).toBeGreaterThan(usual.budget.lodgingTwd);
  });

  it('自己加的景點費用算進總額與分帳，刪掉就跟著拿掉，預算卡數字一致', async () => {
    const [base] = await ensureRegionSpots('kaohsiung');
    const spot = { ...base, id: 'custom-x', name: '自訂體驗', estimatedCostTwd: 3000, closedDays: [], source: 'user_input' as const, priceSource: 'user_input' as const };
    const group = { ...inputFor({}).group, infantUnder3: 1 };
    const plan = await engineMutations.generatePlan(
      inputFor({ group, mustVisit: [{ kind: 'external', spot }] })
    );
    const panel = (p: TripPlanResult) =>
      engineMutations.proposeBudgetTradeoffs!(p.input, undefined, p.days).currentProjectedTotalTwd;
    // 兩位大人各 3,000，嬰兒不用付
    expect(plan.budget.activityAndFoodTwd).toBe(tripActivityCosts(plan.days, group).totalTwd);
    expect(splitTotal(plan)).toBe(plan.budget.discountedTotalTwd);
    expect(panel(plan)).toBe(plan.budget.discountedTotalTwd);

    const day = plan.days.find((d) => d.stops.some((s) => s.spot.id === 'custom-x'))!;
    const removed = engineMutations.removeStop(
      plan,
      day.dayIndex,
      day.stops.find((s) => s.spot.id === 'custom-x')!.stopId
    );
    expect(plan.budget.activityAndFoodTwd - removed.budget.activityAndFoodTwd).toBe(6000);
    expect(splitTotal(removed)).toBe(removed.budget.discountedTotalTwd);
    expect(panel(removed)).toBe(removed.budget.discountedTotalTwd);
  });
});

describe('去回程只排真的有的路線', () => {
  const outbound = async (overrides: Partial<TripInput>) =>
    (await engineMutations.generatePlan(inputFor({ days: 3, ...overrides }))).days[0].legs[0];

  it('宜花東勾高鐵改排台鐵，從花蓮出發並寫明原因', async () => {
    for (const destination of ['kaohsiung', 'taichung', 'yunlin'] as const) {
      const leg = await outbound({ origin: 'yilan_hualien_taitung', destination });
      expect(leg.mode).toBe('tra');
      expect(leg.from).not.toContain('南港');
      expect(leg.discountNotes.join()).toContain('宜花東沒有高鐵');
    }
  });

  it('金門沒有船就排飛機，綠島從台北沒有直飛就排船', async () => {
    const kinmen = await outbound({ destination: 'kinmen', preferredTransport: ['ferry'] });
    expect(kinmen.mode).toBe('domestic_air');
    expect(kinmen.source).toBe('tdx_static');
    expect(kinmen.discountNotes.join()).toContain('查不到船班');
    const green = await outbound({ destination: 'green_island', preferredTransport: ['domestic_air'] });
    expect(green.mode).toBe('ferry');
    expect(green.from).toContain('富岡');
    expect(green.discountNotes.join()).toContain('查不到直飛航班');
  });
});

describe('跨海的島', () => {
  it('座標落在小島上的認得出來，大島上的不會誤判', async () => {
    const pool = [...(await ensureRegionSpots('penghu')), ...(await ensureRegionSpots('matsu'))];
    const key = (name: string) => islandKey(pool.find((s) => s.name === name)!);
    expect(['吉貝嶼', '員貝嶼', '東吉之眼', '大坵', '英雄坡'].map(key)).toEqual([
      '吉貝嶼', '員貝嶼', '東吉嶼', '大坵', '高登',
    ]);
    expect(['澎湖水族館', '中屯風力園區', '七美人塚', '橋仔聚落', '坤坵沙灘', '大埔石刻', '后澳村'].map(key)).toEqual([
      'main', 'main', '七美鄉', '北竿鄉', '西莒', '東莒', '北竿鄉',
    ]);
  });

  it('馬祖、澎湖頭尾兩天都在有機場或碼頭的島，不主動排要另外訂船的小島，換島會提醒', async () => {
    for (const [destination, mode] of [['matsu', 'domestic_air'], ['matsu', 'ferry'], ['penghu', 'domestic_air']] as const) {
      for (const days of [1, 2, 3, 4, 5, 6, 7]) {
        const plan = await engineMutations.generatePlan(
          inputFor({ destination, days, startDate: '2027-07-06', preferredTransport: [mode, 'scooter'] })
        );
        for (const day of [plan.days[0], plan.days.findLast((d) => d.stops.length > 0) ?? plan.days[0]]) {
          expect(day.stops.every((s) => isGatewayIsland(s.spot, mode))).toBe(true);
        }
        const stops = plan.days.flatMap((d) => d.stops);
        expect(stops.map((s) => isletOf(s.spot)).filter(Boolean)).toEqual([]);
        for (const day of plan.days) {
          expect(new Set(day.stops.map((s) => islandKey(s.spot))).size).toBeLessThanOrEqual(1);
        }
        const islands = new Set(stops.map((s) => islandKey(s.spot)));
        const warned = plan.reviewWarnings.some((w) => w.message.includes('搭船到'));
        expect(warned).toBe(islands.size > 1);
      }
    }
  });

  it('指定要去吉貝就排在中間那天，並提醒要搭船', async () => {
    const spot = (await ensureRegionSpots('penghu')).find((s) => s.name === '吉貝嶼')!;
    const plan = await engineMutations.generatePlan(
      inputFor({ destination: 'penghu', days: 3, preferredTransport: ['domestic_air'], mustVisit: [{ kind: 'library', spotId: spot.id }] })
    );
    expect(plan.days[1].stops.map((s) => s.spot.id)).toContain(spot.id);
    expect(plan.days[1].stops.every((s) => islandKey(s.spot) === '吉貝嶼')).toBe(true);
    const messages = plan.reviewWarnings.map((w) => w.message).join();
    expect(messages).toContain('第 2 天要搭船到吉貝嶼');
    expect(messages).toContain('第 3 天要搭船到主島');
  });
});

describe('收藏', () => {
  it('儲存空間滿了會說沒有收藏成功，不會假裝存好', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(savePlanToOfflineList(mockPenghuTripPlan)).toBeNull();
    expect(loadSavedPlans()).toEqual([]);
    const onSavedTripsChange = vi.fn();
    render(<TakeawayToolbar plan={mockPenghuTripPlan} shareClient={createDefaultShareClient()} onSavedTripsChange={onSavedTripsChange} />);
    fireEvent.click(screen.getByRole('button', { name: /收藏/ }));
    expect(screen.getByText(/沒有收藏成功/)).toBeTruthy();
    expect(onSavedTripsChange).not.toHaveBeenCalled();
  });
});
