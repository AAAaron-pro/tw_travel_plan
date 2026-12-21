import { describe, expect, it } from 'vitest';
import { TripPlanResultSchema, type CuratedSpot, type TripInput, type TripPlanResult } from '../../schema/trip';
import { engineMutations, getDefaultFutureStartDate } from '../../src/lib/engineAdapter';
import {
  removeDayStop,
  reorderDayStops,
  replaceStopWithNearbyBackup,
  toggleRainBackup,
} from '../mutations';
import {
  distanceKm,
  islandKey,
  pickRainBackupSpot,
  RAIN_BACKUP_MAX_DISTANCE_KM,
} from '../planner';

const BASE_GROUP = {
  adult: 2,
  collegeStudent: 0,
  senior65Plus: 0,
  child3To12: 0,
  infantUnder3: 0,
  disabled: 0,
  disabledCompanion: 0,
  offshoreResidentCount: 0,
};

function makePenghuInput(days = 3): TripInput {
  return {
    origin: 'taipei_keelung',
    destination: 'penghu',
    startDate: getDefaultFutureStartDate(30),
    days,
    budgetPerPersonTwd: 12000,
    lodgingTier: 'standard',
    roomCount: 1,
    group: BASE_GROUP,
    passes: { tpassRegion: 'none' },
    preferredTransport: ['domestic_air', 'rental_car'],
    pace: 'balanced',
    avoidRainOutdoor: false,
  };
}

function makePingtungInput(days = 3): TripInput {
  return {
    origin: 'taichung_changhua_nantou',
    destination: 'pingtung',
    startDate: getDefaultFutureStartDate(30),
    days,
    budgetPerPersonTwd: 10000,
    lodgingTier: 'standard',
    roomCount: 1,
    group: BASE_GROUP,
    passes: { tpassRegion: 'none' },
    preferredTransport: ['hsr', 'tra', 'rental_car'],
    pace: 'balanced',
    avoidRainOutdoor: false,
  };
}

function assertRoundtripAndBudgetConsistent(plan: TripPlanResult) {
  expect(TripPlanResultSchema.safeParse(plan).success).toBe(true);

  const firstDay = plan.days[0];
  const lastDay = plan.days[plan.days.length - 1];
  const outLeg = firstDay.legs[0];
  const backLeg = lastDay.legs[lastDay.legs.length - 1];

  expect(outLeg).toBeDefined();
  expect(backLeg).toBeDefined();
  if (firstDay.stops.length > 0) {
    expect(outLeg.to).toBe(firstDay.stops[0].spot.name);
  }
  if (lastDay.stops.length > 0) {
    expect(backLeg.from).toBe(lastDay.stops[lastDay.stops.length - 1].spot.name);
  }
  expect(outLeg.groupTotalFareTwd + backLeg.groupTotalFareTwd).toBe(
    plan.budget.transportTwd,
  );

  const splitSum = plan.budget.perIdentitySplit.reduce(
    (sum, item) => sum + item.count * item.totalPerPersonTwd,
    0,
  );
  expect(splitSum + plan.budget.roundingRemainderTwd).toBe(
    plan.budget.discountedTotalTwd,
  );
}

function assertPlanRainBackupsValid(
  plan: TripPlanResult,
  options: { requireAtLeastHalf?: boolean; minBackedCount?: number } = {},
) {
  const allSpotIds = new Set(
    plan.days.flatMap((d) => d.stops.map((s) => s.spot.id)),
  );
  const seenBackupIds = new Set<string>();
  let outdoorCount = 0;
  let backedOutdoorCount = 0;

  for (const day of plan.days) {
    for (const stop of day.stops) {
      if (stop.spot.isIndoor) {
        expect(stop.backupSpot).toBeUndefined();
        continue;
      }
      outdoorCount++;
      if (!stop.backupSpot) continue;

      backedOutdoorCount++;
      expect(stop.backupSpot.isIndoor).toBe(true);
      expect(stop.backupSpot.region).toBe(stop.spot.region);
      expect(distanceKm(stop.spot, stop.backupSpot)).toBeLessThanOrEqual(
        RAIN_BACKUP_MAX_DISTANCE_KM,
      );
      expect(islandKey(stop.backupSpot)).toBe(islandKey(stop.spot));
      expect(stop.backupSpot.closedDays).not.toContain(day.weekday);
      expect(allSpotIds.has(stop.backupSpot.id)).toBe(false);
      expect(seenBackupIds.has(stop.backupSpot.id)).toBe(false);
      seenBackupIds.add(stop.backupSpot.id);
    }
  }

  expect(outdoorCount).toBeGreaterThan(0);
  if (options.requireAtLeastHalf ?? true) {
    expect(backedOutdoorCount * 2).toBeGreaterThanOrEqual(outdoorCount);
  }
  if (options.minBackedCount !== undefined) {
    expect(backedOutdoorCount).toBeGreaterThanOrEqual(options.minBackedCount);
  }
}

describe('真實室內雨備配對與切換', () => {
  it('北北基→澎湖 3 天：至少一半戶外站有合法室內雨備且無重複', async () => {
    const plan = await engineMutations.generatePlan(makePenghuInput(3));
    assertPlanRainBackupsValid(plan);
    assertRoundtripAndBudgetConsistent(plan);
  });

  it('中彰投→屏東 3 天：配對到的雨備皆合法不重複（恆春半島無室內點不硬湊）', async () => {
    const plan = await engineMutations.generatePlan(makePingtungInput(3));
    // 受限於 data/regions/pingtung.json 恆春半島無標記 isIndoor 之景點，且須避開當天公休的室內點，
    // 嚴格維持 15 公里與雨備不重複規則，絕不放寬或捏造假雨備
    assertPlanRainBackupsValid(plan, {
      requireAtLeastHalf: false,
      minBackedCount: 2,
    });
    assertRoundtripAndBudgetConsistent(plan);

    // 第 1 天恆春半島全無雨備時，切雨備須跳過且不可產生（室內雨備）假景點
    const day1WithoutBackup = plan.days[0];
    expect(day1WithoutBackup.stops.every((s) => !s.backupSpot)).toBe(true);
    const toggledDay1 = toggleRainBackup(plan, 1, true);
    expect(
      toggledDay1.days[0].stops.map((s) => s.spot.id),
    ).toEqual(day1WithoutBackup.stops.map((s) => s.spot.id));
    expect(
      toggledDay1.days[0].stops.every(
        (s) => !s.isUsingBackup && !s.spot.name.includes('（室內雨備）'),
      ),
    ).toBe(true);
    assertRoundtripAndBudgetConsistent(toggledDay1);
  });

  it('toggleRainBackup 開啟後再關閉會全部還原，且不會捏造（室內雨備）假景點', async () => {
    const plan = await engineMutations.generatePlan(makePenghuInput(3));
    let toggled = plan;
    for (const day of plan.days) {
      toggled = toggleRainBackup(toggled, day.dayIndex, true);
    }

    for (let dIdx = 0; dIdx < plan.days.length; dIdx++) {
      const origStops = plan.days[dIdx].stops;
      const nextStops = toggled.days[dIdx].stops;
      for (let sIdx = 0; sIdx < origStops.length; sIdx++) {
        const orig = origStops[sIdx];
        const next = nextStops[sIdx];
        expect(next.spot.name).not.toContain('（室內雨備）');
        if (orig.backupSpot) {
          expect(next.isUsingBackup).toBe(true);
          expect(next.spot.id).toBe(orig.backupSpot.id);
          expect(next.backupSpot?.id).toBe(orig.spot.id);
        } else {
          expect(next.isUsingBackup).toBe(orig.isUsingBackup);
          expect(next.spot.id).toBe(orig.spot.id);
        }
      }
    }
    assertRoundtripAndBudgetConsistent(toggled);

    let restored = toggled;
    for (const day of toggled.days) {
      restored = toggleRainBackup(restored, day.dayIndex, false);
    }
    for (let dIdx = 0; dIdx < plan.days.length; dIdx++) {
      const origStops = plan.days[dIdx].stops;
      const backStops = restored.days[dIdx].stops;
      for (let sIdx = 0; sIdx < origStops.length; sIdx++) {
        expect(backStops[sIdx].isUsingBackup).toBe(false);
        expect(backStops[sIdx].spot.id).toBe(origStops[sIdx].spot.id);
        expect(backStops[sIdx].backupSpot?.id).toBe(origStops[sIdx].backupSpot?.id);
      }
    }
    assertRoundtripAndBudgetConsistent(restored);
  });

  it('replaceStopWithNearbyBackup 換點後不會把 backupSpot 設成自己，且會重新配對室內雨備', async () => {
    const plan = await engineMutations.generatePlan(makePenghuInput(3));
    const day1 = plan.days[0];
    const targetStop = day1.stops.find((s) => !s.spot.isIndoor && s.backupSpot);
    expect(targetStop).toBeDefined();

    const pool: CuratedSpot[] = [
      {
        id: 'ph-test-outdoor-alt',
        region: 'penghu',
        name: '測試戶外替代點',
        category: 'sightseeing',
        lat: targetStop!.spot.lat + 0.005,
        lng: targetStop!.spot.lng + 0.005,
        stayMinutes: 60,
        closedDays: [],
        isIndoor: false,
        wheelchairAndStrollerFriendly: false,
        estimatedCostTwd: 0,
        source: 'curated',
      },
      {
        id: 'ph-test-indoor-backup',
        region: 'penghu',
        name: '測試室內雨備館',
        category: 'indoor_backup',
        lat: targetStop!.spot.lat + 0.008,
        lng: targetStop!.spot.lng + 0.008,
        stayMinutes: 60,
        closedDays: [],
        isIndoor: true,
        wheelchairAndStrollerFriendly: true,
        estimatedCostTwd: 0,
        source: 'curated',
      },
    ];

    const replaced = replaceStopWithNearbyBackup(
      plan,
      1,
      targetStop!.stopId,
      pool,
    );
    const updatedStop = replaced.days[0].stops.find(
      (s) => s.stopId === targetStop!.stopId,
    )!;
    expect(updatedStop.spot.id).toBe('ph-test-outdoor-alt');
    expect(updatedStop.isUsingBackup).toBe(false);
    expect(updatedStop.backupSpot).toBeDefined();
    expect(updatedStop.backupSpot?.id).not.toBe(updatedStop.spot.id);
    expect(updatedStop.backupSpot?.isIndoor).toBe(true);
    expect(
      distanceKm(updatedStop.spot, updatedStop.backupSpot!),
    ).toBeLessThanOrEqual(RAIN_BACKUP_MAX_DISTANCE_KM);
    assertRoundtripAndBudgetConsistent(replaced);

    const indoorPool: CuratedSpot[] = [
      {
        id: 'ph-test-indoor-alt',
        region: 'penghu',
        name: '測試室內替代館',
        category: 'indoor_backup',
        lat: targetStop!.spot.lat + 0.004,
        lng: targetStop!.spot.lng + 0.004,
        stayMinutes: 60,
        closedDays: [],
        isIndoor: true,
        wheelchairAndStrollerFriendly: true,
        estimatedCostTwd: 0,
        source: 'curated',
      },
    ];
    const replacedIndoor = replaceStopWithNearbyBackup(
      plan,
      1,
      targetStop!.stopId,
      indoorPool,
    );
    const updatedIndoor = replacedIndoor.days[0].stops.find(
      (s) => s.stopId === targetStop!.stopId,
    )!;
    expect(updatedIndoor.spot.id).toBe('ph-test-indoor-alt');
    expect(updatedIndoor.isUsingBackup).toBe(false);
    expect(updatedIndoor.backupSpot).toBeUndefined();
    assertRoundtripAndBudgetConsistent(replacedIndoor);
  });

  it('切雨備、切回、刪除、換點與上下移後去回程交通段與預算加總皆一致', async () => {
    const base = await engineMutations.generatePlan(makePingtungInput(3));
    assertRoundtripAndBudgetConsistent(base);

    const dayWithBackup = base.days.find((d) =>
      d.stops.some((s) => Boolean(s.backupSpot)),
    );
    expect(dayWithBackup).toBeDefined();

    const rainy = toggleRainBackup(base, dayWithBackup!.dayIndex, true);
    assertRoundtripAndBudgetConsistent(rainy);

    const restored = toggleRainBackup(rainy, dayWithBackup!.dayIndex, false);
    assertRoundtripAndBudgetConsistent(restored);

    const reordered =
      restored.days[0].stops.length >= 2
        ? reorderDayStops(restored, 1, 0, 1)
        : restored;
    assertRoundtripAndBudgetConsistent(reordered);

    const removed =
      reordered.days[0].stops.length >= 2
        ? removeDayStop(reordered, 1, reordered.days[0].stops[0].stopId)
        : reordered;
    assertRoundtripAndBudgetConsistent(removed);

    const lastDay = removed.days[removed.days.length - 1];
    const replaced = engineMutations.replaceStop(
      removed,
      lastDay.dayIndex,
      lastDay.stops[lastDay.stops.length - 1].stopId,
    );
    assertRoundtripAndBudgetConsistent(replaced);
  });

  it('pickRainBackupSpot 會跳過當天公休的室內點，全部公休時回傳 undefined', () => {
    const outdoor: CuratedSpot = {
      id: 'pt-outdoor-demo',
      region: 'pingtung',
      name: '測試戶外景點',
      category: 'sightseeing',
      lat: 22.675,
      lng: 120.49,
      stayMinutes: 60,
      closedDays: [],
      isIndoor: false,
      wheelchairAndStrollerFriendly: true,
      estimatedCostTwd: 0,
      source: 'curated',
    };
    const closedNear: CuratedSpot = {
      ...outdoor,
      id: 'pt-indoor-closed',
      name: '較近但週二公休館',
      category: 'indoor_backup',
      isIndoor: true,
      closedDays: [2],
      lat: 22.6755,
      lng: 120.4905,
    };
    const openFarther: CuratedSpot = {
      ...outdoor,
      id: 'pt-indoor-open',
      name: '次近且週二營業館',
      category: 'indoor_backup',
      isIndoor: true,
      closedDays: [1],
      lat: 22.69,
      lng: 120.51,
    };

    expect(
      pickRainBackupSpot(outdoor, [closedNear, openFarther], new Set(), 2)?.id,
    ).toBe('pt-indoor-open');
    expect(
      pickRainBackupSpot(outdoor, [closedNear], new Set(), 2),
    ).toBeUndefined();
  });

  it('2027-01-05（週二）中彰投→屏東 3 天：雨備不會挑到當天公休的屏東美術館或圖書館總館', async () => {
    const plan = await engineMutations.generatePlan({
      ...makePingtungInput(3),
      startDate: '2027-01-05',
    });
    assertPlanRainBackupsValid(plan, {
      requireAtLeastHalf: false,
      minBackedCount: 2,
    });
    for (const day of plan.days) {
      for (const stop of day.stops) {
        if (!stop.backupSpot) continue;
        expect(stop.backupSpot.closedDays).not.toContain(day.weekday);
        expect(stop.backupSpot.name).not.toBe('屏東美術館');
        expect(stop.backupSpot.name).not.toBe('屏東縣立圖書館總館');
      }
    }
    assertRoundtripAndBudgetConsistent(plan);
  });
});
