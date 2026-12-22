import { describe, expect, it } from 'vitest';
import {
  buildDayPlans,
  distanceKm,
  FERRY_TIMETABLE_NOTE,
  MORNING_MOVE_NOTE,
  orderByShortestRoute,
  SHUTTLE_NOTE_RE,
} from '../planner';
import { reorderDayStops, replaceStopWithNearbyBackup } from '../mutations';
import { arrivalHubs } from '../pricing';
import { describeLateDay } from '../../src/lib/engineAdapter';
import { generateCompleteTripPlan } from '../index';
import { loadSpotsByRegion } from '../../data/curated/index';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import type {
  CuratedSpot,
  DayPlan,
  OriginRegion,
  RegionCode,
  TransportLeg,
  TransportPreference,
  TripInput,
} from '../../schema/trip';

const REGIONS: RegionCode[] = [
  'taipei', 'new_taipei', 'keelung', 'taoyuan', 'hsinchu', 'miaoli', 'taichung', 'changhua',
  'nantou', 'yunlin', 'chiayi', 'tainan', 'kaohsiung', 'pingtung', 'yilan', 'hualien_taitung',
  'penghu', 'kinmen', 'matsu', 'xiaoliuqiu', 'green_island', 'orchid_island',
];
const ORIGINS: OriginRegion[] = [
  'taipei_keelung', 'taichung_changhua_nantou', 'kaohsiung', 'yilan_hualien_taitung',
];

const trip = (
  origin: OriginRegion,
  destination: RegionCode,
  preferredTransport: TransportPreference[] = ['hsr', 'tra', 'domestic_air', 'ferry', 'taiwan_tourist_shuttle'],
): TripInput => ({
  ...mockPenghuTripPlan.input,
  origin,
  destination,
  days: 3,
  pace: 'balanced',
  avoidRainOutdoor: false,
  mustVisit: undefined,
  group: { ...mockPenghuTripPlan.input.group, senior65Plus: 0, child3To12: 0 },
  preferredTransport,
});

const min = (t?: string) => Number(t!.slice(0, 2)) * 60 + Number(t!.slice(3));
const totalKm = (pts: { lat: number; lng: number }[]) =>
  pts.slice(1).reduce((sum, p, i) => sum + distanceKm(pts[i], p), 0);
const isRoundtrip = (l: TransportLeg) => l.discountNotes.some((n) => n.startsWith('去回程'));
const roundtrip = (d: DayPlan) => d.legs.filter(isRoundtrip);
const isTimetable = (l: TransportLeg) => l.discountNotes.includes(FERRY_TIMETABLE_NOTE);
const shuttleOf = (l: TransportLeg) => {
  const note = l.discountNotes.find((n) => SHUTTLE_NOTE_RE.test(n));
  return note ? Number(note.match(/\d+/)![0]) : 0;
};

/** 每天時間單調不重疊；去回程的接駁時間對得上。edited：景點被使用者換過或移過 */
function expectTimesLineUp(days: DayPlan[], label: string, edited = false) {
  for (const d of days) {
    const where = `${label} 第 ${d.dayIndex} 天`;
    const local = d.legs.filter((l) => !isRoundtrip(l) && !l.discountNotes.some((n) => n.startsWith(MORNING_MOVE_NOTE)));
    d.stops.forEach((s, i) => {
      expect(min(s.endTime), where).toBeGreaterThan(min(s.startTime));
      if (i === 0) return;
      expect(min(local[i - 1].departureTime), where).toBeGreaterThanOrEqual(min(d.stops[i - 1].endTime));
      expect(min(s.startTime), where).toBeGreaterThanOrEqual(min(local[i - 1].arrivalTime));
    });
  }
  const first = days[0];
  const out = roundtrip(first)[0];
  // 改景點後可能沒有車趕得上，這時一定要有提醒
  const isWarned = (d: DayPlan, l: TransportLeg) => edited && l.train !== undefined && describeLateDay(d) !== null;
  if (out && first.stops[0] && !isWarned(first, out)) {
    const gap = min(first.stops[0].startTime) - min(out.arrivalTime);
    // 船班照表、開始時間由呼叫端帶入，換點後只保證不早於到港
    expect(gap, label).toBeGreaterThanOrEqual(edited && isTimetable(out) ? 0 : shuttleOf(out));
    if (!isTimetable(out)) {
      // 有車次時搭趕得上的最晚一班，會多等一點
      if (out.train) expect(gap - shuttleOf(out), label).toBeGreaterThanOrEqual(edited ? 0 : 15);
      else expect(gap - shuttleOf(out), label).toBe(15);
      expect(min(out.arrivalTime) - min(out.departureTime), label).toBe(out.estimatedMinutes);
    }
  }
  const last = days[days.length - 1];
  const back = roundtrip(last).at(-1);
  if (back && last.stops.length > 0 && !(edited && isTimetable(back)) && !isWarned(last, back)) {
    const lastEnd = min(last.stops[last.stops.length - 1].endTime);
    expect(min(back.departureTime), label).toBeGreaterThanOrEqual(lastEnd + shuttleOf(back));
    if (!edited && !isTimetable(back)) {
      expect(back.arrivalTime! <= '23:00', `${label} ${back.arrivalTime} 到家`).toBe(true);
    }
  }
}

describe('同一天景點順序', () => {
  const at = (id: string, lat: number, lng: number) => ({ id, lat, lng }) as CuratedSpot;

  it('窮舉結果的總距離不劣於任何順序（含起訖點）', () => {
    const start = { lat: 23, lng: 120 };
    const end = { lat: 23.4, lng: 120.1 };
    const spots = [
      at('a', 23.3, 120.3), at('b', 23.05, 120.1), at('c', 23.2, 120), at('d', 23.1, 120.4), at('e', 23.35, 120.05),
    ];
    const permute = (xs: CuratedSpot[]): CuratedSpot[][] =>
      xs.length === 0 ? [[]] : xs.flatMap((x) => permute(xs.filter((y) => y !== x)).map((r) => [x, ...r]));
    const got = totalKm([start, ...orderByShortestRoute(spots, [start], [end]), end]);
    const best = Math.min(...permute(spots).map((p) => totalKm([start, ...p, end])));
    expect(got).toBeCloseTo(best, 9);
  });

  it('沒有起點時總距離不劣於原順序；差不到 0.5 公里就保留原本第一站', () => {
    const zigzag = [at('mid', 23.1, 120), at('north', 23.2, 120), at('south', 23, 120)];
    const route = orderByShortestRoute(zigzag);
    expect(route.map((s) => s.id)).toEqual(['north', 'mid', 'south']);
    const close = [at('mid', 23.001, 120), at('north', 23.002, 120), at('south', 23, 120)];
    expect(orderByShortestRoute(close)[0].id).toBe('mid');
  });

  it('澎湖第 1 天從機場出發不折返：總路程等於所有順序中最短', async () => {
    // 只看順路，不排吃飯
    const input = { ...trip('taipei_keelung', 'penghu'), foodBalance: 'more_sights' as const };
    const [day] = buildDayPlans(input, await loadSpotsByRegion('penghu'));
    const airport = arrivalHubs('domestic_air', 'penghu')[0];
    const towns = day.stops.map((s) => s.spot.area);
    // 同一個鄉市的景點要排在一起，不能離開後又繞回來
    towns.forEach((t, i) => expect(towns.lastIndexOf(t) - towns.indexOf(t) + 1, `${towns} ${i}`).toBe(towns.filter((x) => x === t).length));
    const spots = day.stops.map((s) => s.spot);
    expect(totalKm([airport, ...spots])).toBeCloseTo(
      totalKm([airport, ...orderByShortestRoute([...spots].reverse(), [airport])]), 9,
    );
  });
});

describe('到站與回程接駁', () => {
  it('台中→屏東：到站後接駁寫進去程備註，第一站等接駁完才開始', async () => {
    const days = buildDayPlans(trip('taichung_changhua_nantou', 'pingtung', ['tra']), await loadSpotsByRegion('pingtung'));
    const out = roundtrip(days[0])[0];
    expect(shuttleOf(out)).toBeGreaterThan(60);
    expect(out.discountNotes.some((n) => /^到站後接駁約 \d+ 分鐘（估計）$/.test(n))).toBe(true);
    expect(out.train).toBeDefined();
    expect(min(days[0].stops[0].startTime)).toBeGreaterThanOrEqual(min(out.arrivalTime) + shuttleOf(out) + 15);
  });

  it('開車、同區出發不加接駁', async () => {
    const spots = await loadSpotsByRegion('tainan');
    for (const input of [trip('taipei_keelung', 'tainan', ['rental_car']), trip('tainan', 'tainan', ['tra'])]) {
      expect(buildDayPlans(input, spots).flatMap((d) => d.legs).every((l) => shuttleOf(l) === 0)).toBe(true);
    }
  });

  it.each(REGIONS)('%s：各出發地排 3 天，換點、上下移前後時間都對得上', async (region) => {
    const spots = await loadSpotsByRegion(region);
    for (const origin of ORIGINS) {
      for (const pref of [undefined, ['tra', 'ferry', 'rental_car'] as TransportPreference[]]) {
        const label = `${origin}→${region} ${pref?.[0] ?? '預設'}`;
        const plan = generateCompleteTripPlan(trip(origin, region, pref), spots);
        expectTimesLineUp(plan.days, label);

        const edits = [1, 3].flatMap((dayNo) => {
          const { stops } = plan.days[dayNo - 1];
          if (stops.length < 2) return [];
          const lastIdx = stops.length - 1;
          const moved = reorderDayStops(plan, dayNo, 0, 1);
          // 移過去再移回來要跟原本一模一樣
          expect(reorderDayStops(moved, dayNo, 1, 0).days, label).toEqual(plan.days);
          return [
            moved,
            reorderDayStops(plan, dayNo, lastIdx, lastIdx - 1),
            replaceStopWithNearbyBackup(plan, dayNo, stops[0].stopId, spots),
            replaceStopWithNearbyBackup(plan, dayNo, stops[lastIdx].stopId, spots),
          ];
        });
        for (const edited of edits) expectTimesLineUp(edited.days, `${label}（調整後）`, true);
      }
    }
  }, 60_000);
});
