import { onRequest } from '../../functions/api/weather';
import { describe, expect, it, vi } from 'vitest';
import {
  AIR_KV_TTL_SECONDS,
  createWorkerHandler,
  MARINE_KV_TTL_SECONDS,
  RAIL_LIVE_KV_TTL_SECONDS,
  TDX_TOKEN_KV_KEY,
  TDX_TOKEN_TTL_SECONDS,
  WEATHER_KV_TTL_SECONDS,
} from './index';
import {
  evaluateSeaRiskLevel,
  parseCwaWaveHeightMeters,
  parseCwaWindBeaufort,
} from './sea-risk';
import type { KVNamespace, KVNamespacePutOptions, ProxyWorkerEnv } from './types';

// 第一個時段已經過去，要讀第二個
const seaArea = (name: string, wave: string, wind: string) => {
  const slots = (key: string, value: string) => ({
    Time: [
      { EndTime: '2020-01-01T00:00:00+08:00', ElementValue: { [key]: '9' } },
      { EndTime: '2099-01-01T00:00:00+08:00', ElementValue: { [key]: value } },
    ],
  });
  return {
    LocationName: name,
    WeatherElement: [slots('WaveHeightDescription', wave), slots('BeaufortScaleDescription', wind)],
  };
};

function createMockKv(): {
  kv: KVNamespace;
  store: Map<string, { value: string; options?: KVNamespacePutOptions }>;
} {
  const store = new Map<string, { value: string; options?: KVNamespacePutOptions }>();
  const kv: KVNamespace = {
    async get(key: string, type?: 'text' | 'json') {
      const entry = store.get(key);
      if (!entry) return null;
      if (type === 'json') {
        return JSON.parse(entry.value);
      }
      return entry.value;
    },
    async put(key: string, value: string, options?: KVNamespacePutOptions) {
      store.set(key, { value, options });
    },
    async delete(key: string) {
      store.delete(key);
    },
  };
  return { kv, store };
}

function createTestEnv(kv: KVNamespace): ProxyWorkerEnv {
  return {
    CACHE_KV: kv,
    TDX_CLIENT_ID: 'secret-client-id',
    TDX_CLIENT_SECRET: 'secret-client-value',
    CWA_API_KEY: 'secret-cwa-key',
    ALLOWED_ORIGINS: 'https://taiwan-trip-planner.github.io,https://aaaaron-pro.github.io',
  };
}

describe('Cloudflare Proxy Worker + KV caching & SeaRiskLevel', () => {
  it('stores TDX OAuth token in KV (4h TTL) and reuses it across fresh worker instances without calling TDX auth again', async () => {
    const { kv, store } = createMockKv();
    const env = createTestEnv(kv);

    let tokenCalls = 0;
    let marineCalls = 0;

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/openid-connect/token')) {
        tokenCalls += 1;
        return new Response(
          JSON.stringify({ access_token: 'kv-token-abc', expires_in: 86400 }),
          { status: 200 }
        );
      }
      if (url.includes('/Marine/')) {
        marineCalls += 1;
        return new Response(JSON.stringify([{ RouteName: '東港-小琉球' }]), {
          status: 200,
        });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    // Instance 1: cold KV -> fetches token (TTL 14400) + marine (TTL 900)
    const worker1 = createWorkerHandler(mockFetch as unknown as typeof fetch);
    const res1 = await worker1.fetch(
      new Request('https://worker.example/api/marine?region=xiaoliuqiu', {
        headers: { Origin: 'https://taiwan-trip-planner.github.io' },
      }),
      env
    );
    expect(res1.status).toBe(200);
    expect(tokenCalls).toBe(1);
    expect(marineCalls).toBe(1);
    expect(store.get(TDX_TOKEN_KV_KEY)?.options?.expirationTtl).toBe(
      TDX_TOKEN_TTL_SECONDS
    );
    expect(store.get('tdx:marine:xiaoliuqiu')?.options?.expirationTtl).toBe(
      MARINE_KV_TTL_SECONDS
    );

    // Instance 2 (brand new worker instance, zero shared memory):
    // 1) Same marine key hits KV without calling TDX marine OR TDX token
    const worker2 = createWorkerHandler(mockFetch as unknown as typeof fetch);
    const res2 = await worker2.fetch(
      new Request('https://worker.example/api/marine?region=xiaoliuqiu', {
        headers: { Origin: 'https://taiwan-trip-planner.github.io' },
      }),
      env
    );
    expect(res2.status).toBe(200);
    const body2 = (await res2.json()) as { source: string };
    expect(body2.source).toBe('cache');
    expect(tokenCalls).toBe(1);
    expect(marineCalls).toBe(1);

    // 2) Different endpoint (/api/air) still reuses KV token without re-authenticating
    const resAir = await worker2.fetch(
      new Request('https://worker.example/api/air?airport=MZG', {
        headers: { Origin: 'https://taiwan-trip-planner.github.io' },
      }),
      env
    );
    expect(resAir.status).toBe(200);
    expect(tokenCalls).toBe(1);
    expect(store.get('tdx:air:MZG')?.options?.expirationTtl).toBe(AIR_KV_TTL_SECONDS);

    // 3) Rail live caches for 10 minutes (600s) and reuses KV token
    const resRail = await worker2.fetch(
      new Request('https://worker.example/api/rail-live?mode=hsr&station=1000', {
        headers: { Origin: 'https://taiwan-trip-planner.github.io' },
      }),
      env
    );
    expect(resRail.status).toBe(200);
    expect(tokenCalls).toBe(1);
    expect(store.get('tdx:rail:hsr:1000')?.options?.expirationTtl).toBe(
      RAIL_LIVE_KV_TTL_SECONDS
    );
  });

  it('integrates CWA weather/tide/wave into SeaRiskLevel and caches for 3 hours', async () => {
    const { kv, store } = createMockKv();
    const env = createTestEnv(kv);
    let cwaCalls = 0;

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      cwaCalls += 1;
      if (url.includes('F-C0032-001')) {
        return new Response(
          JSON.stringify({
            records: {
              location: [
                {
                  locationName: '澎湖縣',
                  weatherElement: [
                    { elementName: 'Wx', time: [{ parameter: { parameterName: '多雲時陰' } }] },
                    { elementName: 'MinT', time: [{ parameter: { parameterName: '19' } }] },
                    { elementName: 'MaxT', time: [{ parameter: { parameterName: '24' } }] },
                    { elementName: 'PoP', time: [{ parameter: { parameterName: '30' } }] },
                  ],
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes('F-A0021-001')) {
        return new Response(
          JSON.stringify({
            records: {
              TideForecasts: [
                {
                  Location: {
                    LocationName: '澎湖縣馬公',
                    TimePeriods: {
                      Daily: [
                        {
                          Time: [{ Tide: '滿潮', DateTime: '2026-12-01T10:30:00+08:00' }],
                        },
                      ],
                    },
                  },
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes('F-A0012-001')) {
        return new Response(
          JSON.stringify({
            cwaopendata: {
              Dataset: {
                Locations: {
                  Location: [
                    seaArea('釣魚台海面', '5至6公尺', '8至9陣風11級'),
                    seaArea('澎湖海面', '1轉2公尺', '5至6陣風8級'),
                  ],
                },
              },
            },
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    });

    const worker = createWorkerHandler(mockFetch as unknown as typeof fetch);
    const res1 = await worker.fetch(
      new Request('https://worker.example/api/weather?region=penghu', {
        headers: { Origin: 'https://aaaaron-pro.github.io' },
      }),
      env
    );
    expect(res1.status).toBe(200);
    const data1 = (await res1.json()) as {
      source: string;
      seaRisk: { level: string; waveHeightM?: number; windBeaufort?: number };
      tideSummary?: string;
    };
    expect(data1.source).toBe('cwa_live');
    expect(data1.seaRisk.level).toBe('amber');
    expect(data1.seaRisk).toMatchObject({ waveHeightM: 2, windBeaufort: 6 });
    expect(data1.tideSummary).toContain('滿潮');
    expect(cwaCalls).toBe(3);
    expect(store.get('cwa:weather:penghu')?.options?.expirationTtl).toBe(
      WEATHER_KV_TTL_SECONDS
    );

    // Second request hits KV cache; zero upstream CWA calls
    const res2 = await worker.fetch(
      new Request('https://worker.example/api/weather?region=penghu', {
        headers: { Origin: 'https://aaaaron-pro.github.io' },
      }),
      env
    );
    const data2 = (await res2.json()) as { source: string };
    expect(data2.source).toBe('cache');
    expect(cwaCalls).toBe(3);
  });

  it('縣市對不上就回錯誤，不拿別的縣市或假天氣頂替', async () => {
    const { kv, store } = createMockKv();
    const mockFetch = vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes('F-C0032-001')
        ? new Response(JSON.stringify({ records: { location: [{ locationName: '臺北市', weatherElement: [{ elementName: 'Wx', time: [{ parameter: { parameterName: '晴' } }] }] }] } }))
        : new Response('{}')
    );
    const worker = createWorkerHandler(mockFetch as unknown as typeof fetch);
    const res = await worker.fetch(
      new Request('https://worker.example/api/weather?region=penghu'),
      createTestEnv(kv)
    );
    expect(res.status).toBe(502);
    expect(store.has('cwa:weather:penghu')).toBe(false);
  });

  it('enforces route-specific SeaRiskLevel thresholds and CWA wave parsers', () => {
    expect(parseCwaWaveHeightMeters('1至1.8公尺')).toBe(1.8);
    expect(parseCwaWindBeaufort('6至7級')).toBe(7);
    expect(parseCwaWindBeaufort('4級陣風6級以下晚轉4至5陣風7級')).toBe(5);
    expect(parseCwaWindBeaufort('6至7雷雨區陣風10級')).toBe(7);

    // Xiaoliuqiu is stricter than Matsu at 1.9m
    expect(
      evaluateSeaRiskLevel({ region: 'xiaoliuqiu', waveHeightM: 1.9, windBeaufort: 5 })
        .level
    ).toBe('amber');
    expect(
      evaluateSeaRiskLevel({ region: 'xiaoliuqiu', waveHeightM: 2.1, windBeaufort: 5 })
        .level
    ).toBe('orange');
    const penghu = (waveHeightM: number, windBeaufort = 5) =>
      evaluateSeaRiskLevel({ region: 'penghu', waveHeightM, windBeaufort });
    expect([2.4, 2.5, 3.4, 3.5].map((wave) => penghu(wave).level)).toEqual([
      'amber',
      'orange',
      'orange',
      'red',
    ]);
    expect(penghu(3, 8).level).toBe('red');
    expect(penghu(3).warning).toContain('部分船班可能停開');
    expect(
      evaluateSeaRiskLevel({ region: 'matsu', waveHeightM: 1.7, windBeaufort: 5 }).level
    ).toBe('green');
    expect(
      evaluateSeaRiskLevel({ region: 'penghu', waveHeightM: 1.0, isPortClosed: true })
        .level
    ).toBe('red');
  });

  it('enforces strict GitHub Pages CORS and hides secrets in errors', async () => {
    const { kv } = createMockKv();
    const env = createTestEnv(kv);

    const failingFetch = vi.fn(async () => {
      throw new Error(`leak check ${env.TDX_CLIENT_SECRET} ${env.CWA_API_KEY}`);
    });
    const worker = createWorkerHandler(failingFetch as unknown as typeof fetch);

    // Disallowed origin -> 403 without wildcard
    const forbiddenRes = await worker.fetch(
      new Request('https://worker.example/api/health', {
        headers: { Origin: 'https://evil.example.com' },
      }),
      env
    );
    expect(forbiddenRes.status).toBe(403);
    expect(forbiddenRes.headers.get('Access-Control-Allow-Origin')).toBeNull();

    // Allowed origin preflight -> 204
    const preflightRes = await worker.fetch(
      new Request('https://worker.example/api/weather?region=penghu', {
        method: 'OPTIONS',
        headers: { Origin: 'https://taiwan-trip-planner.github.io' },
      }),
      env
    );
    expect(preflightRes.status).toBe(204);
    expect(preflightRes.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://taiwan-trip-planner.github.io'
    );

    // Upstream failure must not leak secret keys
    const errRes = await worker.fetch(
      new Request('https://worker.example/api/air?airport=MZG', {
        headers: { Origin: 'https://taiwan-trip-planner.github.io' },
      }),
      env
    );
    expect(errRes.status).toBe(502);
    const errText = await errRes.text();
    expect(errText).not.toContain(env.TDX_CLIENT_SECRET);
    expect(errText).not.toContain(env.CWA_API_KEY);
  });

  it('網站自己的 /api/weather：同站請求沒有 Origin 也能用，別的網站拿不到', async () => {
    const { kv } = createMockKv();
    await kv.put('cwa:weather:tainan', JSON.stringify({ region: 'tainan', townshipSummary: '多雲' }));
    const env = { ...createTestEnv(kv), ALLOWED_ORIGINS: undefined };
    const ask = (headers?: HeadersInit) =>
      onRequest({
        request: new Request('https://tw-travel-plan.pages.dev/api/weather?region=tainan', { headers }),
        env,
      });

    const sameSite = await ask();
    expect(sameSite.status).toBe(200);
    expect(await sameSite.json()).toMatchObject({ townshipSummary: '多雲', source: 'cache' });
    expect((await ask({ Origin: 'https://evil.example.com' })).status).toBe(403);
  });

  it('rejects non-whitelisted airport and rail station codes with HTTP 400', async () => {
    const { kv } = createMockKv();
    const env = createTestEnv(kv);
    const mockFetch = vi.fn(async () => new Response('[]', { status: 200 }));
    const worker = createWorkerHandler(mockFetch as unknown as typeof fetch);

    const badAirport = await worker.fetch(
      new Request('https://worker.example/api/air?airport=NRT', {
        headers: { Origin: 'https://aaaaron-pro.github.io' },
      }),
      env
    );
    expect(badAirport.status).toBe(400);

    const badHsrStation = await worker.fetch(
      new Request('https://worker.example/api/rail-live?mode=hsr&station=9999', {
        headers: { Origin: 'https://aaaaron-pro.github.io' },
      }),
      env
    );
    expect(badHsrStation.status).toBe(400);

    const badTraStation = await worker.fetch(
      new Request('https://worker.example/api/rail-live?mode=tra&station=9999', {
        headers: { Origin: 'https://aaaaron-pro.github.io' },
      }),
      env
    );
    expect(badTraStation.status).toBe(400);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('returns region-filtered static ferry-fallback when /api/marine cannot find live TDX data', async () => {
    const { kv } = createMockKv();
    const env = createTestEnv(kv);

    const failingMarineFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/openid-connect/token')) {
        return new Response(
          JSON.stringify({ access_token: 'tok-marine', expires_in: 14400 }),
          { status: 200 }
        );
      }
      return new Response('not found', { status: 404 });
    });

    const worker = createWorkerHandler(failingMarineFetch as unknown as typeof fetch);
    const res = await worker.fetch(
      new Request('https://worker.example/api/marine?region=xiaoliuqiu', {
        headers: { Origin: 'https://aaaaron-pro.github.io' },
      }),
      env
    );
    expect(res.status).toBe(200);
    const payload = (await res.json()) as {
      region: string;
      source: string;
      data: Array<{ region: string; sourceUrl: string }>;
    };
    expect(payload.region).toBe('xiaoliuqiu');
    expect(payload.source).toBe('ferry_fallback');
    expect(payload.data.length).toBeGreaterThan(0);
    expect(payload.data.every((r) => r.region === 'xiaoliuqiu')).toBe(true);
    expect(payload.data.every((r) => r.sourceUrl.startsWith('https://'))).toBe(true);
  });
});
