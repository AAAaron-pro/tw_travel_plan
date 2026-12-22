// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { calculateBudgetAndSplits, REGION_TRANSFER_NOTE } from '../../engine';
import { mockTainanTripPlan } from '../../schema/mockTripData';
import { regionOfDay, TripInputSchema, tripSegments, type TripInput, type TripSegment } from '../../schema/trip';
import { SurveyWizard } from '../components/SurveyWizard';
import { tripLabel } from '../constants/labels';
import { applyClarificationAnswersToInput, canKeepStops, engineMutations, searchRegionSpots } from '../lib/engineAdapter';
import { addRegion, removeRegion, resizeSegments, toRoutePatch } from '../lib/tripRoute';
import type { TripDraftInput } from '../types/mutations';

const trip = (route: TripSegment[], overrides: Partial<TripInput> = {}): TripInput => ({
  ...mockTainanTripPlan.input,
  origin: 'taipei_keelung',
  startDate: '2027-03-09',
  mustVisit: undefined,
  preferredTags: undefined,
  preferredTransport: ['hsr', 'tra', 'taiwan_tourist_shuttle'],
  ...toRoutePatch(route),
  ...overrides,
});
const CENTRAL: TripSegment[] = [
  { region: 'taichung', days: 2 },
  { region: 'nantou', days: 2 },
  { region: 'tainan', days: 1 },
];

describe('跨縣市行程', () => {
  it('每天待在輪到的縣市，天數、日期、站點編號連續', async () => {
    const plan = await engineMutations.generatePlan(trip(CENTRAL));
    expect(plan.days.map((d) => d.dayIndex)).toEqual([1, 2, 3, 4, 5]);
    expect(plan.days.map((d) => d.date)).toEqual([9, 10, 11, 12, 13].map((d) => `2027-03-${String(d).padStart(2, '0')}`));
    for (const day of plan.days) {
      expect(day.stops.length).toBeGreaterThan(0);
      for (const stop of day.stops) expect(stop.spot.region).toBe(regionOfDay(plan.input, day.dayIndex));
    }
    const ids = plan.days.flatMap((d) => d.stops.map((s) => s.stopId));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('換縣市那天早上先移動，從前一站出發、趕得上第一站', async () => {
    const plan = await engineMutations.generatePlan(trip(CENTRAL));
    const moves = plan.days.map((d) => d.legs.filter((l) => l.discountNotes.includes(REGION_TRANSFER_NOTE)));
    expect(moves.map((m) => m.length)).toEqual([0, 0, 1, 0, 1]);
    for (const i of [2, 4]) {
      const leg = plan.days[i].legs[0];
      expect(leg.from).toBe(plan.days[i - 1].stops.at(-1)!.spot.name);
      expect(leg.to).toBe(plan.days[i].stops[0].spot.name);
      expect(leg.arrivalTime! <= plan.days[i].stops[0].startTime).toBe(true);
      expect(leg.departureTime! >= '08:45').toBe(true);
    }
  });

  it('各段車資加起來等於預算的交通費', async () => {
    const plan = await engineMutations.generatePlan(
      trip([{ region: 'taichung', days: 1 }, { region: 'tainan', days: 2 }])
    );
    const fares = plan.days.flatMap((d) => d.legs).reduce((sum, l) => sum + l.groupTotalFareTwd, 0);
    expect(fares).toBe(plan.budget.transportTwd);
    // 台北→台中 700、台中→台南 650、台南→台北 1350，遠期早鳥前的原價
    const { input } = plan;
    const single = calculateBudgetAndSplits({ ...input, route: undefined, destination: 'tainan' }, undefined, 0);
    expect(calculateBudgetAndSplits(input, undefined, 0).transportTwd).toBe(single.transportTwd);
  });

  it('微調跨縣市那天的景點，移動那段還在', async () => {
    const plan = await engineMutations.generatePlan(trip(CENTRAL));
    const day = plan.days[2];
    const moved = engineMutations.moveStop(plan, 3, day.stops[0].stopId, 'down').days[2];
    expect(moved.legs[0].discountNotes).toContain(REGION_TRANSFER_NOTE);
    expect(moved.legs[0].to).toBe(moved.stops[0].spot.name);
    expect(moved.legs).toHaveLength(day.legs.length);
    const removed = engineMutations.removeStop(plan, 3, day.stops[0].stopId).days[2];
    expect(removed.legs[0].to).toBe(removed.stops[0].spot.name);
  });

  it('不同縣市的必去地點排進各自的天數；加景點只找當天的縣市', async () => {
    const [a] = await searchRegionSpots('nantou', '日月潭');
    const [b] = await searchRegionSpots('tainan', '奇美博物館');
    const plan = await engineMutations.generatePlan(
      trip(CENTRAL, { mustVisit: [a, b].map((s) => ({ kind: 'library', spotId: s.id })) })
    );
    const dayOf = (id: string) => plan.days.find((d) => d.stops.some((s) => s.spot.id === id))?.dayIndex;
    expect([3, 4]).toContain(dayOf(a.id));
    expect(dayOf(b.id)).toBe(5);
    expect(plan.reviewWarnings.some((w) => w.message.includes('排不進去'))).toBe(false);
    const found = await engineMutations.findSpotsToAdd(plan, 3, '');
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((c) => c.spot.region === 'nantou')).toBe(true);
  });

  it('路線和天數對不上時當成單一縣市，重複的縣市擋下', () => {
    const input = trip(CENTRAL);
    expect(tripSegments({ ...input, days: 9 })).toEqual([{ region: 'taichung', days: 9 }]);
    expect(tripLabel(input)).toBe('台中、南投、台南');
    expect(TripInputSchema.safeParse({ ...input, route: [CENTRAL[0], CENTRAL[0]] }).success).toBe(false);
    expect(canKeepStops({ ...input, route: undefined }, input)).toBe(false);
    const longer = applyClarificationAnswersToInput(input, [
      { optionId: 'x', label: '7 天', fieldKey: 'days', value: 7 },
    ]);
    expect(longer.route?.map((s) => s.days)).toEqual([2, 2, 3]);
  });

  it('加減縣市與天數，總天數對得上', () => {
    expect(addRegion([{ region: 'taichung', days: 3 }], 'nantou').map((s) => s.days)).toEqual([2, 1]);
    expect(addRegion([{ region: 'taichung', days: 1 }], 'nantou').map((s) => s.days)).toEqual([1, 1]);
    expect(resizeSegments(CENTRAL, 3).map((s) => s.days)).toEqual([1, 1, 1]);
    expect(resizeSegments(CENTRAL, 1).map((s) => s.days)).toEqual([1, 1, 1]);
    expect(removeRegion(CENTRAL, 'taichung').map((s) => s.days)).toEqual([4, 1]);
  });
});

describe('表單選好幾個縣市', () => {
  afterEach(cleanup);
  const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

  it('點選加入、調天數、點掉、改回單一縣市', () => {
    const latest: { value?: TripDraftInput } = {};
    const Host = () => {
      const [value, setValue] = useState<TripDraftInput>({ ...trip([{ region: 'taichung', days: 3 }]) });
      latest.value = value;
      return <SurveyWizard value={value} onChange={setValue} onSubmit={() => undefined} />;
    };
    render(<Host />);
    press(/^目的地/);
    const multi = () => screen.getByRole('checkbox', { name: /一趟跑好幾個縣市/ });
    fireEvent.click(multi());
    press('南投');
    press('台南');
    expect(latest.value?.route).toEqual([
      { region: 'taichung', days: 1 },
      { region: 'nantou', days: 1 },
      { region: 'tainan', days: 1 },
    ]);
    expect(screen.queryByRole('button', { name: '澎湖' })).toBeNull();
    press('增加南投天數');
    expect(latest.value?.days).toBe(4);
    expect(screen.getByRole('button', { name: '目的地：台中等 3 個縣市' })).toBeTruthy();
    press('台中');
    expect(latest.value).toMatchObject({ destination: 'nantou', days: 4 });
    fireEvent.click(multi());
    expect(latest.value).toMatchObject({ destination: 'nantou', days: 4, route: undefined });
  });
});
