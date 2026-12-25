import type { UnresolvedSpotCostInput } from '../../engine/clarifier';
import type { BreakfastPick } from '../../engine/stay';
import type {
  BudgetTradeoffOption,
  BudgetTradeoffProposal,
  ClarificationQuestion,
  CuratedSpot,
  IdentityCounts,
  LodgingPlace,
  LodgingTier,
  OriginRegion,
  RegionCode,
  TransportPreference,
  TravelPassOwned,
  TripInput,
  TripPlanResult,
} from '../../schema/trip';

export interface AddStopCandidate {
  spot: CuratedSpot;
  /** 離當天最近景點的直線距離；當天沒有景點時不填 */
  nearestKm?: number;
  isClosed: boolean;
  /** 當天的營業時間；沒有資料時不填 */
  hours?: string;
}

/**
 * 預留串接 engine/mutations 的標準回呼介面。
 * 由 src/lib/engineAdapter.ts 呼叫 engine/ 確定性實作，
 * 測試時亦可傳入自訂 Spy 或假物件驗證事件流。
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
  addStop?: (plan: TripPlanResult, dayIndex: number, spotId: string) => TripPlanResult;
  findSpotsToAdd?: (
    plan: TripPlanResult,
    dayIndex: number,
    keyword: string
  ) => Promise<AddStopCandidate[]>;
  setStay?: (plan: TripPlanResult, dayIndex: number, place: LodgingPlace | null) => TripPlanResult;
  findBreakfast?: (plan: TripPlanResult, dayIndex: number) => Promise<BreakfastPick[]>;
  addBreakfast?: (plan: TripPlanResult, dayIndex: number, spot: CuratedSpot) => TripPlanResult;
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
  getClarificationQuestions?: (
    partialInput: Partial<TripInput>,
    options?: {
      unresolvedSpots?: UnresolvedSpotCostInput[];
      fallbackSpots?: CuratedSpot[];
      round?: number;
      baseDateStr?: string;
    }
  ) => ClarificationQuestion[];
  proposeBudgetTradeoffs?: (
    input: TripInput,
    mustVisitSpots?: CuratedSpot[],
    days?: TripPlanResult['days']
  ) => BudgetTradeoffProposal;
  applyBudgetTradeoff?: (
    plan: TripPlanResult,
    option: BudgetTradeoffOption
  ) => Promise<TripPlanResult> | TripPlanResult;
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
  /** 傳入網址 ? 以後的部分（含 #），相容舊的 ?share= 與新的 #trip= */
  loadSharedPlan: (locationSearch: string) => Promise<TripPlanResult | null>;
}

/**
 * 一步步自訂表單使用中的草稿狀態：未點選的欄位先維持 undefined 或空陣列，
 * 直到使用者親自選填後才以 TripInputSchema 驗證送出。
 */
export type TripDraftInput = Omit<
  TripInput,
  | 'origin'
  | 'destination'
  | 'budgetPerPersonTwd'
  | 'lodgingTier'
  | 'roomCount'
  | 'pace'
> & {
  origin?: OriginRegion;
  destination?: RegionCode;
  budgetPerPersonTwd?: number;
  lodgingTier?: LodgingTier;
  roomCount?: number;
  pace?: TripInput['pace'];
};
