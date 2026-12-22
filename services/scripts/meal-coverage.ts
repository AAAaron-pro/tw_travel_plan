import { distanceKm, isProperMeal } from '../../engine/planner';
import type { CuratedSpot } from '../../schema/trip';

export const MIN_NEARBY_MEALS = 4;
export const NEARBY_MEAL_KM = 8;
export const isMealSpot = isProperMeal;

// 偏遠地方可能只剩這些，所以是排後面，不是刪掉
const CHAIN_RE = /肯德基|麥當勞|摩斯|漢堡王|必勝客|達美樂|拿坡里|頂呱呱|丹丹漢堡|SUBWAY|早餐|早點/i;

export const countNearbyMeals = (spot: CuratedSpot, meals: CuratedSpot[]) =>
  meals.filter((m) => distanceKm(spot, m) <= NEARBY_MEAL_KM).length;

/** 餐廳名額照熱門度分，偏遠景點附近常一家都沒有；每個景點附近補到有幾家可以選，有營業時間的先挑 */
export function pickMealTopUps(picked: CuratedSpot[], candidates: CuratedSpot[]): CuratedSpot[] {
  const meals = picked.filter(isMealSpot);
  const rest = candidates.filter(isMealSpot);
  const added: CuratedSpot[] = [];
  for (const spot of picked) {
    if (spot.category === 'food' || spot.isActivity) continue;
    const missing = MIN_NEARBY_MEALS - countNearbyMeals(spot, [...meals, ...added]);
    if (missing <= 0) continue;
    const rank = (m: CuratedSpot) => distanceKm(spot, m) - (m.openHours ? 3 : 0) + (CHAIN_RE.test(m.name) ? 20 : 0);
    added.push(
      ...rest
        .filter((m) => !added.includes(m) && distanceKm(spot, m) <= NEARBY_MEAL_KM)
        .sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id))
        .slice(0, missing),
    );
  }
  return added;
}
