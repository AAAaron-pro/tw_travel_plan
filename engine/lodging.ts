import type { DayPlan, LodgingPlace, LodgingTier } from '../schema/trip';
import { distanceKm, islandKey } from './planner';

export type LodgingPick = LodgingPlace & { distanceKm: number; mapsUrl: string };

// 以登記最低房價分級；切點對齊 pricing.ts 每晚估價（1800／3200／5600）與選項上的價格說明
const TIER_RANGE: Record<Exclude<LodgingTier, 'none'>, readonly [min: number, max: number]> = {
  budget: [0, 2200],
  standard: [2200, 4500],
  premium: [4500, Infinity],
};
const NEARBY_KM = 15;
// 有星級或「好客民宿」認證的，多繞這段距離也優先
const CERTIFIED_BONUS_KM = 3;

/**
 * 挑當晚的住處：離當天最後一站與隔天第一站都近、同一座島、房間數夠。
 * 附近沒有選定價位時改列其他價位，tierMatched 會是 false。
 */
export function pickLodging(
  places: LodgingPlace[],
  region: DayPlan['stops'][number]['spot']['region'],
  day: DayPlan,
  nextDay: DayPlan | undefined,
  tier: LodgingTier,
  roomCount = 1,
  limit = 60,
): { picks: LodgingPick[]; tierMatched: boolean } {
  const last = day.stops.at(-1)?.spot ?? nextDay?.stops[0]?.spot;
  if (tier === 'none' || !nextDay || !last) return { picks: [], tierMatched: true };
  const island = islandKey(last);
  const next = nextDay.stops[0]?.spot;
  const morning = next && islandKey(next) === island ? next : undefined;

  const ranked = places
    .filter((p) => p.rooms >= roomCount && islandKey({ region, area: p.town, lat: p.lat, lng: p.lng }) === island)
    .map((p) => {
      const km = distanceKm(last, p);
      const detour = km + (morning ? distanceKm(p, morning) : 0);
      return { p, km, score: detour - (p.stars || p.taiwanHost ? CERTIFIED_BONUS_KM : 0) };
    })
    .filter((r) => r.km <= NEARBY_KM)
    .sort((a, b) => a.score - b.score || a.km - b.km);

  const [min, max] = TIER_RANGE[tier];
  const inTier = ranked.filter(({ p }) => p.lowTwd >= min && p.lowTwd < max);
  return {
    picks: (inTier.length > 0 ? inTier : ranked).slice(0, limit).map(({ p, km }) => ({
      ...p,
      distanceKm: km,
      mapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${p.name} ${p.city}${p.town}`)}`,
    })),
    tierMatched: inTier.length > 0,
  };
}
