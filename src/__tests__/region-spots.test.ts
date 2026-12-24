import { describe, expect, it } from 'vitest';
import { engineMutations } from '../lib/engineAdapter';
import { distanceKm, isProperMeal } from '../../engine/planner';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import type { RegionCode, TripInput } from '../../schema/trip';

const TEST_REGIONS: RegionCode[] = [
  'taipei', 'hualien_taitung',
  'new_taipei', 'keelung', 'taoyuan', 'hsinchu', 'miaoli', 'taichung', 'changhua',
  'nantou', 'yunlin', 'chiayi', 'kaohsiung', 'pingtung', 'yilan',
];

const tripTo = (destination: RegionCode): TripInput => ({
  ...mockPenghuTripPlan.input,
  destination,
  days: 3,
  mustVisit: undefined,
  avoidRainOutdoor: false,
  preferredTransport: ['rental_car'],
});

describe('每天第一站與手工精選', () => {
  it('嘉義市區古蹟密集時，3 天不會都留在市區（至少一天第一站離第 1 天超過 20 公里）', async () => {
    const plan = await engineMutations.generatePlan(tripTo('chiayi'));
    const [first, ...rest] = plan.days.map((d) => d.stops[0].spot);
    expect(rest.some((s) => distanceKm(first, s) > 20)).toBe(true);
  });

  it.each(['penghu', 'taipei'] as RegionCode[])('%s 第 1 天排手工精選（分區資料的熱門度要蓋過內建那筆）', async (region) => {
    const plan = await engineMutations.generatePlan({ ...tripTo(region), foodBalance: 'more_sights' });
    const stops = plan.days[0].stops;
    // 在地店家排在旁邊陪襯，分數本來就比較低
    for (const stop of stops.filter((s) => !s.spot.isLocalPick)) expect(stop.spot.popularity).toBeGreaterThanOrEqual(90);
    expect(stops.filter((s) => ['curated', 'tdx_v2'].includes(s.spot.source)).length).toBeGreaterThanOrEqual(2);
  });
});

describe('C 實測回報', () => {
  it('馬祖 3 天：同一天只排同一座島，景點之間不會標成台灣好行跨島', async () => {
    const plan = await engineMutations.generatePlan({
      ...tripTo('matsu'),
      preferredTransport: ['domestic_air', 'ferry', 'taiwan_tourist_shuttle'],
    });
    for (const day of plan.days) {
      expect(new Set(day.stops.map((s) => s.spot.area)).size).toBeLessThanOrEqual(1);
    }
  });

  it.each(['hualien_taitung', 'yilan', 'changhua'] as RegionCode[])(
    '%s 只勾台鐵時，景點之間不標台鐵',
    async (region) => {
      const plan = await engineMutations.generatePlan({ ...tripTo(region), preferredTransport: ['tra'] });
      // 早上從前一晚住處搭火車過去的那段有真實車次，不算景點之間
      const local = plan.days
        .flatMap((d) => d.legs)
        .filter((l) => !l.train && !l.discountNotes.some((n) => n.includes('去回程')));
      expect(local.length).toBeGreaterThan(0);
      expect(local.every((l) => l.mode !== 'tra')).toBe(true);
    },
  );
});

describe('分區景點接上排程', () => {
  it.each(TEST_REGIONS)('%s 每天都排得出景點，無重複、一天最多兩餐，且不拿文化資產碑墓湊數', async (region) => {
    const plan = await engineMutations.generatePlan(tripTo(region));
    const seen = new Set<string>();
    for (const day of plan.days) {
      expect(day.stops.length).toBeGreaterThan(0);
      for (const stop of day.stops) {
        expect(stop.spot.region).toBe(region);
        expect(seen.has(stop.spot.id)).toBe(false);
        seen.add(stop.spot.id);
        // 鵝鑾鼻等燈塔熱門度低，但是真的景點
        expect(
          stop.spot.id.startsWith('boch-') &&
            !stop.spot.name.includes('燈塔') &&
            (/墓|碑|塚|宗祠|家廟|公廳|牌坊/.test(stop.spot.name) || (stop.spot.popularity ?? 0) < 50)
        ).toBe(false);
      }
      const eats = day.stops.filter((s) => s.spot.category === 'food' && s.spot.source !== 'curated');
      expect(eats.length).toBeLessThanOrEqual(2);
      expect(eats.every((s) => isProperMeal(s.spot))).toBe(true);
    }
  });
});
