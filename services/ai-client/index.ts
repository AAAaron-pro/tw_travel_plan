import { z } from 'zod';
import {
  LodgingTierSchema,
  OriginRegionSchema,
  RegionCodeSchema,
  TransportPreferenceSchema,
  type TripPlanResult,
} from '../../schema/trip';

export const DEFAULT_AI_TIMEOUT_MS = 10_000;
export const DEFAULT_AI_GATEWAY_BASE_URL = 'http://127.0.0.1:8000';

export const ParsedIdentityCountsSchema = z.object({
  adult: z.number().int().min(0).default(0),
  collegeStudent: z.number().int().min(0).default(0),
  senior65Plus: z.number().int().min(0).default(0),
  child3To12: z.number().int().min(0).default(0),
  infantUnder3: z.number().int().min(0).default(0),
  disabled: z.number().int().min(0).default(0),
  disabledCompanion: z.number().int().min(0).default(0),
  offshoreResidentCount: z.number().int().min(0).default(0),
});

export const ParsedTravelPassOwnedSchema = z.object({
  seniorCardCounty: z.string().min(1).nullable().optional(),
  tpassRegion: z
    .enum(['north', 'central', 'south', 'east', 'none'])
    .nullable()
    .optional(),
});

const DATE_YYYY_MM_DD_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidCalendarDate(value: string): boolean {
  if (!DATE_YYYY_MM_DD_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d));
  return (
    utc.getUTCFullYear() === y &&
    utc.getUTCMonth() === m - 1 &&
    utc.getUTCDate() === d
  );
}

export const ParsedTripInputSchema = z.object({
  origin: OriginRegionSchema.nullable().optional(),
  destination: RegionCodeSchema.nullable().optional(),
  startDate: z
    .string()
    .regex(DATE_YYYY_MM_DD_RE)
    .refine(isValidCalendarDate, '出發日期須為有效日曆日期')
    .nullable()
    .optional(),
  days: z.number().int().min(1).max(30).nullable().optional(),
  budgetPerPersonTwd: z.number().min(0).nullable().optional(),
  lodgingTier: LodgingTierSchema.nullable().optional(),
  roomCount: z.number().int().min(1).nullable().optional(),
  group: ParsedIdentityCountsSchema.nullable().optional(),
  passes: ParsedTravelPassOwnedSchema.nullable().optional(),
  preferredTransport: z.array(TransportPreferenceSchema).nullable().optional(),
  pace: z.enum(['relaxed', 'balanced', 'packed']).nullable().optional(),
  avoidRainOutdoor: z.boolean().nullable().optional(),
});

export const ParseInputResponseSchema = z.object({
  parsed: ParsedTripInputSchema,
  missingFields: z.array(z.string()),
});

export type ParseInputData = z.infer<typeof ParseInputResponseSchema>;

export const SummarizeResponseSchema = z.object({
  summary: z.string().min(1).max(150),
  charCount: z.number().int().min(1).max(150),
});

export type SummarizeData = z.infer<typeof SummarizeResponseSchema>;

export type AiFallbackCode =
  | 'empty_input'
  | 'timeout'
  | 'rate_limited'
  | 'network_error'
  | 'http_error'
  | 'invalid_json'
  | 'zod_validation_failed';

export type AiClientResult<T> =
  | {
      status: 'ok';
      data: T;
    }
  | {
      status: 'fallback';
      reason: string;
      code: AiFallbackCode;
    };

export interface AiClientOptions {
  timeoutMs?: number;
  baseUrl?: string;
  fetchFn?: typeof fetch;
}

function normalizeClientOptions(
  timeoutMsOrOptions?: number | AiClientOptions
): Required<AiClientOptions> {
  if (typeof timeoutMsOrOptions === 'number') {
    return {
      timeoutMs: timeoutMsOrOptions,
      baseUrl: DEFAULT_AI_GATEWAY_BASE_URL,
      fetchFn: fetch,
    };
  }
  return {
    timeoutMs: timeoutMsOrOptions?.timeoutMs ?? DEFAULT_AI_TIMEOUT_MS,
    baseUrl: (
      timeoutMsOrOptions?.baseUrl ?? DEFAULT_AI_GATEWAY_BASE_URL
    ).replace(/\/+$/, ''),
    fetchFn: timeoutMsOrOptions?.fetchFn ?? fetch,
  };
}

async function postJsonWithZodFallback<T>(options: {
  endpoint: string;
  payload: unknown;
  schema: z.ZodType<T>;
  timeoutMs: number;
  fetchFn: typeof fetch;
}): Promise<AiClientResult<T>> {
  const { endpoint, payload, schema, timeoutMs, fetchFn } = options;
  const controller = new AbortController();
  const safeTimeout = Math.max(1, timeoutMs);

  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const fetchPromise = fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        const err = new Error('AI gateway request timed out');
        err.name = 'AbortError';
        reject(err);
      }, safeTimeout);
    });

    const response = await Promise.race([fetchPromise, timeoutPromise]);

    if (response.status === 429) {
      return {
        status: 'fallback',
        code: 'rate_limited',
        reason: '主機目前排隊人數已滿 (HTTP 429)，已自動切換為規則引擎與純表單流程。',
      };
    }

    if (!response.ok) {
      return {
        status: 'fallback',
        code: 'http_error',
        reason: `主機推論服務回應異常 (HTTP ${response.status})，已自動切換為規則引擎。`,
      };
    }

    let rawJson: unknown;
    try {
      rawJson = await response.json();
    } catch {
      return {
        status: 'fallback',
        code: 'invalid_json',
        reason: '主機回傳內容不是合法的 JSON，已自動切換為規則引擎。',
      };
    }

    const parsed = schema.safeParse(rawJson);
    if (!parsed.success) {
      return {
        status: 'fallback',
        code: 'zod_validation_failed',
        reason: '主機回傳欄位未通過 Zod 格式驗證，已自動切換為規則引擎。',
      };
    }

    return {
      status: 'ok',
      data: parsed.data,
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return {
        status: 'fallback',
        code: 'timeout',
        reason: `主機連線超過 ${safeTimeout}ms 逾時，已自動切換為規則引擎。`,
      };
    }
    return {
      status: 'fallback',
      code: 'network_error',
      reason: '主機目前離線或無法連線，已自動切換為規則引擎。',
    };
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

/**
 * Sends natural-language trip requirements to the self-hosted gateway (`/api/parse-input`),
 * validates against Zod, and safely degrades to `{ status: 'fallback', reason }` on error.
 */
export async function parseNaturalQuery(
  text: string,
  timeoutMsOrOptions: number | AiClientOptions = DEFAULT_AI_TIMEOUT_MS
): Promise<AiClientResult<ParseInputData>> {
  const trimmed = text.trim();
  if (!trimmed) {
    return {
      status: 'fallback',
      code: 'empty_input',
      reason: '輸入內容為空白，請直接填寫表單條件。',
    };
  }

  const opts = normalizeClientOptions(timeoutMsOrOptions);
  return postJsonWithZodFallback({
    endpoint: `${opts.baseUrl}/api/parse-input`,
    payload: { text: trimmed.slice(0, 500) },
    schema: ParseInputResponseSchema,
    timeoutMs: opts.timeoutMs,
    fetchFn: opts.fetchFn,
  });
}

/**
 * Builds the deterministic SummarizeRequest payload from a TripPlanResult
 * matching gateway/main.py's Pydantic model.
 */
export function buildSummarizeRequestPayload(result: TripPlanResult) {
  return {
    origin: result.input.origin,
    destination: result.input.destination,
    startDate: result.input.startDate,
    days: result.input.days,
    budget: {
      originalTotalTwd: result.budget.originalTotalTwd,
      discountedTotalTwd: result.budget.discountedTotalTwd,
      savedTotalTwd: result.budget.savedTotalTwd,
      transportTwd: result.budget.transportTwd,
      lodgingTwd: result.budget.lodgingTwd,
      activityAndFoodTwd: result.budget.activityAndFoodTwd,
      isOverBudget: result.budget.isOverBudget,
      weekdayShiftSavingHint: result.budget.weekdayShiftSavingHint ?? null,
      perIdentitySplit: result.budget.perIdentitySplit.map((item) => ({
        identity: item.identity,
        count: item.count,
        totalPerPersonTwd: item.totalPerPersonTwd,
        appliedDiscounts: item.appliedDiscounts,
      })),
    },
    reviewWarnings: result.reviewWarnings.map((w) => ({
      severity: w.severity,
      code: w.code,
      message: w.message,
      dayIndex: w.dayIndex ?? null,
    })),
  };
}

/**
 * Requests a <=150-char plain-language summary of deterministic TripPlanResult numbers
 * from the self-hosted gateway (`/api/summarize`), with Zod validation & silent fallback.
 */
export async function fetchAiSummary(
  result: TripPlanResult,
  timeoutMsOrOptions: number | AiClientOptions = DEFAULT_AI_TIMEOUT_MS
): Promise<AiClientResult<SummarizeData>> {
  const opts = normalizeClientOptions(timeoutMsOrOptions);
  const payload = buildSummarizeRequestPayload(result);

  return postJsonWithZodFallback({
    endpoint: `${opts.baseUrl}/api/summarize`,
    payload,
    schema: SummarizeResponseSchema,
    timeoutMs: opts.timeoutMs,
    fetchFn: opts.fetchFn,
  });
}
