import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { CuratedSpotSchema, TransportLegSchema } from '../../schema/trip';
import {
  buildDraftSpotsByRegion,
  generateCuratedDraftFiles,
  LAUNCH_REGIONS,
} from './build-curated-drafts';
import {
  buildHolidaysDataset,
  HolidaysDatasetSchema,
  normalizeHolidayRows,
} from './sync-holidays';
import {
  normalizeDomesticAirToLegs,
  normalizeHsrTimetableToLegs,
  normalizeTraTimetableToLegs,
  syncTdxStatic,
} from './sync-tdx-static';
import {
  MIN_TDX_REQUEST_INTERVAL_MS,
  TdxApiError,
  TdxRateLimitedClient,
} from './tdx-client';

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
  });
}

describe('TdxRateLimitedClient rate limiting & 429 backoff', () => {
  it('enforces >= 15000ms wait between consecutive TDX API requests', async () => {
    let fakeNowMs = 1_000_000;
    const sleepCalls: number[] = [];

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/token')) {
        return jsonResponse({ access_token: 'tok-123', expires_in: 14400 });
      }
      return jsonResponse({ ok: true, url });
    });

    const client = new TdxRateLimitedClient({
      clientId: 'test-id',
      clientSecret: 'test-secret',
      // Attempt to pass smaller interval; client must clamp to >= 15000ms
      minIntervalMs: 100,
      fetchFn: mockFetch as unknown as typeof fetch,
      nowFn: () => fakeNowMs,
      sleepFn: async (ms) => {
        sleepCalls.push(ms);
        fakeNowMs += ms;
      },
    });

    await client.fetchJson('/basic/v2/first');
    fakeNowMs += 2_000; // only 2 seconds elapsed
    await client.fetchJson('/basic/v2/second');

    expect(sleepCalls).toHaveLength(1);
    expect(sleepCalls[0]).toBeGreaterThanOrEqual(MIN_TDX_REQUEST_INTERVAL_MS - 2_000);
    expect(sleepCalls[0]).toBe(13_000);
  });

  it('retries with exponential backoff and Retry-After on HTTP 429', async () => {
    let fakeNowMs = 5_000_000;
    const sleepCalls: number[] = [];
    let apiAttempt = 0;

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/token')) {
        return jsonResponse({ access_token: 'tok-429', expires_in: 14400 });
      }
      apiAttempt += 1;
      if (apiAttempt === 1) {
        return jsonResponse({ error: 'rate limit' }, 429, { 'Retry-After': '18' });
      }
      if (apiAttempt === 2) {
        return jsonResponse({ error: 'rate limit' }, 429);
      }
      return jsonResponse([{ ok: true }]);
    });

    const client = new TdxRateLimitedClient({
      clientId: 'id',
      clientSecret: 'secret',
      minIntervalMs: 15_000,
      baseBackoffMs: 15_000,
      maxRetries: 3,
      fetchFn: mockFetch as unknown as typeof fetch,
      nowFn: () => fakeNowMs,
      sleepFn: async (ms) => {
        sleepCalls.push(ms);
        fakeNowMs += ms;
      },
    });

    const res = await client.fetchJson<Array<{ ok: boolean }>>('/basic/v2/test');
    expect(res).toEqual([{ ok: true }]);
    expect(apiAttempt).toBe(3);
    // Attempt 1 backoff >= 18000ms (Retry-After), Attempt 2 >= 30000ms (15000 * 2^1)
    expect(sleepCalls[0]).toBeGreaterThanOrEqual(18_000);
    expect(sleepCalls.some((ms) => ms >= 30_000)).toBe(true);
  });

  it('throws TdxApiError after exhausting retries on persistent HTTP 429', async () => {
    let fakeNowMs = 1_000;
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/token')) {
        return jsonResponse({ access_token: 'tok-fail', expires_in: 14400 });
      }
      return jsonResponse({ error: 'too many requests' }, 429);
    });

    const client = new TdxRateLimitedClient({
      clientId: 'id',
      clientSecret: 'secret',
      maxRetries: 1,
      fetchFn: mockFetch as unknown as typeof fetch,
      nowFn: () => fakeNowMs,
      sleepFn: async (ms) => {
        fakeNowMs += ms;
      },
    });

    await expect(client.fetchJson('/basic/v2/limited')).rejects.toBeInstanceOf(
      TdxApiError
    );
  });
});

describe('TDX static sync, 5-region curated draft builder & holiday normalizer', () => {
  it('normalizes rail, air, and tourism payloads into schema-valid outputs', async () => {
    let fakeNowMs = 10_000;
    const tempDir = await mkdtemp(join(tmpdir(), 'tw-trip-sync-'));

    try {
      const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/token')) {
          return jsonResponse({ access_token: 'tok-sync', expires_in: 14400 });
        }
        if (url.includes('/THSR/')) {
          return jsonResponse([
            {
              GeneralTimetable: {
                GeneralTrainInfo: { TrainNo: '0803' },
                StopTimes: [
                  { StationName: { Zh_tw: '台北' }, DepartureTime: '07:00' },
                  { StationName: { Zh_tw: '左營' }, ArrivalTime: '09:15' },
                ],
              },
            },
          ]);
        }
        if (url.includes('/TRA/')) {
          return jsonResponse({
            TrainTimetables: [
              {
                TrainInfo: { TrainNo: '408', TrainTypeName: { Zh_tw: '太魯閣' } },
                StopTimes: [
                  { StationName: { Zh_tw: '台北' }, DepartureTime: '07:36' },
                  { StationName: { Zh_tw: '花蓮' }, ArrivalTime: '09:50' },
                ],
              },
            ],
          });
        }
        if (url.includes('/Air/')) {
          return jsonResponse([
            {
              AirlineID: 'B7',
              FlightNumber: '8605',
              DepartureAirportID: 'TSA',
              ArrivalAirportID: 'MZG',
              ScheduleDepartureTime: '08:40',
              ScheduleArrivalTime: '09:35',
            },
          ]);
        }
        if (url.includes('/Tourism/ScenicSpot')) {
          return jsonResponse([
            {
              ScenicSpotID: 'S1',
              ScenicSpotName: '奎壁山摩西分海',
              City: '澎湖縣',
              Position: { PositionLat: 23.5973, PositionLon: 119.6716 },
            },
          ]);
        }
        if (url.includes('/Tourism/Hotel')) {
          return jsonResponse([
            {
              HotelID: 'H1',
              HotelName: '台南巷弄合法旅宿',
              City: '臺南市',
              Position: { PositionLat: 22.993, PositionLon: 120.201 },
            },
          ]);
        }
        return jsonResponse([]);
      });

      const client = new TdxRateLimitedClient({
        clientId: 'id',
        clientSecret: 'secret',
        fetchFn: mockFetch as unknown as typeof fetch,
        nowFn: () => fakeNowMs,
        sleepFn: async (ms) => {
          fakeNowMs += ms;
        },
      });

      const result = await syncTdxStatic({ client, outputDir: tempDir });
      expect(result.rail.hsrLegs).toHaveLength(1);
      expect(result.rail.traLegs).toHaveLength(1);
      expect(result.air.flights).toHaveLength(1);
      expect(result.tourism.spots).toHaveLength(2);

      for (const leg of [
        ...result.rail.hsrLegs,
        ...result.rail.traLegs,
        ...result.air.flights,
      ]) {
        expect(TransportLegSchema.safeParse(leg).success).toBe(true);
      }
      for (const spot of result.tourism.spots) {
        expect(CuratedSpotSchema.safeParse(spot).success).toBe(true);
      }

      const draftsDir = join(tempDir, 'drafts');
      const drafts = await generateCuratedDraftFiles({
        inputPath: join(tempDir, 'tourism-v2-spots.json'),
        outputDir: draftsDir,
      });

      expect(Object.keys(drafts).sort()).toEqual([...LAUNCH_REGIONS].sort());
      expect(drafts.penghu.spots[0].closedDays).toEqual([]);
      expect(drafts.penghu.spots[0].isIndoor).toBe(false);
      expect(drafts.penghu.spots[0].tips).toBeTruthy();

      const writtenPenghu = JSON.parse(
        await readFile(join(draftsDir, 'penghu.draft.json'), 'utf-8')
      );
      expect(CuratedSpotSchema.safeParse(writtenPenghu.spots[0]).success).toBe(true);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('builds 5-region draft skeletons directly from raw TDX items', () => {
    const drafts = buildDraftSpotsByRegion([
      {
        ScenicSpotID: 'ph-1',
        ScenicSpotName: '二崁聚落',
        City: '澎湖縣',
        Position: { PositionLat: 23.609, PositionLon: 119.518 },
      },
      {
        ScenicSpotID: 'xlq-1',
        ScenicSpotName: '烏鬼洞',
        City: '屏東縣',
        Address: '屏東縣琉球鄉',
        Position: { PositionLat: 22.33, PositionLon: 120.36 },
      },
      {
        ScenicSpotID: 'tp-1',
        ScenicSpotName: '台北101觀景台',
        City: '臺北市',
        Position: { PositionLat: 25.0339, PositionLon: 121.5645 },
      },
      {
        ScenicSpotID: 'tn-1',
        ScenicSpotName: '億載金城',
        City: '臺南市',
        Position: { PositionLat: 22.988, PositionLon: 120.16 },
      },
      {
        ScenicSpotID: 'ht-1',
        ScenicSpotName: '伯朗大道',
        City: '臺東縣',
        Position: { PositionLat: 23.097, PositionLon: 121.219 },
      },
    ]);

    for (const region of LAUNCH_REGIONS) {
      expect(drafts[region].spots).toHaveLength(1);
      expect(
        CuratedSpotSchema.safeParse(drafts[region].spots[0]).success
      ).toBe(true);
    }
  });

  it('normalizes data.gov.tw calendar rows including make-up workdays', () => {
    const entries = normalizeHolidayRows({
      result: {
        records: [
          {
            西元日期: '20260101',
            星期: '四',
            是否放假: '2',
            備註: '中華民國開國紀念日',
          },
          {
            西元日期: '20250208',
            星期: '六',
            是否放假: '0',
            備註: '補行上班',
          },
        ],
      },
    });

    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      date: '2025-02-08',
      isHoliday: false,
      isMakeUpWorkday: true,
    });
    expect(entries[1]).toMatchObject({
      date: '2026-01-01',
      isHoliday: true,
      isMakeUpWorkday: false,
    });

    const dataset = buildHolidaysDataset(
      entries,
      'https://data.gov.tw/api/v2/rest/datastore/301000000A-000082-061'
    );
    expect(HolidaysDatasetSchema.safeParse(dataset).success).toBe(true);
  });

  it('normalizes empty or missing fields safely', () => {
    expect(normalizeHsrTimetableToLegs([])).toEqual([]);
    expect(normalizeTraTimetableToLegs([])).toEqual([]);
    expect(normalizeDomesticAirToLegs([])).toEqual([]);
  });
});
