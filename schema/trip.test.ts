import { describe, expect, it } from 'vitest';
import {
  BudgetBreakdownSchema,
  BudgetTradeoffProposalSchema,
  ClarificationOptionSchema,
  ClarificationQuestionSchema,
  countTravelers,
  CuratedSpotSchema,
  DayPlanSchema,
  DayStopSchema,
  IdentityCountsSchema,
  IdentityCostShareSchema,
  LodgingTierSchema,
  OriginRegionSchema,
  RegionCodeSchema,
  ReviewWarningSchema,
  SeaRiskLevelSchema,
  SpotTagSchema,
  TransportLegSchema,
  TransportPreferenceSchema,
  TravelPassOwnedSchema,
  TripInputSchema,
  TripPlanResultSchema,
  WeekdayShiftSavingHintSchema,
} from './trip';
import {
  MOCK_TRIP_PLANS,
  mockPenghuTripPlan,
  mockTainanTripPlan,
} from './mockTripData';

const emptyGroup = {
  adult: 0,
  collegeStudent: 0,
  senior65Plus: 0,
  child3To12: 0,
  infantUnder3: 0,
  disabled: 0,
  disabledCompanion: 0,
  offshoreResidentCount: 0,
};

// TS types are z.infer of the schemas, so types and validation cannot drift apart
describe('schema/trip.ts contract & Zod validation', () => {
  it('validates all enum and atomic sub-schemas cleanly', () => {
    expect(OriginRegionSchema.safeParse('taipei_keelung').success).toBe(true);
    expect(RegionCodeSchema.safeParse('penghu').success).toBe(true);
    expect(LodgingTierSchema.safeParse('standard').success).toBe(true);
    expect(SeaRiskLevelSchema.safeParse('amber').success).toBe(true);
    expect(SeaRiskLevelSchema.safeParse('orange').success).toBe(true);
    expect(TransportPreferenceSchema.safeParse('taiwan_tourist_shuttle').success).toBe(true);
    expect(TravelPassOwnedSchema.safeParse({ tpassRegion: 'central' }).success).toBe(true);
  });

  it('accepts valid TripInput payloads', () => {
    const res = TripInputSchema.safeParse(mockPenghuTripPlan.input);
    expect(res.success).toBe(true);

    const tainanRes = TripInputSchema.safeParse(mockTainanTripPlan.input);
    expect(tainanRes.success).toBe(true);
  });

  it('rejects invalid TripInput payloads (missing fields, wrong types, zero travelers, bad date)', () => {
    const base = mockPenghuTripPlan.input;

    // Missing origin
    const { origin: _removed, ...missingOrigin } = base;
    expect(TripInputSchema.safeParse(missingOrigin).success).toBe(false);

    // Invalid destination literal
    expect(TripInputSchema.safeParse({ ...base, destination: 'tokyo' }).success).toBe(false);

    // Bad startDate format
    expect(TripInputSchema.safeParse({ ...base, startDate: '2026/12/11' }).success).toBe(false);

    // Non-positive or string days
    expect(TripInputSchema.safeParse({ ...base, days: 0 }).success).toBe(false);
    expect(TripInputSchema.safeParse({ ...base, days: '3' }).success).toBe(false);

    // Zero travelers in group
    expect(IdentityCountsSchema.safeParse({ ...emptyGroup }).success).toBe(false);

    // Missing identity key & wrong offshoreResidentCount type
    expect(
      IdentityCountsSchema.safeParse({
        adult: 2,
        offshoreResidentCount: 'no',
      }).success
    ).toBe(false);

    // Empty or unknown preferredTransport
    expect(TripInputSchema.safeParse({ ...base, preferredTransport: [] }).success).toBe(false);
    expect(
      TripInputSchema.safeParse({ ...base, preferredTransport: ['helicopter'] }).success
    ).toBe(false);
  });

  it('validates both mock datasets against TripPlanResultSchema', () => {
    expect(MOCK_TRIP_PLANS).toHaveLength(2);
    expect(TripPlanResultSchema.safeParse(mockPenghuTripPlan).success).toBe(true);
    expect(TripPlanResultSchema.safeParse(mockTainanTripPlan).success).toBe(true);
  });

  it('rejects malformed TripPlanResult payloads', () => {
    // Invalid SeaRiskLevel
    expect(SeaRiskLevelSchema.safeParse('purple').success).toBe(false);

    // closedDays outside 0..6
    const sampleSpot = mockPenghuTripPlan.days[0].stops[0].spot;
    expect(CuratedSpotSchema.safeParse({ ...sampleSpot, closedDays: [7] }).success).toBe(false);

    // Invalid HH:MM time in DayStop
    const sampleStop = mockPenghuTripPlan.days[0].stops[0];
    expect(DayStopSchema.safeParse({ ...sampleStop, startTime: '25:99' }).success).toBe(false);

    // Invalid ReviewWarning code
    expect(
      ReviewWarningSchema.safeParse({
        severity: 'amber',
        code: 'UNKNOWN_CODE',
        message: '警告',
      }).success
    ).toBe(false);

    // Invalid modeUsed
    expect(
      TripPlanResultSchema.safeParse({
        ...mockTainanTripPlan,
        modeUsed: 'magic_mode',
      }).success
    ).toBe(false);

    // Empty perIdentitySplit
    expect(
      BudgetBreakdownSchema.safeParse({
        ...mockTainanTripPlan.budget,
        perIdentitySplit: [],
      }).success
    ).toBe(false);

    // Sub-schema checks for leg, day, identity share
    expect(TransportLegSchema.safeParse(mockTainanTripPlan.days[0].legs[0]).success).toBe(true);
    expect(DayPlanSchema.safeParse(mockTainanTripPlan.days[0]).success).toBe(true);
    expect(
      IdentityCostShareSchema.safeParse(mockTainanTripPlan.budget.perIdentitySplit[0]).success
    ).toBe(true);
  });

  it('satisfies arithmetic reconciliation and scenario invariants for both mock datasets', () => {
    for (const plan of MOCK_TRIP_PLANS) {
      expect(plan.days).toHaveLength(plan.input.days);

      const { budget } = plan;
      expect(budget.originalTotalTwd - budget.discountedTotalTwd).toBe(budget.savedTotalTwd);
      expect(budget.transportTwd + budget.lodgingTwd + budget.activityAndFoodTwd).toBe(
        budget.discountedTotalTwd
      );

      const splitSum = budget.perIdentitySplit.reduce(
        (acc, item) => acc + item.count * item.totalPerPersonTwd,
        0
      );
      expect(splitSum + budget.roundingRemainderTwd).toBe(budget.discountedTotalTwd);

      // Ensure no spot is scheduled on its closedDays
      for (const day of plan.days) {
        for (const stop of day.stops) {
          expect(stop.spot.closedDays).not.toContain(day.weekday);
        }
      }
    }

    // Penghu-specific assertions: amber sea risk, indoor backup, mixed-identity discounts
    expect(mockPenghuTripPlan.reviewWarnings.some((w) => w.code === 'SEA_RISK' && w.severity === 'amber')).toBe(true);
    expect(
      mockPenghuTripPlan.days.some((d) =>
        d.stops.some((s) => s.backupSpot !== undefined && s.backupSpot.isIndoor)
      )
    ).toBe(true);
    expect(mockPenghuTripPlan.budget.perIdentitySplit.length).toBeGreaterThanOrEqual(4);
    expect(mockPenghuTripPlan.aiSummary?.length ?? 0).toBeLessThanOrEqual(150);

    // Tainan-specific assertions: HSR/TRA/Shuttle + weekdayShiftSavingHint
    const tainanModes = mockTainanTripPlan.days.flatMap((d) => d.legs.map((l) => l.mode));
    expect(tainanModes).toContain('hsr');
    expect(tainanModes).toContain('tra');
    expect(tainanModes).toContain('taiwan_tourist_shuttle');
    expect(mockTainanTripPlan.budget.weekdayShiftSavingHint).toBeDefined();
    expect(mockTainanTripPlan.budget.weekdayShiftSavingHint?.estimatedSaveTwd).toBeGreaterThan(0);
  });

  it('applies the same HH:MM rule to legs and checks weekday against date', () => {
    const leg = mockPenghuTripPlan.days[0].legs[0];
    expect(TransportLegSchema.safeParse({ ...leg, departureTime: '明天早上' }).success).toBe(false);
    expect(TransportLegSchema.safeParse({ ...leg, arrivalTime: '9:35' }).success).toBe(false);

    // 2026-12-11 is a Friday (5)
    const day = mockPenghuTripPlan.days[0];
    expect(day.weekday).toBe(5);
    expect(DayPlanSchema.safeParse({ ...day, weekday: 1 }).success).toBe(false);
  });

  it('counts disabled travelers, companions and offshore residents as head counts', () => {
    // 1 wheelchair user + 1 companion = 2 travelers; a Penghu resident hosting 3 Taipei friends
    const group = { ...emptyGroup, adult: 3, disabled: 1, disabledCompanion: 1, offshoreResidentCount: 1 };
    expect(IdentityCountsSchema.safeParse(group).success).toBe(true);
    expect(countTravelers(group)).toBe(5);

    // Companion without a disabled traveler, or 2 companions for 1 disabled traveler
    expect(IdentityCountsSchema.safeParse({ ...group, disabled: 0 }).success).toBe(false);
    expect(IdentityCountsSchema.safeParse({ ...group, disabledCompanion: 2 }).success).toBe(false);

    // More offshore residents than travelers
    expect(IdentityCountsSchema.safeParse({ ...group, offshoreResidentCount: 6 }).success).toBe(false);

    // Children or infants alone cannot travel
    expect(IdentityCountsSchema.safeParse({ ...emptyGroup, infantUnder3: 1 }).success).toBe(false);
    expect(IdentityCountsSchema.safeParse({ ...emptyGroup, child3To12: 2 }).success).toBe(false);
  });

  it('keeps money in whole TWD and reconciles uneven AA splits with roundingRemainderTwd', () => {
    // 3 adults sharing NT$ 1,000
    const evenSplit = {
      originalTotalTwd: 1000,
      discountedTotalTwd: 1000,
      savedTotalTwd: 0,
      transportTwd: 1000,
      lodgingTwd: 0,
      activityAndFoodTwd: 0,
      isOverBudget: false,
      perIdentitySplit: [
        {
          identity: 'adult',
          count: 3,
          transportPerPersonTwd: 333,
          lodgingPerPersonTwd: 0,
          activityPerPersonTwd: 0,
          totalPerPersonTwd: 333,
          appliedDiscounts: [],
        },
      ],
      roundingRemainderTwd: 1,
    };
    expect(BudgetBreakdownSchema.safeParse(evenSplit).success).toBe(true);
    expect(BudgetBreakdownSchema.safeParse({ ...evenSplit, roundingRemainderTwd: 0 }).success).toBe(
      false
    );

    const decimalShare = { ...evenSplit.perIdentitySplit[0], totalPerPersonTwd: 333.33 };
    expect(
      BudgetBreakdownSchema.safeParse({
        ...evenSplit,
        perIdentitySplit: [decimalShare],
        roundingRemainderTwd: 0.01,
      }).success
    ).toBe(false);
    expect(
      TripInputSchema.safeParse({ ...mockPenghuTripPlan.input, budgetPerPersonTwd: 5000.5 }).success
    ).toBe(false);
  });

  it('rejects impossible calendar dates, invalid ISO timestamps, and non-HTTP(S) URLs', () => {
    const baseInput = mockPenghuTripPlan.input;
    const baseDay = mockPenghuTripPlan.days[0];
    const baseStop = baseDay.stops[0];
    const baseLeg = mockPenghuTripPlan.days[1].legs[0];

    const impossibleDates = ['2026-02-30', '2025-02-29', '2026-04-31', '2026-13-01', '2026-00-10'];
    for (const badDate of impossibleDates) {
      expect(TripInputSchema.safeParse({ ...baseInput, startDate: badDate }).success).toBe(false);
      expect(DayPlanSchema.safeParse({ ...baseDay, date: badDate }).success).toBe(false);
      expect(
        WeekdayShiftSavingHintSchema.safeParse({
          suggestedStartDate: badDate,
          estimatedSaveTwd: 500,
          reason: '測試平日省錢提示',
        }).success
      ).toBe(false);
    }

    // Valid leap-year date passes
    expect(TripInputSchema.safeParse({ ...baseInput, startDate: '2024-02-29' }).success).toBe(true);

    // Invalid ISO-8601 timestamps are rejected; valid Z and offset timestamps pass
    expect(
      TripPlanResultSchema.safeParse({
        ...mockPenghuTripPlan,
        generatedAt: '2026-02-30T25:99:99Z',
      }).success
    ).toBe(false);
    expect(
      TripPlanResultSchema.safeParse({
        ...mockPenghuTripPlan,
        generatedAt: '2026-11-24T04:00:00+08:00',
      }).success
    ).toBe(true);
    expect(
      TripPlanResultSchema.safeParse({
        ...mockPenghuTripPlan,
        generatedAt: '2026-11-24T04:15:00Z',
      }).success
    ).toBe(true);

    // Dangerous / non-HTTP(S) URL schemes are rejected
    for (const badUrl of ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'ftp://example.com/a']) {
      expect(DayStopSchema.safeParse({ ...baseStop, googleMapsUrl: badUrl }).success).toBe(false);
      expect(DayPlanSchema.safeParse({ ...baseDay, googleMapsRouteUrl: badUrl }).success).toBe(false);
      expect(TransportLegSchema.safeParse({ ...baseLeg, sourceUrl: badUrl }).success).toBe(false);
    }
  });
});

describe('v4 漸進式反問合約', () => {
  const spot = mockPenghuTripPlan.days[0].stops[0].spot;
  const input = mockPenghuTripPlan.input;

  it('必去景點最多 3 個，外部景點要有完整欄位，偏好標籤不可為空', () => {
    const lib = { kind: 'library', spotId: 'ph-kuibishan' };
    const external = { kind: 'external', spot: { ...spot, id: 'user-1', source: 'user_input', priceSource: 'user_input' } };
    expect(TripInputSchema.safeParse({ ...input, mustVisit: [lib, lib, external], preferredTags: ['seafood'] }).success).toBe(true);
    expect(TripInputSchema.safeParse({ ...input, mustVisit: [lib, lib, lib, lib] }).success).toBe(false);
    expect(TripInputSchema.safeParse({ ...input, mustVisit: [{ kind: 'external', spot: {} }] }).success).toBe(false);
    expect(TripInputSchema.safeParse({ ...input, preferredTags: [] }).success).toBe(false);
  });

  it('價格來源是官網或網路搜尋時一定要附 http(s) 網址', () => {
    expect(CuratedSpotSchema.safeParse({ ...spot, priceSource: 'web_search' }).success).toBe(false);
    expect(CuratedSpotSchema.safeParse({ ...spot, priceSource: 'official' }).success).toBe(false);
    expect(
      CuratedSpotSchema.safeParse({ ...spot, priceSource: 'web_search', priceSourceUrl: 'javascript:alert(1)' }).success
    ).toBe(false);
    expect(
      CuratedSpotSchema.safeParse({ ...spot, priceSource: 'web_search', priceSourceUrl: 'https://example.com/price' }).success
    ).toBe(true);
    expect(
      CuratedSpotSchema.safeParse({
        ...spot,
        source: 'google_places',
        priceSource: 'estimated_by_category',
        tags: ['ocean_view'],
        hoursVerified: false,
        googlePlaceId: 'ChIJ-demo',
      }).success
    ).toBe(true);
  });

  it('反問選項的值型別要跟 fieldKey 對得上', () => {
    const base = { optionId: 'o1', label: '選項' };
    expect(ClarificationOptionSchema.safeParse({ ...base, fieldKey: 'days', value: '3' }).success).toBe(false);
    expect(ClarificationOptionSchema.safeParse({ ...base, fieldKey: 'days', value: 3 }).success).toBe(true);
    expect(
      ClarificationOptionSchema.safeParse({
        ...base,
        fieldKey: 'spotCost',
        value: { spotId: 'ph-kuibishan', estimatedCostTwd: 1500 },
      }).success
    ).toBe(true);
    expect(
      ClarificationOptionSchema.safeParse({ ...base, fieldKey: 'group', value: { ...emptyGroup, adult: 2 } }).success
    ).toBe(true);
    expect(ClarificationOptionSchema.safeParse({ ...base, fieldKey: 'group', value: emptyGroup }).success).toBe(false);
    expect(ClarificationOptionSchema.safeParse({ ...base, fieldKey: 'unknown', value: 1 }).success).toBe(false);
  });

  it('反問最多 3 輪、每題 2 到 5 個選項', () => {
    const opt = (d: number) => ({ optionId: `days-${d}`, label: `${d} 天`, fieldKey: 'days', value: d });
    const q = {
      questionId: 'q-days',
      round: 1,
      kind: 'missing_core',
      prompt: '這趟想玩幾天？',
      multiSelect: false,
      options: [opt(2), opt(3)],
    };
    expect(ClarificationQuestionSchema.safeParse(q).success).toBe(true);
    expect(ClarificationQuestionSchema.safeParse({ ...q, round: 4 }).success).toBe(false);
    expect(ClarificationQuestionSchema.safeParse({ ...q, options: [opt(2)] }).success).toBe(false);
    expect(ClarificationQuestionSchema.safeParse({ ...q, options: [1, 2, 3, 4, 5, 6].map(opt) }).success).toBe(false);
  });

  it('預算取捨方案用總額＋分身分拆帳，最多 3 個方案', () => {
    const option = {
      optionId: 'downgrade-lodging-free-spots',
      title: '改住平價民宿＋空檔配免費海灘老街',
      summary: '保住七美浮潛，住宿改平價並搭配免費海景與銅板小吃，兩人合計 13,500 元',
      projectedTotalTwd: 13500,
      savedTotalTwd: 4300,
      projectedPerIdentity: [
        {
          identity: 'adult',
          count: 2,
          transportPerPersonTwd: 3200,
          lodgingPerPersonTwd: 1800,
          activityPerPersonTwd: 1750,
          totalPerPersonTwd: 6750,
          appliedDiscounts: [],
        },
      ],
      fitsBudget: true,
      keptMustVisitIds: ['penghu-qimei-snorkel'],
      patch: { lodgingTier: 'budget', preferFreeSideSpots: true },
    };
    const proposal = {
      isOverBudget: true,
      currentProjectedTotalTwd: 17800,
      budgetTotalTwd: 14000,
      minimumFeasibleTotalTwd: 12400,
      belowPhysicalFloor: false,
      options: [option],
    };
    expect(BudgetTradeoffProposalSchema.parse(proposal).options[0].fitsBudget).toBe(true);
    expect(BudgetTradeoffProposalSchema.safeParse({ ...proposal, options: [option, option, option, option] }).success).toBe(false);
    expect(
      BudgetTradeoffProposalSchema.safeParse({ ...proposal, options: [{ ...option, patch: { startDate: '2026-02-30' } }] }).success
    ).toBe(false);
  });

  it('支援 23 個地區代碼、27 個分類標籤與選填 area／sourceUrl 欄位', () => {
    const newRegions = [
      'new_taipei',
      'keelung',
      'taoyuan',
      'hsinchu',
      'miaoli',
      'taichung',
      'changhua',
      'nantou',
      'yunlin',
      'chiayi',
      'kaohsiung',
      'pingtung',
      'yilan',
      'other_tw',
    ];
    expect(RegionCodeSchema.options).toHaveLength(23);
    for (const r of newRegions) {
      expect(RegionCodeSchema.safeParse(r).success).toBe(true);
    }

    const oldTags = [
      'seafood',
      'night_market',
      'ocean_view',
      'nature_walk',
      'culture_history',
      'paid_experience',
      'indoor_ac',
      'easy_walk',
      'free_spot',
    ];
    expect(SpotTagSchema.options).toHaveLength(27);
    for (const t of oldTags) {
      expect(SpotTagSchema.safeParse(t).success).toBe(true);
    }
    for (const t of ['meal', 'street_food', 'afternoon_tea', 'scenic', 'photo_spot', 'temple', 'hot_spring', 'diy_experience', 'water_sports', 'adventure', 'exhibition', 'souvenir', 'old_street', 'shopping', 'night_view', 'relax', 'beach', 'family']) {
      expect(SpotTagSchema.safeParse(t).success).toBe(true);
    }

    expect(
      CuratedSpotSchema.safeParse({
        ...spot,
        region: 'yilan',
        area: '礁溪鄉',
        tags: ['hot_spring', 'relax', 'family'],
        sourceUrl: 'https://data.gov.tw/dataset/7777',
      }).success
    ).toBe(true);

    expect(CuratedSpotSchema.safeParse({ ...spot, area: '' }).success).toBe(false);
    expect(CuratedSpotSchema.safeParse({ ...spot, sourceUrl: 'javascript:alert(1)' }).success).toBe(false);

    // popularity 須為 0–100 整數
    expect(CuratedSpotSchema.safeParse({ ...spot, popularity: 0 }).success).toBe(true);
    expect(CuratedSpotSchema.safeParse({ ...spot, popularity: 50 }).success).toBe(true);
    expect(CuratedSpotSchema.safeParse({ ...spot, popularity: 100 }).success).toBe(true);
    expect(CuratedSpotSchema.safeParse({ ...spot, popularity: -1 }).success).toBe(false);
    expect(CuratedSpotSchema.safeParse({ ...spot, popularity: 101 }).success).toBe(false);
    expect(CuratedSpotSchema.safeParse({ ...spot, popularity: 50.5 }).success).toBe(false);
  });
});
