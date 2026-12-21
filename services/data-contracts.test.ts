import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveRoundtripTransport } from '../engine/pricing';
import {
  CuratedSpotSchema,
  OriginRegionSchema,
  TransportLegSchema,
  type RegionCode,
} from '../schema/trip';
import { LAUNCH_REGIONS } from './scripts/build-curated-drafts';
import { HolidaysDatasetSchema } from './scripts/sync-holidays';

const ROOT_DIR = resolve(process.cwd());

async function readJson<T>(relativePath: string): Promise<T> {
  const raw = await readFile(resolve(ROOT_DIR, relativePath), 'utf-8');
  return JSON.parse(raw) as T;
}

describe('data/ JSON contracts aligned with schema/trip.ts', () => {
  it('validates data/holidays.json against HolidaysDatasetSchema', async () => {
    const holidays = await readJson<unknown>('data/holidays.json');
    expect(HolidaysDatasetSchema.safeParse(holidays).success).toBe(true);
  });

  it('validates data/ferry-fallback.json covers offshore islands with valid sourceUrl', async () => {
    const ferry = await readJson<{
      routes: Array<{
        routeId: string;
        region: string;
        from: string;
        to: string;
        estimatedMinutes: number;
        source: string;
        sourceUrl: string;
        faresTwd: { adultRoundTrip: number; halfRoundTrip: number };
        schedules: Array<{ departureTime: string; arrivalTime: string }>;
      }>;
    }>('data/ferry-fallback.json');

    const regions = new Set(ferry.routes.map((r) => r.region));
    expect(regions.has('xiaoliuqiu')).toBe(true);
    expect(regions.has('green_island')).toBe(true);
    expect(regions.has('orchid_island')).toBe(true);
    expect(regions.has('penghu')).toBe(true);

    for (const route of ferry.routes) {
      expect(() => new URL(route.sourceUrl)).not.toThrow();
      expect(route.sourceUrl.startsWith('https://')).toBe(true);
      expect(route.faresTwd.adultRoundTrip).toBeGreaterThan(0);
      expect(route.faresTwd.halfRoundTrip).toBeGreaterThan(0);
      expect(route.schedules.length).toBeGreaterThan(0);

      const legCheck = TransportLegSchema.safeParse({
        mode: 'ferry',
        from: route.from,
        to: route.to,
        departureTime: route.schedules[0].departureTime,
        arrivalTime: route.schedules[0].arrivalTime,
        estimatedMinutes: route.estimatedMinutes,
        source: 'ferry_fallback',
        sourceUrl: route.sourceUrl,
        groupTotalFareTwd: route.faresTwd.adultRoundTrip,
        discountNotes: [],
      });
      expect(legCheck.success).toBe(true);
    }
  });

  it('validates data/promotions.json structure', async () => {
    const promo = await readJson<{
      taiwanPass: { plans: unknown[] };
      tpass: { regions: Record<string, unknown> };
      domesticTravelSubsidy: { configurableRules: Record<string, unknown> };
    }>('data/promotions.json');

    expect(promo.taiwanPass.plans.length).toBeGreaterThanOrEqual(2);
    expect(Object.keys(promo.tpass.regions)).toEqual(
      expect.arrayContaining(['north', 'central', 'south', 'east', 'none'])
    );
    expect(promo.domesticTravelSubsidy.configurableRules).toHaveProperty(
      'weekdayLodgingSubsidy'
    );
  });

  it('validates data/static/*.json and 5-region data/curated/drafts/*.draft.json', async () => {
    const rail = await readJson<{ hsrLegs: unknown[]; traLegs: unknown[] }>(
      'data/static/rail-schedules.json'
    );
    const air = await readJson<{ flights: unknown[] }>(
      'data/static/domestic-air-schedules.json'
    );
    const tourism = await readJson<{ spots: unknown[] }>(
      'data/static/tourism-v2-spots.json'
    );

    for (const leg of [...rail.hsrLegs, ...rail.traLegs, ...air.flights]) {
      expect(TransportLegSchema.safeParse(leg).success).toBe(true);
    }
    for (const spot of tourism.spots) {
      expect(CuratedSpotSchema.safeParse(spot).success).toBe(true);
    }

    for (const region of LAUNCH_REGIONS) {
      const draft = await readJson<{ region: string; spots: unknown[] }>(
        `data/curated/drafts/${region}.draft.json`
      );
      expect(draft.region).toBe(region);
      expect(draft.spots.length).toBeGreaterThan(0);
      for (const spot of draft.spots) {
        expect(CuratedSpotSchema.safeParse(spot).success).toBe(true);
      }
    }
  });

  it('covers all 11 previously missing mainland counties in data/curated/routes.json', async () => {
    const routes = await readJson<{
      hsrOneWayFullFareTwd: Record<string, Record<string, number>>;
      traOneWayFullFareTwd: Record<string, Record<string, number>>;
    }>('data/curated/routes.json');

    const elevenCounties: RegionCode[] = [
      'new_taipei',
      'keelung',
      'taoyuan',
      'hsinchu',
      'miaoli',
      'changhua',
      'nantou',
      'yunlin',
      'chiayi',
      'pingtung',
      'yilan',
    ];
    const hsrCounties: RegionCode[] = [
      'new_taipei',
      'taoyuan',
      'hsinchu',
      'miaoli',
      'changhua',
      'yunlin',
      'chiayi',
      'pingtung',
    ];

    for (const origin of OriginRegionSchema.options) {
      for (const county of elevenCounties) {
        expect(typeof routes.traOneWayFullFareTwd[origin]?.[county]).toBe('number');
      }
      for (const county of hsrCounties) {
        expect(typeof routes.hsrOneWayFullFareTwd[origin]?.[county]).toBe('number');
      }
    }

    // Verify cross-region trips resolve with fareFound: true (no default 2400 fallback)
    for (const county of elevenCounties) {
      const origin = county === 'taipei' || county === 'new_taipei' || county === 'keelung'
        ? 'kaohsiung'
        : 'taipei_keelung';
      const res = resolveRoundtripTransport(origin, county, ['hsr', 'tra']);
      expect(res.fareFound).toBe(true);
      expect(res.oneWayFullFarePerPersonTwd).toBeGreaterThan(0);
    }
  });
});
