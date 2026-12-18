import { z } from 'zod';
import {
  LodgingTierSchema,
  OriginRegionSchema,
  RegionCodeSchema,
  TransportPreferenceSchema,
} from '../../schema/trip';
import type { GatewayClient, GatewayParseResult } from '../types/mutations';

const ParsedGroupPartialSchema = z
  .object({
    adult: z.number().int().min(0).optional(),
    collegeStudent: z.number().int().min(0).optional(),
    senior65Plus: z.number().int().min(0).optional(),
    child3To12: z.number().int().min(0).optional(),
    infantUnder3: z.number().int().min(0).optional(),
    disabled: z.number().int().min(0).optional(),
    disabledCompanion: z.number().int().min(0).optional(),
    offshoreResidentCount: z.number().int().min(0).optional(),
  })
  .partial();

const ParsedPassesPartialSchema = z
  .object({
    seniorCardCounty: z.string().nullable().optional(),
    tpassRegion: z.enum(['north', 'central', 'south', 'east', 'none']).nullable().optional(),
  })
  .partial();

const GatewayParseResponseSchema = z.object({
  parsed: z.object({
    origin: OriginRegionSchema.nullable().optional(),
    destination: RegionCodeSchema.nullable().optional(),
    startDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
    days: z.number().int().min(1).max(30).nullable().optional(),
    budgetPerPersonTwd: z.number().int().min(0).nullable().optional(),
    lodgingTier: LodgingTierSchema.nullable().optional(),
    roomCount: z.number().int().min(1).nullable().optional(),
    group: ParsedGroupPartialSchema.nullable().optional(),
    passes: ParsedPassesPartialSchema.nullable().optional(),
    preferredTransport: z.array(TransportPreferenceSchema).nullable().optional(),
    pace: z.enum(['relaxed', 'balanced', 'packed']).nullable().optional(),
    avoidRainOutdoor: z.boolean().nullable().optional(),
  }),
  missingFields: z.array(z.string()),
});

const GATEWAY_TIMEOUT_MS = 10_000;

export function createGatewayClient(baseUrl?: string): GatewayClient {
  const rawBase =
    baseUrl ??
    (typeof import.meta !== 'undefined' && import.meta.env?.VITE_GATEWAY_URL
      ? String(import.meta.env.VITE_GATEWAY_URL)
      : 'http://127.0.0.1:8000');
  const normalizedBase = rawBase.replace(/\/+$/, '');

  return {
    async parseInput(text: string): Promise<GatewayParseResult> {
      const trimmed = text.trim();
      if (!trimmed) {
        return {
          ok: false,
          degradedReason: 'invalid_response',
          gentleMessage: '可以先輸入像是「下週五從台北帶爸媽去澎湖玩三天」，或直接點下面表單也很快！',
        };
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), GATEWAY_TIMEOUT_MS);

      try {
        const response = await fetch(`${normalizedBase}/api/parse-input`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: trimmed }),
          signal: controller.signal,
        });

        if (response.status === 429) {
          return {
            ok: false,
            degradedReason: 'queue_full',
            gentleMessage: '目前主機排隊的人比較多，直接點下面表單也很快，優惠跟班表一樣會幫你算好！',
          };
        }

        if (!response.ok) {
          return {
            ok: false,
            degradedReason: 'invalid_response',
            gentleMessage: '目前直接點下面表單也很快，選好條件一樣能馬上算出團體優惠與路線。',
          };
        }

        const json: unknown = await response.json();
        const validated = GatewayParseResponseSchema.safeParse(json);
        if (!validated.success) {
          return {
            ok: false,
            degradedReason: 'invalid_response',
            gentleMessage: '目前直接點下面表單也很快，選幾個按鈕就能完成設定。',
          };
        }

        const rawPasses = validated.data.parsed.passes;
        const cleanPasses = rawPasses
          ? {
              seniorCardCounty: rawPasses.seniorCardCounty ?? undefined,
              tpassRegion: rawPasses.tpassRegion ?? undefined,
            }
          : null;

        return {
          ok: true,
          parsed: {
            ...validated.data.parsed,
            passes: cleanPasses,
          },
          missingFields: validated.data.missingFields,
        };
      } catch (err) {
        const isAbort =
          err instanceof DOMException && err.name === 'AbortError';
        return {
          ok: false,
          degradedReason: isAbort ? 'timeout' : 'offline',
          gentleMessage: isAbort
            ? '主機回應稍微久了一點，目前直接點下面表單也很快！'
            : '目前主機休息中或處於離線環境，直接點下面表單也很快，排程與優惠精算完全不受影響。',
        };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export const defaultGatewayClient: GatewayClient = createGatewayClient();
