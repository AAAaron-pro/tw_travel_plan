import { describe, expect, it } from 'vitest';
import { pickMealTopUps } from '../../services/scripts/meal-coverage';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import { TripInputSchema, type CuratedSpot, type TripInput } from '../../schema/trip';
import { loadSpotsByRegion } from '../../data/curated/index';
import { generateCompleteTripPlan } from '../index';
import { isProperMeal } from '../planner';

const spot = (id: string, i: number, over: Partial<CuratedSpot> = {}): CuratedSpot => ({
  id,
  region: 'tainan',
  name: id,
  category: 'sightseeing',
  lat: 22.99 + i * 0.003,
  lng: 120.2 + i * 0.003,
  stayMinutes: 75,
  closedDays: [],
  isIndoor: false,
  wheelchairAndStrollerFriendly: true,
  estimatedCostTwd: 0,
  source: 'curated',
  popularity: 80,
  ...over,
});
const meal = (id: string, i: number, over: Partial<CuratedSpot> = {}) =>
  spot(id, i, { category: 'food', tags: ['meal'], popularity: 25, stayMinutes: 60, ...over });

const input: TripInput = TripInputSchema.parse({
  origin: 'tainan',
  destination: 'tainan',
  days: 2,
  startDate: '2027-03-09',
  budgetPerPersonTwd: 9000,
  lodgingTier: 'standard',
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
  passes: {},
  preferredTransport: ['rental_car'],
  pace: 'balanced',
});
const sights = Array.from({ length: 12 }, (_, i) => spot(`sight${i}`, i));
const meals = Array.from({ length: 6 }, (_, i) => meal(`meal${i}`, i * 2));
const mealTimesOf = (plan: ReturnType<typeof generateCompleteTripPlan>) =>
  plan.days.map((d) => d.stops.filter((s) => isProperMeal(s.spot)).map((s) => s.startTime));

describe('沒選美食偏好時也要吃飯', () => {
  it('補正餐會換口味，不會每頓都是同一種店', () => {
    const styles = ['麵飯老攤', '家常台菜', '海鮮現撈', '異國料理'];
    // 麵攤比較熱門，只看熱門度的話四頓都會是麵攤
    const shops = styles.flatMap((style, k) =>
      Array.from({ length: 4 }, (_, i) => meal(`${style}${i}`, i * 3, { style, popularity: 30 - k * 3 })),
    );
    const { days } = generateCompleteTripPlan(input, [...sights, ...shops]);
    const eaten = days.flatMap((d) => d.stops.filter((s) => isProperMeal(s.spot)).map((s) => s.spot.style));
    expect(eaten).toHaveLength(4);
    expect(new Set(eaten).size).toBe(4);
  });

  it('每天排午餐和晚餐，景點不會變少', () => {
    const plan = generateCompleteTripPlan(input, [...sights, ...meals]);
    for (const [lunch, dinner, ...more] of mealTimesOf(plan)) {
      expect(lunch >= '10:30' && lunch <= '13:30', lunch).toBe(true);
      expect(dinner >= '16:30' && dinner <= '19:30', dinner).toBe(true);
      expect(more).toEqual([]);
    }
    for (const d of plan.days) expect(d.stops.filter((s) => !isProperMeal(s.spot)).length).toBeGreaterThanOrEqual(4);
  });

  it('景點離得遠的時候少排一站，也留時間吃午餐（屏東搭公車）', async () => {
    const plan = generateCompleteTripPlan(
      {
        ...mockPenghuTripPlan.input,
        origin: 'taipei_keelung', destination: 'pingtung', days: 3, startDate: '2027-07-10', pace: 'balanced',
        mustVisit: undefined, avoidRainOutdoor: false, budgetPerPersonTwd: 20000, preferredTransport: ['tra', 'taiwan_tourist_shuttle'],
        group: { adult: 2, collegeStudent: 0, senior65Plus: 0, child3To12: 0, infantUnder3: 0, disabled: 0, disabledCompanion: 0, offshoreResidentCount: 0 },
      },
      await loadSpotsByRegion('pingtung'),
    );
    const times = mealTimesOf(plan)[2];
    expect(times.some((t) => t >= '10:30' && t <= '14:00'), times.join()).toBe(true);
  });

  it('只挑那個時間有開的店', () => {
    const lunchOnly = meals.map((m) => ({ ...m, openHours: [{ open: '11:00', close: '14:00' }] }));
    const late = meal('late', 1, { openHours: [{ open: '17:00', close: '21:00' }] });
    const plan = generateCompleteTripPlan({ ...input, days: 1 }, [...sights, ...lunchOnly, late]);
    expect(plan.days[0].stops.filter((s) => isProperMeal(s.spot)).at(-1)?.spot.id).toBe('late');
  });

  it('選「景點多一點」就照使用者的意思不排', () => {
    const plan = generateCompleteTripPlan({ ...input, foodBalance: 'more_sights' }, [...sights, ...meals]);
    expect(mealTimesOf(plan).flat()).toEqual([]);
  });

  it('附近沒有餐廳時照樣排得出景點', () => {
    expect(generateCompleteTripPlan(input, sights).days.every((d) => d.stops.length >= 4)).toBe(true);
  });
});

it('資料補餐廳：只補景點附近、補到夠就停，有營業時間的優先', () => {
  const candidates = [
    ...Array.from({ length: 6 }, (_, i) => meal(`near${i}`, i)),
    meal('known', 8, { openHours: [{ open: '11:00', close: '20:00' }] }),
    meal('far', 60),
  ];
  const added = pickMealTopUps([spot('remote', 0)], candidates).map((s) => s.id);
  expect(added).toHaveLength(4);
  expect(added).toContain('known');
  expect(added).not.toContain('far');
});
