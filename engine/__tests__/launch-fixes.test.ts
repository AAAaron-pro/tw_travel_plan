import { describe, expect, it } from 'vitest';
import { CURATED_SPOTS } from '../../data/curated';
import {
  BudgetTradeoffProposalSchema,
  TripPlanResultSchema,
  type CuratedSpot,
  type TripInput,
} from '../../schema/trip';
import { proposeBudgetTradeoffs } from '../budgetBalancer';
import { generateCompleteTripPlan } from '../index';
import * as mutations from '../mutations';
import { toggleRainBackup } from '../mutations';

function makeNantouSpots(): CuratedSpot[] {
  return [
    {
      id: 'nt-sun-moon-lake',
      region: 'nantou',
      name: '日月潭風景區',
      category: 'sightseeing',
      lat: 23.8588,
      lng: 120.9163,
      stayMinutes: 90,
      closedDays: [],
      isIndoor: false,
      wheelchairAndStrollerFriendly: true,
      estimatedCostTwd: 0,
      source: 'curated',
    },
    {
      id: 'nt-puli-brewery',
      region: 'nantou',
      name: '埔里酒廠',
      category: 'indoor_backup',
      lat: 23.9675,
      lng: 120.9628,
      stayMinutes: 60,
      closedDays: [],
      isIndoor: true,
      wheelchairAndStrollerFriendly: true,
      estimatedCostTwd: 0,
      source: 'curated',
    },
    {
      id: 'nt-qingjing',
      region: 'nantou',
      name: '清境農場青青草原',
      category: 'sightseeing',
      lat: 24.058,
      lng: 121.162,
      stayMinutes: 120,
      closedDays: [],
      isIndoor: false,
      wheelchairAndStrollerFriendly: false,
      estimatedCostTwd: 200,
      source: 'curated',
    },
    {
      id: 'nt-xitou',
      region: 'nantou',
      name: '溪頭自然教育園區',
      category: 'sightseeing',
      lat: 23.6736,
      lng: 120.798,
      stayMinutes: 120,
      closedDays: [],
      isIndoor: false,
      wheelchairAndStrollerFriendly: false,
      estimatedCostTwd: 220,
      source: 'curated',
    },
  ];
}

const penghu3DayInput: TripInput = {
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

describe('feat/fare-engine-launch-fixes 回歸測試', () => {
  it('#37 2A+0C+1I 搭配必去點時，各方案分帳加總精準等於 projectedTotalTwd 且單人明細一致', () => {
    const input: TripInput = {
      origin: 'taipei_keelung',
      destination: 'penghu',
      startDate: '2026-12-26',
      days: 3,
      budgetPerPersonTwd: 6000,
      lodgingTier: 'standard',
      preferredTransport: ['hsr', 'domestic_air'],
      pace: 'balanced',
      passes: { tpassRegion: 'none' },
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
    const mustVisitSpot: CuratedSpot = {
      id: 'ph-must-350',
      region: 'penghu',
      name: '必去出海體驗',
      category: 'sightseeing',
      lat: 23.57,
      lng: 119.57,
      stayMinutes: 90,
      closedDays: [],
      isIndoor: false,
      wheelchairAndStrollerFriendly: false,
      estimatedCostTwd: 350,
      source: 'curated',
    };

    const proposal = proposeBudgetTradeoffs(input, [mustVisitSpot]);
    expect(() => BudgetTradeoffProposalSchema.parse(proposal)).not.toThrow();
    expect(proposal.options.length).toBeGreaterThan(0);

    for (const opt of proposal.options) {
      const totalPeople = opt.projectedPerIdentity.reduce((s, i) => s + i.count, 0);
      const splitSum = opt.projectedPerIdentity.reduce(
        (s, i) => s + i.count * i.totalPerPersonTwd,
        0,
      );
      expect(totalPeople).toBe(3);
      expect(splitSum).toBe(opt.projectedTotalTwd);
      for (const item of opt.projectedPerIdentity) {
        expect(
          item.transportPerPersonTwd +
            item.lodgingPerPersonTwd +
            item.activityPerPersonTwd,
        ).toBe(item.totalPerPersonTwd);
      }
    }
  });

  it('#23 雨備切換開啟後可還原原景點，且重複開啟不會覆蓋原始戶外景點', () => {
    const plan = generateCompleteTripPlan(penghu3DayInput, CURATED_SPOTS);
    const outdoorIdx = plan.days[0].stops.findIndex((s) => !s.spot.isIndoor);
    expect(outdoorIdx).toBeGreaterThanOrEqual(0);
    const origSpot = plan.days[0].stops[outdoorIdx].spot;

    const rainy = toggleRainBackup(plan, 1, true);
    const rainyStop = rainy.days[0].stops[outdoorIdx];
    expect(rainyStop.isUsingBackup).toBe(true);
    expect(rainyStop.spot.isIndoor).toBe(true);
    expect(rainyStop.backupSpot?.id).toBe(origSpot.id);

    // 重複開啟不應覆蓋原本保存的戶外景點
    const rainyTwice = toggleRainBackup(rainy, 1, true);
    expect(rainyTwice.days[0].stops[outdoorIdx].backupSpot?.id).toBe(origSpot.id);

    // 關閉雨備後應還原回原始戶外景點
    const restored = toggleRainBackup(rainyTwice, 1, false);
    const restoredStop = restored.days[0].stops[outdoorIdx];
    expect(restoredStop.isUsingBackup).toBe(false);
    expect(restoredStop.spot.id).toBe(origSpot.id);
    expect(restoredStop.spot.name).toBe(origSpot.name);
    expect(TripPlanResultSchema.safeParse(restored).success).toBe(true);
  });

  it('#21 removeDayStop 可刪除單一景點、重算當天時間並保留去回程段對齊', () => {
    const removeDayStop = (mutations as Record<string, unknown>).removeDayStop as
      | ((
          plan: ReturnType<typeof generateCompleteTripPlan>,
          dayNumber: number,
          targetStopId: string,
        ) => ReturnType<typeof generateCompleteTripPlan>)
      | undefined;
    expect(typeof removeDayStop).toBe('function');

    const basePlan = generateCompleteTripPlan(penghu3DayInput, CURATED_SPOTS);
    const day1OrigStart = basePlan.days[0].stops[0].startTime;
    const day1OrigOrigin = basePlan.days[0].legs[0].from;
    const day1OrigOutFare = basePlan.days[0].legs[0].groupTotalFareTwd;
    const day1OrigCount = basePlan.days[0].stops.length;
    const removedFirst = basePlan.days[0].stops[0].stopId;

    const afterDay1 = removeDayStop!(basePlan, 1, removedFirst);
    expect(afterDay1.days[0].stops.length).toBe(day1OrigCount - 1);
    expect(afterDay1.days[0].stops[0].startTime).toBe(day1OrigStart);
    expect(afterDay1.days[0].legs[0].from).toBe(day1OrigOrigin);
    expect(afterDay1.days[0].legs[0].to).toBe(afterDay1.days[0].stops[0].spot.name);
    expect(afterDay1.days[0].legs[0].groupTotalFareTwd).toBe(day1OrigOutFare);
    expect(TripPlanResultSchema.safeParse(afterDay1).success).toBe(true);

    const lastDayIdx = afterDay1.days.length - 1;
    const day3OrigCount = afterDay1.days[lastDayIdx].stops.length;
    const day3OrigBackDest =
      afterDay1.days[lastDayIdx].legs[afterDay1.days[lastDayIdx].legs.length - 1].to;
    const day3OrigBackFare =
      afterDay1.days[lastDayIdx].legs[afterDay1.days[lastDayIdx].legs.length - 1]
        .groupTotalFareTwd;
    const removedLast = afterDay1.days[lastDayIdx].stops[day3OrigCount - 1].stopId;

    const afterDay3 = removeDayStop!(afterDay1, lastDayIdx + 1, removedLast);
    expect(afterDay3.days[lastDayIdx].stops.length).toBe(day3OrigCount - 1);
    const backLeg =
      afterDay3.days[lastDayIdx].legs[afterDay3.days[lastDayIdx].legs.length - 1];
    expect(backLeg.to).toBe(day3OrigBackDest);
    expect(backLeg.from).toBe(
      afterDay3.days[lastDayIdx].stops[afterDay3.days[lastDayIdx].stops.length - 1]
        .spot.name,
    );
    expect(backLeg.groupTotalFareTwd).toBe(day3OrigBackFare);
    expect(TripPlanResultSchema.safeParse(afterDay3).success).toBe(true);
  });

  it('南投只勾高鐵＋台灣好行時，去回程改為高鐵轉乘台灣好行／公車且不編票價', () => {
    const nantouInput: TripInput = {
      origin: 'taoyuan_hsinchu_miaoli',
      destination: 'nantou',
      startDate: '2027-01-13',
      days: 2,
      budgetPerPersonTwd: 6000,
      lodgingTier: 'standard',
      roomCount: 1,
      group: {
        adult: 2,
        collegeStudent: 0,
        senior65Plus: 0,
        child3To12: 0,
        infantUnder3: 0,
        disabled: 0,
        disabledCompanion: 0,
        offshoreResidentCount: 0,
      },
      passes: { tpassRegion: 'none' },
      preferredTransport: ['hsr', 'taiwan_tourist_shuttle'],
      pace: 'balanced',
    };

    const plan = generateCompleteTripPlan(nantouInput, makeNantouSpots());
    const outLeg = plan.days[0].legs[0];
    const backLeg = plan.days[1].legs[plan.days[1].legs.length - 1];

    expect(outLeg.mode).toBe('hsr');
    expect(outLeg.mode).not.toBe('taiwan_tourist_shuttle');
    expect(outLeg.from).toBe('高鐵桃園／新竹站');
    expect(outLeg.groupTotalFareTwd).toBeGreaterThan(0);
    expect(outLeg.discountNotes.join(' ')).toMatch(/高鐵.*台中.*轉乘.*(?:台灣好行|公車).*南投/);
    expect(outLeg.discountNotes.join(' ')).toContain('票價表無路線資料');

    expect(backLeg.mode).toBe('hsr');
    expect(backLeg.to).toBe('高鐵桃園／新竹站');
    expect(backLeg.groupTotalFareTwd).toBeGreaterThan(0);
    expect(backLeg.discountNotes.join(' ')).toMatch(/高鐵.*台中.*轉乘.*(?:台灣好行|公車).*南投/);
  });
});
