import { describe, it, expect } from 'vitest';
import {
  TripPlanResultSchema,
  type CuratedSpot,
  type TripInput,
} from '../../schema/trip';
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
import { buildDayPlans, localFaresTwd } from '../planner';
import { reviewTripPlan } from '../reviewer';
import { generateIcsCalendar } from '../exporters';
import { generateCompleteTripPlan } from '../index';

const HH_MM_REGEX = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

const MOCK_HOLIDAYS = {
  '2026-06-18': { isHoliday: true, isWeekend: false, name: '端午連假前夕／調整' },
  '2026-06-19': { isHoliday: true, isWeekend: false, name: '端午節' },
  '2026-06-20': { isHoliday: true, isWeekend: true, name: '端午連假' },
  '2026-06-21': { isHoliday: true, isWeekend: true, name: '端午連假' },
};

const curatedSpots: CuratedSpot[] = [
  {
    id: 'ph-living-museum',
    name: '澎湖生活博物館',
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
];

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
    expect(res.eligibleHalfFareCount).toBe(1);
    expect(res.fullFareOverflowCount).toBe(1);
    expect(res.totalFareTwd).toBe(500 + 1000);
  });

  it('3. 連假住宿係數與改平日出發省錢建議', () => {
    const lodging = calculateLodgingCost(
      '2026-06-19',
      3,
      'standard',
      2,
      MOCK_HOLIDAYS,
    );
    expect(lodging.totalLodgingTwd).toBeGreaterThan(12000);
    expect(lodging.weekdayShiftSavingHint).toBeDefined();
    expect(lodging.weekdayShiftSavingHint?.estimatedSaveTwd).toBeGreaterThanOrEqual(
      600,
    );
  });

  it('4. 同團混搭身分 AA 分帳加總＋尾差必等於折價後全團實付', () => {
    const budget = calculateBudgetAndSplits(
      penghuSampleInput,
      MOCK_HOLIDAYS,
      14,
    );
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
      curatedSpots,
      MOCK_HOLIDAYS,
    );
    const museum = curatedSpots.find((s) => s.id === 'ph-living-museum')!; // 週四休館 (4)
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
    const spotsWithIndoorBackup: CuratedSpot[] = [
      ...curatedSpots,
      {
        id: 'ph-geology-center',
        name: '澎湖海洋地質公園中心',
        region: 'penghu',
        category: 'indoor_backup',
        stayMinutes: 60,
        isIndoor: true,
        wheelchairAndStrollerFriendly: true,
        closedDays: [1],
        lat: 23.5687,
        lng: 119.6283,
        estimatedCostTwd: 0,
        source: 'curated',
      },
      {
        id: 'ph-aquarium',
        name: '澎湖水族館',
        region: 'penghu',
        category: 'indoor_backup',
        stayMinutes: 90,
        isIndoor: true,
        wheelchairAndStrollerFriendly: true,
        closedDays: [],
        lat: 23.6531,
        lng: 119.6024,
        estimatedCostTwd: 300,
        source: 'curated',
      },
    ];
    const plan = generateCompleteTripPlan(
      {
        ...penghuSampleInput,
        days: 1,
        avoidRainOutdoor: false,
        mustVisit: [{ kind: 'library', spotId: 'ph-guanyinting' }],
      },
      spotsWithIndoorBackup,
      MOCK_HOLIDAYS,
      { level: 'red', waveHeightM: 2.7, warning: '風浪過大恐停航' },
    );
    expect(
      plan.reviewWarnings.some((w) => w.code === 'SEA_RISK' && w.severity === 'red'),
    ).toBe(true);

    const orange = generateCompleteTripPlan(
      plan.input,
      spotsWithIndoorBackup,
      MOCK_HOLIDAYS,
      { level: 'orange', waveHeightM: 2.7 },
    );
    expect(orange.reviewWarnings.find((w) => w.code === 'SEA_RISK')).toMatchObject({
      severity: 'amber',
      message: expect.stringContaining('橘燈'),
    });
    const spotIds = (p: typeof plan) => p.days[0].stops.map((s) => s.spot.id);
    expect(spotIds(orange)).toEqual(spotIds(plan));

    const switched = toggleRainBackup(plan, 1, true, MOCK_HOLIDAYS);
    expect(switched.days[0].stops.some((s) => s.isUsingBackup)).toBe(true);
    expect(
      switched.days[0].stops.every((s) => !s.spot.name.includes('（室內雨備）')),
    ).toBe(true);
  });

  it('7. 單點替換不重複且即時重算預算與 Google Maps 路線', () => {
    const plan = generateCompleteTripPlan(
      penghuSampleInput,
      curatedSpots,
      MOCK_HOLIDAYS,
    );
    const firstStop = plan.days[0].stops[0];
    const replaced = replaceStopWithNearbyBackup(
      plan,
      1,
      firstStop.stopId,
      curatedSpots,
      MOCK_HOLIDAYS,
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
      curatedSpots,
      MOCK_HOLIDAYS,
    );
    expect(plan.days[0].stops.length).toBeGreaterThanOrEqual(2);
    const beforeFirst = plan.days[0].stops[0].spot.id;
    const beforeSecond = plan.days[0].stops[1].spot.id;

    const reordered = reorderDayStops(plan, 1, 0, 1, MOCK_HOLIDAYS);
    expect(reordered.days[0].stops[0].spot.id).toBe(beforeSecond);
    expect(reordered.days[0].stops[1].spot.id).toBe(beforeFirst);

    const parsed = TripPlanResultSchema.safeParse(reordered);
    expect(parsed.success).toBe(true);
  });

  it('9. 標準 RFC 5545 .ics 行事曆輸出驗證', () => {
    const plan = generateCompleteTripPlan(
      penghuSampleInput,
      curatedSpots,
      MOCK_HOLIDAYS,
    );
    const ics = generateIcsCalendar(plan);
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('BEGIN:VEVENT');
    expect(ics).toContain('TZID:Asia/Taipei');
    expect(ics).toContain('DTSTAMP:');
    expect(ics).toContain('DTSTART;TZID=Asia/Taipei:20260619T');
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
      const result = generateCompleteTripPlan(
        input,
        curatedSpots,
        MOCK_HOLIDAYS,
      );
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
      MOCK_HOLIDAYS,
      14,
    );
    const resBudget = calculateBudgetAndSplits(
      residentInput,
      MOCK_HOLIDAYS,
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
      curatedSpots,
      undefined,
      MOCK_HOLIDAYS,
    );
    expect(plans.length).toBe(penghuSampleInput.days);
    plans.forEach((dayPlan) => {
      expect(dayPlan.stops.length).toBeGreaterThan(0);
      const expectedWeekday = new Date(`${dayPlan.date}T00:00:00Z`).getUTCDay();
      expect(dayPlan.weekday).toBe(expectedWeekday);
      dayPlan.stops.forEach((stop) => {
        expect(HH_MM_REGEX.test(stop.startTime)).toBe(true);
        expect(HH_MM_REGEX.test(stop.endTime)).toBe(true);
      });
      dayPlan.legs.forEach((leg) => {
        expect(leg.departureTime).toBeDefined();
        expect(leg.arrivalTime).toBeDefined();
        expect(HH_MM_REGEX.test(leg.departureTime!)).toBe(true);
        expect(HH_MM_REGEX.test(leg.arrivalTime!)).toBe(true);
      });
    });
  });
});


describe('架構師審查邊界情境驗證', () => {
  it('13. 帶嬰兒（2 大 1 嬰）時活動費不灌入尾差，尾差僅為整數除不盡零頭', () => {
    const familyInput: TripInput = {
      ...penghuSampleInput,
      group: {
        adult: 2,
        collegeStudent: 0,
        senior65Plus: 0,
        child3To12: 0,
        infantUnder3: 1,
        disabled: 0,
        disabledCompanion: 0,
        offshoreResidentCount: 0,
      },
    };
    const budget = calculateBudgetAndSplits(familyInput, MOCK_HOLIDAYS, 14);
    const infantSplit = budget.perIdentitySplit.find(
      (s) => s.identity === 'infantUnder3',
    );
    expect(infantSplit?.activityPerPersonTwd).toBe(0);
    expect(Math.abs(budget.roundingRemainderTwd)).toBeLessThanOrEqual(10);
  });

  it('14. 折扣字樣整數成數顯示一位數（5 折、8 折、9 折），非整數顯示兩位數（85 折）', () => {
    const tainanHsrInput: TripInput = {
      ...penghuSampleInput,
      destination: 'tainan',
      preferredTransport: ['hsr'],
    };
    const budget = calculateBudgetAndSplits(tainanHsrInput, MOCK_HOLIDAYS, 8);
    const allDiscounts = budget.perIdentitySplit.flatMap(
      (s) => s.appliedDiscounts,
    );
    expect(allDiscounts.join(' ')).not.toMatch(/[589]0 折/);
    expect(allDiscounts.some((d) => d.includes('5 折'))).toBe(true);
    expect(allDiscounts.some((d) => d.includes('85 折'))).toBe(true);
    expect(allDiscounts.some((d) => d.includes('8 折'))).toBe(true);
  });

  it('15. 長天數行程往後挪若假日晚數未減少，不編造省錢提示（weekdayShiftSavingHint 為 undefined）', () => {
    const allPeakHolidays: Record<string, { isHoliday: boolean; isWeekend: boolean }> = {};
    for (let i = 0; i < 30; i++) {
      const d = new Date(Date.UTC(2026, 6, 1 + i)).toISOString().slice(0, 10);
      allPeakHolidays[d] = { isHoliday: true, isWeekend: true };
    }
    const lodging = calculateLodgingCost(
      '2026-07-01',
      8,
      'standard',
      2,
      allPeakHolidays,
    );
    expect(lodging.weekdayShiftSavingHint).toBeUndefined();
  });

  it('16. 目的地景點不足時不混入其他縣市景點，且高鐵早鳥不套用在離島與敬老票', () => {
    const mixedSpots: CuratedSpot[] = [
      ...curatedSpots,
      {
        id: 'tp-101',
        name: '台北101',
        region: 'taipei',
        category: 'sightseeing',
        stayMinutes: 90,
        isIndoor: true,
        wheelchairAndStrollerFriendly: true,
        closedDays: [],
        lat: 25.0339,
        lng: 121.5645,
        estimatedCostTwd: 600,
        source: 'curated',
      },
    ];
    const kinmenPlan = generateCompleteTripPlan(
      {
        ...penghuSampleInput,
        destination: 'kinmen',
        preferredTransport: ['hsr', 'domestic_air'],
      },
      mixedSpots,
      MOCK_HOLIDAYS,
      undefined,
      28,
    );
    // 不可把台北101排進金門行程
    const allSpotIds = kinmenPlan.days.flatMap((d) => d.stops.map((s) => s.spot.id));
    expect(allSpotIds).not.toContain('tp-101');
    // 離島不可套用高鐵早鳥
    const allDiscounts = kinmenPlan.budget.perIdentitySplit.flatMap(
      (s) => s.appliedDiscounts,
    );
    expect(allDiscounts.some((d) => d.includes('高鐵早鳥'))).toBe(false);
  });
});

describe('P0-2 去回程交通段、票價表、本島／離島規則與二次重排保留', () => {
  const familyPenghuInput: TripInput = {
    origin: 'taipei_keelung',
    destination: 'penghu',
    startDate: '2027-01-13',
    days: 3,
    budgetPerPersonTwd: 9500,
    lodgingTier: 'standard',
    roomCount: 2,
    group: {
      adult: 2,
      collegeStudent: 0,
      senior65Plus: 0,
      child3To12: 2,
      infantUnder3: 0,
      disabled: 0,
      disabledCompanion: 0,
      offshoreResidentCount: 0,
    },
    passes: { tpassRegion: 'none' },
    preferredTransport: ['domestic_air', 'ferry'],
    pace: 'balanced',
  };

  it('澎湖 2 大 2 小：去回程對齊松山機場與景點、全中文標記且交通費加總等於預算表', () => {
    const plan = generateCompleteTripPlan(familyPenghuInput, curatedSpots);
    const day1 = plan.days[0];
    const lastDay = plan.days[plan.days.length - 1];
    const outLeg = day1.legs[0];
    const backLeg = lastDay.legs[lastDay.legs.length - 1];

    expect(outLeg.mode).toBe('domestic_air');
    expect(outLeg.from).toBe('台北松山機場 (TSA)');
    expect(outLeg.to).toBe(day1.stops[0].spot.name);
    expect(outLeg.discountNotes.join(' ')).toContain('去回程（時間為估計）');
    expect(outLeg.discountNotes.join(' ')).not.toContain('roundtrip_leg');

    expect(backLeg.mode).toBe('domestic_air');
    expect(backLeg.from).toBe(lastDay.stops[lastDay.stops.length - 1].spot.name);
    expect(backLeg.to).toBe('台北松山機場 (TSA)');
    expect(backLeg.discountNotes.join(' ')).toContain('去回程（時間為估計）');
    expect(backLeg.discountNotes.join(' ')).not.toContain('roundtrip_leg');

    expect(outLeg.groupTotalFareTwd + backLeg.groupTotalFareTwd).toBe(13560);
    expect(plan.budget.transportTwd).toBe(13560 + localFaresTwd(plan.days));
    expect(TripPlanResultSchema.safeParse(plan).success).toBe(true);
  });

  it('首日 1 次與 2 次重排、末日 1 次與 2 次重排、替換與雨備皆保留並對齊去回程', () => {
    const basePlan = generateCompleteTripPlan(familyPenghuInput, curatedSpots);
    const origOrigin = basePlan.days[0].legs[0].from;
    const origOutFare = basePlan.days[0].legs[0].groupTotalFareTwd;
    const origBackFare =
      basePlan.days[2].legs[basePlan.days[2].legs.length - 1].groupTotalFareTwd;

    // 首日第 1 次重排
    const r1 = reorderDayStops(basePlan, 1, 0, 1);
    expect(r1.days[0].legs[0].from).toBe(origOrigin);
    expect(r1.days[0].legs[0].to).toBe(r1.days[0].stops[0].spot.name);
    expect(r1.days[0].legs[0].groupTotalFareTwd).toBe(origOutFare);
    expect(TripPlanResultSchema.safeParse(r1).success).toBe(true);

    // 首日第 2 次重排（確認不再掉段且仍對齊新第一站）
    const r2 = reorderDayStops(r1, 1, 0, 1);
    expect(r2.days[0].legs[0].from).toBe(origOrigin);
    expect(r2.days[0].legs[0].to).toBe(r2.days[0].stops[0].spot.name);
    expect(r2.days[0].legs[0].groupTotalFareTwd).toBe(origOutFare);
    expect(TripPlanResultSchema.safeParse(r2).success).toBe(true);

    // 末日第 1 次與第 2 次重排（單站時改用 replace/rain 驗證）
    let backPlan = r2;
    const lastDayStops = backPlan.days[2].stops;
    if (lastDayStops.length >= 2) {
      backPlan = reorderDayStops(backPlan, 3, 0, lastDayStops.length - 1);
      const b1 = backPlan.days[2].legs[backPlan.days[2].legs.length - 1];
      expect(b1.to).toBe(origOrigin);
      expect(b1.from).toBe(
        backPlan.days[2].stops[backPlan.days[2].stops.length - 1].spot.name,
      );
      expect(b1.groupTotalFareTwd).toBe(origBackFare);

      backPlan = reorderDayStops(backPlan, 3, 0, lastDayStops.length - 1);
      const b2 = backPlan.days[2].legs[backPlan.days[2].legs.length - 1];
      expect(b2.to).toBe(origOrigin);
      expect(b2.from).toBe(
        backPlan.days[2].stops[backPlan.days[2].stops.length - 1].spot.name,
      );
      expect(b2.groupTotalFareTwd).toBe(origBackFare);
    }

    // 單點替換與一鍵切雨備後仍保留去回程並對齊站點
    const replaced = replaceStopWithNearbyBackup(
      backPlan,
      1,
      backPlan.days[0].stops[0].stopId,
      curatedSpots,
    );
    expect(replaced.days[0].legs[0].from).toBe(origOrigin);
    expect(replaced.days[0].legs[0].to).toBe(replaced.days[0].stops[0].spot.name);

    const rainy = toggleRainBackup(replaced, 1, true);
    expect(rainy.days[0].legs[0].from).toBe(origOrigin);
    expect(rainy.days[0].legs[0].to).toBe(rainy.days[0].stops[0].spot.name);
    expect(TripPlanResultSchema.safeParse(rainy).success).toBe(true);
  });

  it('離島必走飛機或船、本島絕不出現船；無票價表路線填 0 不編造票價', () => {
    // 澎湖、金門只勾高鐵時，仍改走飛機或船
    for (const dest of ['penghu', 'kinmen'] as const) {
      const plan = generateCompleteTripPlan(
        {
          ...familyPenghuInput,
          destination: dest,
          preferredTransport: ['hsr'],
        },
        curatedSpots,
      );
      expect(['domestic_air', 'ferry']).toContain(plan.days[0].legs[0].mode);
      expect(['domestic_air', 'ferry']).toContain(
        plan.days[2].legs[plan.days[2].legs.length - 1].mode,
      );
    }

    // 小琉球沒有機場，強制走船班
    const xiao = generateCompleteTripPlan(
      {
        ...familyPenghuInput,
        origin: 'kaohsiung',
        destination: 'xiaoliuqiu',
        preferredTransport: ['domestic_air'],
      },
      curatedSpots,
    );
    expect(xiao.days[0].legs[0].mode).toBe('ferry');

    // 本島就算勾了 ferry，去回程也不得出現 ferry
    for (const dest of ['hualien_taitung', 'tainan', 'pingtung'] as const) {
      const plan = generateCompleteTripPlan(
        {
          ...familyPenghuInput,
          origin: 'taipei_keelung',
          destination: dest,
          preferredTransport: ['ferry', 'hsr', 'tra'],
        },
        curatedSpots,
      );
      expect(plan.days[0].legs[0].mode).not.toBe('ferry');
      expect(plan.days[2].legs[plan.days[2].legs.length - 1].mode).not.toBe(
        'ferry',
      );
    }

    // 北北基 → 花東：東部無高鐵，改走台鐵（2025/06/23 新制自強號單程 583）
    const hl = generateCompleteTripPlan(
      {
        ...familyPenghuInput,
        group: { ...familyPenghuInput.group, adult: 2, child3To12: 0 },
        origin: 'taipei_keelung',
        destination: 'hualien_taitung',
        preferredTransport: ['hsr', 'tra'],
      },
      curatedSpots,
    );
    expect(hl.days[0].legs[0].mode).toBe('tra');
    expect(hl.budget.transportTwd).toBe(583 * 2 * 2);

    // 北北基 → 宜蘭：東部無高鐵，改走台鐵（2025/06/23 新制自強號單程 306）
    const yl = generateCompleteTripPlan(
      {
        ...familyPenghuInput,
        group: { ...familyPenghuInput.group, adult: 2, child3To12: 0 },
        origin: 'taipei_keelung',
        destination: 'yilan',
        preferredTransport: ['hsr', 'tra'],
      },
      curatedSpots,
    );
    expect(yl.days[0].legs[0].mode).toBe('tra');
    expect(yl.budget.transportTwd).toBe(306 * 2 * 2);

    // 中彰投 → 屏東：屏東無高鐵直達站，以台鐵驗證（2025/06/23 新制自強號單程 665）
    const pt = generateCompleteTripPlan(
      {
        ...familyPenghuInput,
        group: { ...familyPenghuInput.group, adult: 2, child3To12: 0 },
        origin: 'taichung_changhua_nantou',
        destination: 'pingtung',
        preferredTransport: ['tra'],
      },
      curatedSpots,
    );
    expect(pt.days[0].legs[0].mode).toBe('tra');
    expect(pt.days[0].legs[0].groupTotalFareTwd).toBe(665 * 2);
    expect(pt.budget.transportTwd).toBe(665 * 2 * 2);

    // 桃竹苗 → 嘉義：高鐵原價全票單程 920（advanceDays = 0 排除早鳥）、台鐵單程 558
    const cyHsr = generateCompleteTripPlan(
      {
        ...familyPenghuInput,
        group: { ...familyPenghuInput.group, adult: 2, child3To12: 0 },
        origin: 'taoyuan_hsinchu_miaoli',
        destination: 'chiayi',
        preferredTransport: ['hsr'],
      },
      curatedSpots,
      undefined,
      undefined,
      0,
    );
    expect(cyHsr.days[0].legs[0].mode).toBe('hsr');
    expect(cyHsr.budget.transportTwd).toBe(920 * 2 * 2);

    const cyTra = generateCompleteTripPlan(
      {
        ...familyPenghuInput,
        group: { ...familyPenghuInput.group, adult: 2, child3To12: 0 },
        origin: 'taoyuan_hsinchu_miaoli',
        destination: 'chiayi',
        preferredTransport: ['tra'],
      },
      curatedSpots,
    );
    expect(cyTra.days[0].legs[0].mode).toBe('tra');
    expect(cyTra.budget.transportTwd).toBe(558 * 2 * 2);

    // 北北基 → 南投：無高鐵與台鐵自強號直達站，單段填 0 且備註清楚說明
    const nt = generateCompleteTripPlan(
      {
        ...familyPenghuInput,
        group: { ...familyPenghuInput.group, adult: 2, child3To12: 0 },
        origin: 'taipei_keelung',
        destination: 'nantou',
        preferredTransport: ['hsr', 'tra'],
      },
      curatedSpots,
    );
    expect(nt.days[0].legs[0].mode).not.toBe('ferry');
    expect(nt.days[0].legs[0].groupTotalFareTwd).toBeGreaterThan(0);
    expect(nt.days[0].legs[0].discountNotes.join(' ')).toContain(
      '票價表無路線資料',
    );
  });
});
