import type {
  IdentityCounts,
  LodgingTier,
  OriginRegion,
  RegionCode,
  TransportPreference,
  TravelPassOwned,
  TripInput,
  TripPlanResult,
} from '../../schema/trip';

/**
 * 預留串接 engine/mutations 的標準回呼介面。
 * 開發初期由 src/lib/mockMutations.ts 提供確定性實作，
 * 等優惠精算師與路線情報員合併後可直接注入真實引擎函式。
 */
export interface TripMutationHandlers {
  generatePlan: (
    input: TripInput,
    options?: { modeUsed?: 'ai_assisted' | 'rule_only' }
  ) => Promise<TripPlanResult> | TripPlanResult;
  replaceStop: (
    plan: TripPlanResult,
    dayIndex: number,
    stopId: string
  ) => TripPlanResult;
  moveStop: (
    plan: TripPlanResult,
    dayIndex: number,
    stopId: string,
    direction: 'up' | 'down'
  ) => TripPlanResult;
  removeStop: (
    plan: TripPlanResult,
    dayIndex: number,
    stopId: string
  ) => TripPlanResult;
  toggleStopRainBackup: (
    plan: TripPlanResult,
    dayIndex: number,
    stopId: string
  ) => TripPlanResult;
  toggleDayRainBackup: (
    plan: TripPlanResult,
    dayIndex: number,
    enableBackup: boolean
  ) => TripPlanResult;
  applyWeekdayShift: (
    plan: TripPlanResult,
    suggestedStartDate: string
  ) => TripPlanResult;
}

export interface ParsedPartialTripInput {
  origin?: OriginRegion | null;
  destination?: RegionCode | null;
  startDate?: string | null;
  days?: number | null;
  budgetPerPersonTwd?: number | null;
  lodgingTier?: LodgingTier | null;
  roomCount?: number | null;
  group?: Partial<IdentityCounts> | null;
  passes?: Partial<TravelPassOwned> | null;
  preferredTransport?: TransportPreference[] | null;
  pace?: TripInput['pace'] | null;
  avoidRainOutdoor?: boolean | null;
}

export type GatewayParseResult =
  | {
      ok: true;
      parsed: ParsedPartialTripInput;
      missingFields: string[];
    }
  | {
      ok: false;
      degradedReason: 'offline' | 'timeout' | 'queue_full' | 'invalid_response';
      gentleMessage: string;
    };

export interface GatewayClient {
  parseInput: (text: string) => Promise<GatewayParseResult>;
}

export interface ShareResult {
  shareUrl: string;
  storageMode: 'firestore' | 'url_snapshot';
}

export interface ShareClient {
  createReadOnlyShare: (plan: TripPlanResult) => Promise<ShareResult>;
  loadSharedPlan: (locationSearch: string) => Promise<TripPlanResult | null>;
}
