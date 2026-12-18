import { describe, expect, it, vi } from 'vitest';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import { fetchAiSummary, parseNaturalQuery } from './index';

describe('services/ai-client Zod validation and safe fallback', () => {
  it('parses natural query cleanly when gateway returns valid JSON', async () => {
    const mockFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          parsed: {
            origin: 'taipei_keelung',
            destination: 'penghu',
            startDate: '2026-12-11',
            days: 3,
            budgetPerPersonTwd: 9500,
            lodgingTier: 'standard',
            roomCount: 2,
            group: {
              adult: 2,
              collegeStudent: 1,
              senior65Plus: 1,
              child3To12: 1,
              infantUnder3: 0,
              disabled: 0,
              disabledCompanion: 0,
              offshoreResidentCount: 0,
            },
            passes: null,
            preferredTransport: ['domestic_air'],
            pace: 'relaxed',
            avoidRainOutdoor: true,
          },
          missingFields: [],
        }),
        { status: 200 }
      );
    });

    const result = await parseNaturalQuery('台北出發澎湖三天兩夜', {
      timeoutMs: 1000,
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.data.parsed.destination).toBe('penghu');
      expect(result.data.missingFields).toEqual([]);
    }
  });

  it('fetches AI summary cleanly when gateway returns valid <=150-char summary', async () => {
    const mockFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          summary: '台北飛澎湖 3 天共 5 人，總計 NT$ 31,900，第 2 天浪高偏高備妥室內備案。',
          charCount: 39,
        }),
        { status: 200 }
      );
    });

    const result = await fetchAiSummary(mockPenghuTripPlan, {
      timeoutMs: 1000,
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.data.summary.length).toBeLessThanOrEqual(150);
    }
  });

  it('falls back safely on timeout without throwing', async () => {
    const neverEndingFetch = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        })
    );

    const parseRes = await parseNaturalQuery('我想去台南兩天', {
      timeoutMs: 15,
      fetchFn: neverEndingFetch as unknown as typeof fetch,
    });
    expect(parseRes.status).toBe('fallback');
    if (parseRes.status === 'fallback') {
      expect(parseRes.code).toBe('timeout');
      expect(parseRes.reason).toBeTruthy();
    }

    const summaryRes = await fetchAiSummary(mockPenghuTripPlan, {
      timeoutMs: 15,
      fetchFn: neverEndingFetch as unknown as typeof fetch,
    });
    expect(summaryRes.status).toBe('fallback');
    if (summaryRes.status === 'fallback') {
      expect(summaryRes.code).toBe('timeout');
    }
  });

  it('falls back safely on HTTP 429 queue full and network errors', async () => {
    const rateLimitedFetch = vi.fn(
      async () => new Response(JSON.stringify({ error: 'queue_full' }), { status: 429 })
    );

    const res429 = await parseNaturalQuery('我想去小琉球', {
      fetchFn: rateLimitedFetch as unknown as typeof fetch,
    });
    expect(res429.status).toBe('fallback');
    if (res429.status === 'fallback') {
      expect(res429.code).toBe('rate_limited');
    }

    const offlineFetch = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    });
    const resOffline = await fetchAiSummary(mockPenghuTripPlan, {
      fetchFn: offlineFetch as unknown as typeof fetch,
    });
    expect(resOffline.status).toBe('fallback');
    if (resOffline.status === 'fallback') {
      expect(resOffline.code).toBe('network_error');
    }
  });

  it('falls back safely when gateway returns invalid Zod schema or >150-char summary', async () => {
    const invalidZodParseFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          parsed: {
            destination: 'tokyo', // invalid RegionCode!
          },
          missingFields: ['origin'],
        }),
        { status: 200 }
      );
    });

    const parseRes = await parseNaturalQuery('去東京五天', {
      fetchFn: invalidZodParseFetch as unknown as typeof fetch,
    });
    expect(parseRes.status).toBe('fallback');
    if (parseRes.status === 'fallback') {
      expect(parseRes.code).toBe('zod_validation_failed');
    }

    const tooLongSummaryFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          summary: '字'.repeat(160),
          charCount: 160,
        }),
        { status: 200 }
      );
    });

    const summaryRes = await fetchAiSummary(mockPenghuTripPlan, {
      fetchFn: tooLongSummaryFetch as unknown as typeof fetch,
    });
    expect(summaryRes.status).toBe('fallback');
    if (summaryRes.status === 'fallback') {
      expect(summaryRes.code).toBe('zod_validation_failed');
    }
  });
});
