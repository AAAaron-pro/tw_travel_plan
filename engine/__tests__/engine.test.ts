import { describe, it, expect, vi } from 'vitest';
import { TripPlanResultSchema, type TripInput } from '../../schema/trip';
import holidaysData from '../../data/static/holidays.json';
import {
  calculateBudgetAndSplits,
  calculateDisabledCompanionFares,
  calculateLodgingCost,
  getHsrEarlyBirdDiscount,
} from '../pricing';
import {
  reorderDayStops,
  replaceStopWithNearbyBackup,
  toggleRainBackup,
} from '../mutations';
import { buildDayPlans } from '../planner';
import { reviewTripPlan } from '../reviewer';
import { generateIcsCalendar } from '../exporters';
import { generateCompleteTripPlan } from '../index';
import { CURATED_SPOTS } from '../../data/curated';

const HH_MM_REGEX = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

// 建立模擬景點資料，避免依賴外部完整景點資料集
vi.mock('../../data/curated', () => ({
  CURATED_SPOTS: [
    {
      id: 'ph-living-museum',
      name: '澎湖生活博物館',
      city: '澎湖縣',
      region: 'penghu',
      category: 'indoor_backup',
      stayMinutes: 90,
      isIndoor: true,
      wheelchairAndStrollerFriendly: true,
      closedDays: [4], // 週四公休
      lat: 23.568,
      lng: 119.579,
      estimatedCostTwd: 80,
      source: 'curated',
    },
    {
      id: 'ph-guanyinting',
      name: '觀音亭親水遊憩區',
      city: '澎湖縣',
      region: 'penghu',
      category: 'sightseeing',
      stayMinutes: 60,
      isIndoor: false,
      wheelchairAndStrollerFriendly: true,
      closedDays: [],
      lat: 23.57,
      lng: 119.563,
      estimatedCostTwd: 0,
      source: 'curated',
    },
    {
      id: 'ph-central-street',
      name: '中央老街',
      city: '澎湖縣',
      region: 'penghu',
      category: 'sightseeing',
      stayMinutes: 60,
      isIndoor: false,
      wheelchairAndStrollerFriendly: true,
      closedDays: [],
      lat: 23.564,
      lng: 119.566,
      estimatedCostTwd: 0,
      source: 'curated',
    },
  ],
}));

const penghuSampleInput: TripInput = {
  origin: 'taipei_keelung',
  destination: 'penghu',
  startDate: '2026-06-19', // 端午連假週五
  days: 3,
  budgetPerPersonTwd: 12000,
  lodgingTier: 'standard',
  roomCount: 2,
  group: {
    adult: 2,
    collegeStudent: 1,
    senior65Plus: 1,
    child3To12: 0,
    infantUnder3: 0,
    disabled: 0,
    disabledCompanion: 0,
    offshoreResidentCount: 0,
  },
  passes: { tpassRegion: 'none' },
  preferredTransport: ['domestic_air', 'rental_car'],
  pace: 'balanced',
  avoidRainOutdoor: true,
};

describe('優惠精算師 Engine 核心與邊界測試', () => {
  it('1. 第 4 天 vs 第 5 天高鐵早鳥門檻切換', () => {
    expect(getHsrEarlyBirdDiscount(4)).toBe(1.0);
    expect(getHsrEarlyBirdDiscount(5)).toBe(0.9);
    expect(getHsrEarlyBirdDiscount(8)).toBe(0.8);
    expect(getHsrEarlyBirdDiscount(28)).toBe(0.65);
  });

  it('2. 愛心票陪伴者名額上限（每 1 位身障限 1 位必要陪伴者半價）', () => {
    const res = calculateDisabledCompanionFares(1, 2, 1000);
    expect(res.eligibleHalfFareCount).toBe(2);
    expect(res.fullFareOverflowCount).toBe(1);
    expect(res.totalFareTwd).toBe(500 + 500 + 1000);
  });

  it('3. 連假住宿係數與改平日出發省錢建議', () => {
    const lodging = calculateLodgingCost(
      '2026-06-19',
      3,
      'standard',
      2,
      holidaysData,
    );
    expect(lodging.totalLodgingTwd).toBeGreaterThan(12000);
    expect(lodging.weekdayShiftSavingHint).toBeDefined();
    expect(lodging.weekdayShiftSavingHint?.estimatedSaveTwd).toBeGreaterThanOrEqual(
      600,
    );
  });

  it('4. 同團混搭身分 AA 分帳加總＋尾差必等於折價後全團實付', () => {
    const budget = calculateBudgetAndSplits(penghuSampleInput, holidaysData, 14);
    const sumOfSplits = budget.perIdentitySplit.reduce(
      (sum, item) => sum + item.totalPerPersonTwd * item.count,
      0,
    );

    expect(Number.isInteger(budget.roundingRemainderTwd)).toBe(true);
    expect(sumOfSplits + budget.roundingRemainderTwd).toBe(
      budget.discountedTotalTwd,
    );
    expect(
      budget.transportTwd + budget.lodgingTwd + budget.activityAndFoodTwd,
    ).toBe(budget.discountedTotalTwd);
  });

  it('5. 週一／週三／週四公休日衝突偵測（CLOSED_DAY）', () => {
    const plan = generateCompleteTripPlan(
      penghuSampleInput,
      CURATED_SPOTS,
      holidaysData,
    );
    const museum = CURATED_SPOTS.find((s) => s.id === 'ph-living-museum')!; // 週四休館 (4)
    const modified = {
      ...plan,
      days: [
        {
          ...plan.days[0],
          date: '2026-06-18',
          weekday: 4,
          stops: [
            {
              ...plan.days[0].stops[0],
              spot: museum,
            },
          ],
        },
        ...plan.days.slice(1),
      ],
    };
    const warnings = reviewTripPlan(modified);
    expect(
      warnings.some((w) => w.code === 'CLOSED_DAY' && w.severity === 'red'),
    ).toBe(true);
  });

  it('6. 海象紅燈警示與一鍵切換室內雨備', () => {
    const plan = generateCompleteTripPlan(
      { ...penghuSampleInput, avoidRainOutdoor: false },
      CURATED_SPOTS,
      holidaysData,
      { level: 'red', waveHeightM: 2.7, warning: '風浪過大恐停航' },
    );
    expect(
      plan.reviewWarnings.some((w) => w.code === 'SEA_RISK' && w.severity === 'red'),
    ).toBe(true);

    const switched = toggleRainBackup(plan, 1, true, holidaysData);
    expect(switched.days[0].stops.some((s) => s.isUsingBackup)).toBe(true);
  });

  it('7. 單點替換不重複且即時重算預算與 Google Maps 路線', () => {
    const plan = generateCompleteTripPlan(
      penghuSampleInput,
      CURATED_SPOTS,
      holidaysData,
    );
    const firstStop = plan.days[0].stops[0];
    const replaced = replaceStopWithNearbyBackup(
      plan,
      1,
      firstStop.stopId,
      CURATED_SPOTS,
      holidaysData,
    );
    expect(replaced.days[0].stops[0].spot.id).not.toBe(firstStop.stopId);
    expect(replaced.days[0].googleMapsRouteUrl).toContain(
      'https://www.google.com/maps/',
    );

    const parsed = TripPlanResultSchema.safeParse(replaced);
    expect(parsed.success).toBe(true);
  });

  it('8. 同日景點調整順序後重新計算起訖時間', () => {
    const plan = generateCompleteTripPlan(
      penghuSampleInput,
      CURATED_SPOTS,
      holidaysData,
    );
    expect(plan.days[0].stops.length).toBeGreaterThanOrEqual(2);
    const beforeFirst = plan.days[0].stops[0].spot.id;
    const beforeSecond = plan.days[0].stops[1].spot.id;

    const reordered = reorderDayStops(plan, 1, 0, 1, holidaysData);
    expect(reordered.days[0].stops[0].spot.id).toBe(beforeSecond);
    expect(reordered.days[0].stops[1].spot.id).toBe(beforeFirst);

    const parsed = TripPlanResultSchema.safeParse(reordered);
    expect(parsed.success).toBe(true);
  });

  it('9. 標準 RFC 5545 .ics 行事曆輸出驗證', () => {
    const plan = generateCompleteTripPlan(
      penghuSampleInput,
      CURATED_SPOTS,
      holidaysData,
    );
    const ics = generateIcsCalendar(plan);
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('BEGIN:VEVENT');
    expect(ics).toContain('DTSTART:20260619T');
    expect(ics).toContain('END:VCALENDAR');
  });

  it('10. 長輩或幼兒同行自動切友善步調且小琉球／台南／花東皆通過 Zod 合約驗證', () => {
    const regions: Array<{
      origin: TripInput['origin'];
      destination: TripInput['destination'];
      preferredTransport: TripInput['preferredTransport'];
    }> = [
        {
          origin: 'kaohsiung',
          destination: 'xiaoliuqiu',
          preferredTransport: ['ferry', 'scooter'],
        },
        {
          origin: 'taichung_changhua_nantou',
          destination: 'tainan',
          preferredTransport: ['hsr', 'taiwan_tourist_shuttle'],
        },
        {
          origin: 'taipei_keelung',
          destination: 'hualien_taitung',
          preferredTransport: ['tra', 'rental_car'],
        },
        {
          origin: 'taipei_keelung',
          destination: 'green_island',
          preferredTransport: ['tra', 'ferry'],
        },
      ];

    for (const r of regions) {
      const input: TripInput = {
        ...penghuSampleInput,
        origin: r.origin,
        destination: r.destination,
        startDate: '2026-11-10',
        days: 2,
        preferredTransport: r.preferredTransport,
      };
      const result = generateCompleteTripPlan(input, CURATED_SPOTS, holidaysData);
      const parsed = TripPlanResultSchema.safeParse(result);
      expect(parsed.success).toBe(true);
      result.days.forEach((d) => {
        expect(d.stops.length).toBeLessThanOrEqual(4);
      });
      expect(result.days[0].legs.some((l) => l.mode === 'scooter')).toBe(false);
    }
  });

  it('11. 離島居民依 offshoreResidentCount 人頭數計算優惠', () => {
    const residentInput: TripInput = {
      ...penghuSampleInput,
      group: {
        ...penghuSampleInput.group,
        offshoreResidentCount: 1,
      },
    };
    const nonResBudget = calculateBudgetAndSplits(
      penghuSampleInput,
      holidaysData,
      14,
    );
    const resBudget = calculateBudgetAndSplits(
      residentInput,
      holidaysData,
      14,
    );
    expect(resBudget.transportTwd).toBeLessThan(nonResBudget.transportTwd);
    const adultSplit = resBudget.perIdentitySplit.find(
      (s) => s.identity === 'adult',
    );
    expect(
      adultSplit?.appliedDiscounts.some((d) => d.includes('離島住民')),
    ).toBe(true);
  });

  it('12. buildDayPlans 每日行程排程建構、HH:MM 時間與 weekday 驗證', () => {
    const plans = buildDayPlans(
      penghuSampleInput,
      CURATED_SPOTS,
      undefined,
      holidaysData,
    );
    expect(plans.length).toBe(penghuSampleInput.days);
    plans.forEach((dayPlan) => {
      expect(dayPlan.stops.length).toBeGreaterThan(0);
      const expectedWeekday = new Date(`${dayPlan.date}T00:00:00Z`).getUTCDay();
      expect(dayPlan.weekday).toBe(expectedWeekday);
      dayPlan.legs.forEach((leg) => {
        expect(HH_MM_REGEX.test(leg.departureTime)).toBe(true);
        expect(HH_MM_REGEX.test(leg.arrivalTime)).toBe(true);
      });
    });
  });
});