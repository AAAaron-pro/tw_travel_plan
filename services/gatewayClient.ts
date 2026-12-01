/**
 * 自架推論主機閘道客戶端（10 秒逾時 / 429 / 離線時靜默降級回確定性模式）
 */
import { z } from 'zod';
import {
  LodgingTierSchema,
  OriginRegionSchema,
  RegionCodeSchema,
  TransportPreferenceSchema,
  TravelPassOwnedSchema,
  type TripInput,
  type TripPlanResult,
} from '../schema/trip';

const PartialGroupSchema = z.object({
  adult: z.number().int().min(0).default(1),
  collegeStudent: z.number().int().min(0).default(0),
  senior65Plus: z.number().int().min(0).default(0),
  child3To12: z.number().int().min(0).default(0),
  infantUnder3: z.number().int().min(0).default(0),
  disabledWithCompanion: z.number().int().min(0).default(0),
  offshoreResident: z.boolean().default(false),
});

const ParseInputResponseSchema = z.object({
  parsed: z.object({
    origin: OriginRegionSchema.nullable().optional(),
    destination: RegionCodeSchema.nullable().optional(),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    days: z.number().int().min(1).max(30).nullable().optional(),
    budgetPerPersonTwd: z.number().int().min(0).nullable().optional(),
    lodgingTier: LodgingTierSchema.nullable().optional(),
    roomCount: z.number().int().min(1).nullable().optional(),
    group: PartialGroupSchema.nullable().optional(),
    passes: TravelPassOwnedSchema.nullable().optional(),
    preferredTransport: z.array(TransportPreferenceSchema).nullable().optional(),
    pace: z.enum(['relaxed', 'balanced', 'packed']).nullable().optional(),
    avoidRainOutdoor: z.boolean().nullable().optional(),
  }),
  missingFields: z.array(z.string()),
});

const SummarizeResponseSchema = z.object({
  summary: z.string().min(1).max(150),
  charCount: z.number().int().min(1).max(150),
});

export type ParseTripResult = {
  ok: true;
  parsed: Partial<TripInput>;
  missingFields: string[];
} | {
  ok: false;
  fallbackReason: string;
};

export async function parseNaturalLanguageTrip(
  text: string,
  gatewayBaseUrl?: string,
  timeoutMs = 10000
): Promise<ParseTripResult> {
  if (!gatewayBaseUrl) {
    return { ok: false, fallbackReason: 'offline_mode' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${gatewayBaseUrl.replace(/\/$/, '')}/api/parse-input`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: controller.signal,
    });
    if (!res.ok) {
      return { ok: false, fallbackReason: `http_${res.status}` };
    }
    const json: unknown = await res.json();
    const validated = ParseInputResponseSchema.safeParse(json);
    if (!validated.success) {
      return { ok: false, fallbackReason: 'zod_validation_failed' };
    }
    const p = validated.data.parsed;
    const partial: Partial<TripInput> = {};
    if (p.origin) partial.origin = p.origin;
    if (p.destination) partial.destination = p.destination;
    if (p.startDate) partial.startDate = p.startDate;
    if (p.days) partial.days = p.days;
    if (p.budgetPerPersonTwd !== null && p.budgetPerPersonTwd !== undefined) {
      partial.budgetPerPersonTwd = p.budgetPerPersonTwd;
    }
    if (p.lodgingTier) partial.lodgingTier = p.lodgingTier;
    if (p.roomCount) partial.roomCount = p.roomCount;
    if (p.group) partial.group = p.group;
    if (p.passes) partial.passes = p.passes;
    if (p.preferredTransport && p.preferredTransport.length > 0) {
      partial.preferredTransport = p.preferredTransport;
    }
    if (p.pace) partial.pace = p.pace;
    if (p.avoidRainOutdoor !== null && p.avoidRainOutdoor !== undefined) {
      partial.avoidRainOutdoor = p.avoidRainOutdoor;
    }

    return {
      ok: true,
      parsed: partial,
      missingFields: validated.data.missingFields,
    };
  } catch {
    return { ok: false, fallbackReason: 'network_or_timeout' };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchAiSummarySafe(
  plan: TripPlanResult,
  gatewayBaseUrl?: string,
  timeoutMs = 10000
): Promise<{ summary?: string; modeUsed: 'ai_assisted' | 'rule_only' }> {
  if (!gatewayBaseUrl) {
    return { modeUsed: 'rule_only' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${gatewayBaseUrl.replace(/\/$/, '')}/api/summarize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: plan.input.origin,
        destination: plan.input.destination,
        startDate: plan.input.startDate,
        days: plan.input.days,
        budget: {
          originalTotalTwd: plan.budget.originalTotalTwd,
          discountedTotalTwd: plan.budget.discountedTotalTwd,
          savedTotalTwd: plan.budget.savedTotalTwd,
          transportTwd: plan.budget.transportTwd,
          lodgingTwd: plan.budget.lodgingTwd,
          activityAndFoodTwd: plan.budget.activityAndFoodTwd,
          isOverBudget: plan.budget.isOverBudget,
          weekdayShiftSavingHint: plan.budget.weekdayShiftSavingHint,
          perIdentitySplit: plan.budget.perIdentitySplit.map((s) => ({
            identity: s.identity,
            count: s.count,
            totalPerPersonTwd: s.totalPerPersonTwd,
            appliedDiscounts: s.appliedDiscounts,
          })),
        },
        reviewWarnings: plan.reviewWarnings,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      return { modeUsed: 'rule_only' };
    }
    const json: unknown = await res.json();
    const validated = SummarizeResponseSchema.safeParse(json);
    if (!validated.success) {
      return { modeUsed: 'rule_only' };
    }
    return {
      summary: validated.data.summary,
      modeUsed: 'ai_assisted',
    };
  } catch {
    return { modeUsed: 'rule_only' };
  } finally {
    clearTimeout(timer);
  }
}
