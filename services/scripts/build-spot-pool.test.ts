import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { CuratedSpotSchema } from '../../schema/trip';
import {
  buildSpotPool,
  classifySpotDeterministic,
  fetchOsmOverpassSpots,
  fetchTdxTourismBatch,
  MIN_OVERPASS_INTERVAL_MS,
  MIN_TDX_INTERVAL_MS,
  normalizeGovOpenSpot,
  normalizeOsmElement,
  OVERPASS_USER_AGENT,
  parseOsmClosedDays,
} from './build-spot-pool';

describe('v4 Task 2: build-spot-pool deterministic classifier & multi-source builder', () => {
  it('classifies paid experiences as paid_experience with estimated_by_category (never official)', () => {
    const snorkel = classifySpotDeterministic({
      id: 'exp-1',
      region: 'penghu',
      name: '七美浮潛體驗',
      lat: 23.204,
      lng: 119.431,
      source: 'gov_open',
    });
    expect(snorkel.tags).toContain('paid_experience');
    expect(snorkel.estimatedCostTwd).toBe(600);
    expect(snorkel.priceSource).toBe('estimated_by_category');

    const whale = classifySpotDeterministic({
      id: 'exp-2',
      region: 'hualien_taitung',
      name: '花蓮賞鯨豚航程',
      lat: 23.991,
      lng: 121.63,
      source: 'osm',
    });
    expect(whale.tags).toContain('paid_experience');
    expect(whale.estimatedCostTwd).toBe(900);
    expect(whale.priceSource).toBe('estimated_by_category');
  });

  it('classifies night markets, snacks, free outdoor spots, and indoor venues deterministically', () => {
    const beefSoup = classifySpotDeterministic({
      id: 'food-1',
      region: 'tainan',
      name: '六千牛肉湯小吃',
      lat: 22.99,
      lng: 120.194,
      source: 'osm',
    });
    expect(beefSoup.category).toBe('food');
    expect(beefSoup.tags).toContain('night_market');
    expect(beefSoup.estimatedCostTwd).toBeGreaterThanOrEqual(100);
    expect(beefSoup.estimatedCostTwd).toBeLessThanOrEqual(250);
    expect(beefSoup.priceSource).toBe('estimated_by_category');

    const beach = classifySpotDeterministic({
      id: 'free-1',
      region: 'xiaoliuqiu',
      name: '蛤板灣沙灘觀景台',
      lat: 22.338,
      lng: 120.362,
      source: 'osm',
    });
    expect(beach.tags).toContain('free_spot');
    expect(beach.tags).toContain('ocean_view');
    expect(beach.estimatedCostTwd).toBe(0);

    const museum = classifySpotDeterministic({
      id: 'indoor-1',
      region: 'taipei',
      name: '國立自然科學博物館',
      lat: 25.04,
      lng: 121.51,
      source: 'gov_open',
      officialPriceTwd: 100,
      officialPriceUrl: 'https://www.nmns.edu.tw/web/zh-tw/visit/ticket',
    });
    expect(museum.isIndoor).toBe(true);
    expect(museum.tags).toContain('indoor_ac');
    expect(museum.priceSource).toBe('official');
    expect(museum.priceSourceUrl).toBe('https://www.nmns.edu.tw/web/zh-tw/visit/ticket');

    // Homepage or Facebook URL must NOT be marked 'official'
    const homepageUrl = classifySpotDeterministic({
      id: 'indoor-home',
      region: 'tainan',
      name: '台南：測試觀光工廠',
      lat: 23.0,
      lng: 120.2,
      source: 'gov_open',
      officialPriceTwd: 0,
      officialPriceUrl: 'https://www.example-factory.com.tw/',
    });
    expect(homepageUrl.name).toBe('測試觀光工廠');
    expect(homepageUrl.priceSource).toBe('estimated_by_category');
    expect(homepageUrl.priceSourceUrl).toBeUndefined();

    const facebookUrl = classifySpotDeterministic({
      id: 'indoor-fb',
      region: 'tainan',
      name: '測試故事館',
      lat: 23.0,
      lng: 120.2,
      source: 'gov_open',
      officialPriceTwd: 0,
      officialPriceUrl: 'https://www.facebook.com/example.story/',
    });
    expect(facebookUrl.priceSource).toBe('estimated_by_category');
    expect(facebookUrl.priceSourceUrl).toBeUndefined();

    // Official price without URL must NOT be marked 'official'
    const missingUrl = classifySpotDeterministic({
      id: 'indoor-2',
      region: 'taipei',
      name: '台北美術館',
      lat: 25.072,
      lng: 121.524,
      source: 'gov_open',
      officialPriceTwd: 30,
    });
    expect(missingUrl.priceSource).toBe('estimated_by_category');
  });

  it('parses OSM elements with Chinese names and opening_hours, skipping non-Chinese POIs', () => {
    expect(parseOsmClosedDays('Mo off; Tu-Su 09:00-17:00')).toEqual({
      closedDays: [1],
      hoursVerified: true,
    });
    expect(parseOsmClosedDays(undefined)).toEqual({
      closedDays: [],
      hoursVerified: false,
    });

    const englishOnly = normalizeOsmElement({
      type: 'node',
      id: 1,
      lat: 25.03,
      lon: 121.56,
      tags: { name: 'Coffee Shop', amenity: 'cafe', opening_hours: 'Mo-Su 09:00-18:00' },
    });
    expect(englishOnly).toBeNull();

    const chineseCafe = normalizeOsmElement({
      type: 'node',
      id: 2,
      lat: 25.056,
      lon: 121.509,
      tags: {
        name: '大稻埕老宅豆花冰店',
        amenity: 'cafe',
        opening_hours: 'We off; Th-Tu 11:00-19:00',
      },
    });
    expect(chineseCafe).not.toBeNull();
    expect(chineseCafe?.region).toBe('taipei');
    expect(chineseCafe?.closedDays).toEqual([3]);
    expect(chineseCafe?.hoursVerified).toBe(true);
    expect(chineseCafe?.source).toBe('osm');
  });

  it('enforces >= 15s interval and HTTP 429 backoff in fetchTdxTourismBatch', async () => {
    let fakeNowMs = 1_000_000;
    const sleeps: number[] = [];
    let callCount = 0;

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/token')) {
        return new Response(JSON.stringify({ access_token: 'tok-pool' }), { status: 200 });
      }
      callCount += 1;
      if (callCount === 1) {
        return new Response('rate limited', {
          status: 429,
          headers: { 'Retry-After': '16' },
        });
      }
      return new Response(
        JSON.stringify([
          {
            ScenicSpotID: 'S100',
            ScenicSpotName: '七星潭海岸公園',
            City: '花蓮縣',
            Position: { PositionLat: 24.028, PositionLon: 121.628 },
          },
        ]),
        { status: 200 }
      );
    });

    const items = await fetchTdxTourismBatch({
      clientId: 'id',
      clientSecret: 'secret',
      endpoints: ['/basic/v2/Tourism/ScenicSpot?$top=1', '/basic/v2/Tourism/ScenicSpot?$top=2'],
      fetchFn: mockFetch as unknown as typeof fetch,
      nowFn: () => fakeNowMs,
      sleepFn: async (ms) => {
        sleeps.push(ms);
        fakeNowMs += ms;
      },
    });

    expect(items).toHaveLength(2);
    expect(sleeps.some((ms) => ms >= 16_000)).toBe(true);
    expect(sleeps.every((ms) => ms >= MIN_TDX_INTERVAL_MS)).toBe(true);
  });

  it('sends User-Agent, enforces rate limit, and retries 429/504 in fetchOsmOverpassSpots', async () => {
    let fakeNowMs = 2_000_000;
    const sleeps: number[] = [];
    const seenHeaders: Array<Record<string, string>> = [];
    let attempt = 0;

    const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      seenHeaders.push((init?.headers ?? {}) as Record<string, string>);
      attempt += 1;
      if (attempt === 1) {
        return new Response('busy', { status: 429 });
      }
      return new Response(
        JSON.stringify({
          elements: [
            {
              type: 'node',
              id: 123456789,
              lat: 22.3563,
              lon: 120.3814,
              tags: { name: '花瓶岩海灘', natural: 'beach' },
            },
          ],
        }),
        { status: 200 }
      );
    });

    const elements = await fetchOsmOverpassSpots({
      bboxes: [
        { region: 'xiaoliuqiu', south: 22.31, west: 120.34, north: 22.37, east: 120.41, limit: 10 },
      ],
      fetchFn: mockFetch as unknown as typeof fetch,
      nowFn: () => fakeNowMs,
      sleepFn: async (ms) => {
        sleeps.push(ms);
        fakeNowMs += ms;
      },
    });

    expect(elements).toHaveLength(1);
    expect(elements[0].id).toBe(123456789);
    expect(seenHeaders[0]['User-Agent']).toBe(OVERPASS_USER_AGENT);
    expect(sleeps.some((ms) => ms >= MIN_OVERPASS_INTERVAL_MS)).toBe(true);
  });

  it('keeps official-priced spot over estimated duplicate when deduplicating', () => {
    const estimatedDup = normalizeGovOpenSpot({
      id: 'gov-Attraction-dup-chihnan',
      name: '池南國家森林遊樂區',
      region: 'hualien_taitung',
      lat: 23.9242,
      lng: 121.5094,
    });
    expect(estimatedDup.priceSource).toBe('estimated_by_category');

    const pool = buildSpotPool({
      curatedSpots: [estimatedDup],
      govOpenSpots: [
        {
          id: 'gov-forest-chihnan',
          name: '池南國家森林遊樂區',
          region: 'hualien_taitung',
          lat: 23.9242,
          lng: 121.5094,
          officialPriceTwd: 40,
          officialUrl: 'https://recreation.forest.gov.tw/Forest/RA?typ_id=0800002',
        },
      ],
      osmElements: [],
    });

    expect(pool).toHaveLength(1);
    expect(pool[0].id).toBe('gov-forest-chihnan');
    expect(pool[0].priceSource).toBe('official');
    expect(pool[0].estimatedCostTwd).toBe(40);
    expect(pool[0].priceSourceUrl).toBe(
      'https://recreation.forest.gov.tw/Forest/RA?typ_id=0800002'
    );
  });

  it('deduplicates spots across sources and validates data/static/spots-pool.json and ATTRIBUTION.md', async () => {
    const govSpot = normalizeGovOpenSpot({
      id: 'gov-test-1',
      name: '測試老街',
      region: 'tainan',
      lat: 23.0,
      lng: 120.2,
    });
    const pool = buildSpotPool({
      curatedSpots: [govSpot],
      govOpenSpots: [],
      osmElements: [
        {
          type: 'node',
          id: 99,
          lat: 23.0,
          lon: 120.2,
          tags: { name: '測試老街', tourism: 'attraction' },
        },
      ],
    });
    expect(pool).toHaveLength(1);
    expect(pool[0].id).toBe('gov-test-1');

    const rootDir = resolve(process.cwd());
    const poolRaw = await readFile(
      resolve(rootDir, 'data/static/spots-pool.json'),
      'utf-8'
    );
    const parsedPool = z.array(CuratedSpotSchema).parse(JSON.parse(poolRaw));
    expect(parsedPool.length).toBeGreaterThanOrEqual(400);
    expect(parsedPool.some((s) => s.source === 'curated')).toBe(true);
    expect(parsedPool.some((s) => s.source === 'gov_open')).toBe(true);
    const osmSpots = parsedPool.filter((s) => s.source === 'osm');
    expect(osmSpots.length).toBeGreaterThanOrEqual(300);
    // Real Overpass IDs only (no synthetic 9001001 sequential placeholders)
    expect(osmSpots.every((s) => !s.id.startsWith('osm-node-900'))).toBe(true);
    // Every official-priced spot must include a verified non-homepage, non-Facebook URL
    const officialSpots = parsedPool.filter((s) => s.priceSource === 'official');
    expect(officialSpots.length).toBeGreaterThan(0);
    for (const s of officialSpots) {
      expect(s.priceSourceUrl).toBeTruthy();
      const parsedUrl = new URL(s.priceSourceUrl!);
      expect(parsedUrl.pathname).not.toBe('/');
      expect(parsedUrl.hostname.toLowerCase()).not.toMatch(/(?:^|\.)facebook\.com$/);
    }

    // All 5 national forest recreation areas must be preserved with official forest.gov.tw URLs
    const requiredForestIds = [
      'gov-forest-alishan',
      'gov-forest-taipingshan',
      'gov-forest-chihnan',
      'gov-forest-zhiben',
      'gov-forest-kenting',
    ];
    for (const forestId of requiredForestIds) {
      const forestSpot = parsedPool.find((s) => s.id === forestId);
      expect(forestSpot).toBeDefined();
      expect(forestSpot?.priceSource).toBe('official');
      expect(new URL(forestSpot!.priceSourceUrl!).hostname).toBe('recreation.forest.gov.tw');
    }
    expect(parsedPool.some((s) => s.priceSource === 'estimated_by_category')).toBe(true);

    const attribution = await readFile(
      resolve(rootDir, 'data/static/ATTRIBUTION.md'),
      'utf-8'
    );
    expect(attribution).toContain('ODbL');
    expect(attribution).toContain('© OpenStreetMap contributors');
    expect(attribution).toContain('OGDL-Taiwan-1.0');
    expect(attribution).toContain('人工整理');
  });
});
