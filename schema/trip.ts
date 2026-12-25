import { z } from 'zod';

// ============================================================================
// 1. Input Contract Types & Zod Schemas
// ============================================================================

export const OriginRegionSchema = z.enum([
  'taipei_keelung',
  'taoyuan_hsinchu_miaoli',
  'taichung_changhua_nantou',
  'chiayi_yunlin',
  'tainan',
  'kaohsiung',
  'pingtung',
  'yilan_hualien_taitung',
]);
export type OriginRegion = z.infer<typeof OriginRegionSchema>;

export const RegionCodeSchema = z.enum([
  'penghu',
  'xiaoliuqiu',
  'taipei',
  'new_taipei',
  'keelung',
  'taoyuan',
  'hsinchu',
  'miaoli',
  'taichung',
  'changhua',
  'nantou',
  'yunlin',
  'chiayi',
  'tainan',
  'kaohsiung',
  'pingtung',
  'yilan',
  'hualien_taitung',
  'kinmen',
  'matsu',
  'green_island',
  'orchid_island',
  'other_tw',
]);
export type RegionCode = z.infer<typeof RegionCodeSchema>;

export const IdentityKeySchema = z.enum([
  'adult',
  'collegeStudent',
  'senior65Plus',
  'child3To12',
  'infantUnder3',
  'disabled',
  'disabledCompanion',
]);
export type IdentityKey = z.infer<typeof IdentityKeySchema>;

// 每個欄位都是「人頭數」：身障者與陪伴者分開算，離島居民可以只有部分團員
export const IdentityCountsSchema = z
  .object({
    adult: z.number().int().min(0),
    collegeStudent: z.number().int().min(0),
    senior65Plus: z.number().int().min(0),
    child3To12: z.number().int().min(0),
    infantUnder3: z.number().int().min(0),
    disabled: z.number().int().min(0),
    disabledCompanion: z.number().int().min(0),
    offshoreResidentCount: z.number().int().min(0),
  })
  .refine((g) => g.adult + g.collegeStudent + g.senior65Plus + g.disabled >= 1, {
    message: '至少要有 1 位成人、大專生、長輩或身障旅客，不能只有孩童',
    path: ['adult'],
  })
  .refine((g) => g.disabledCompanion <= g.disabled, {
    message: '每位身障旅客最多 1 位必要陪伴者',
    path: ['disabledCompanion'],
  })
  .refine((g) => g.offshoreResidentCount <= countTravelers(g), {
    message: '離島居民人數不能多於同行總人數',
    path: ['offshoreResidentCount'],
  });
export type IdentityCounts = z.infer<typeof IdentityCountsSchema>;

export function countTravelers(g: Record<IdentityKey, number>): number {
  return IdentityKeySchema.options.reduce((sum, key) => sum + g[key], 0);
}

export const TravelPassOwnedSchema = z.object({
  seniorCardCounty: z.string().min(1).optional(),
  tpassRegion: z.enum(['north', 'central', 'south', 'east', 'none']).optional(),
});
export type TravelPassOwned = z.infer<typeof TravelPassOwnedSchema>;

export const TransportPreferenceSchema = z.enum([
  'hsr',
  'tra',
  'domestic_air',
  'ferry',
  'taiwan_tourist_shuttle',
  'rental_car',
  'scooter',
  'youbike',
]);
export type TransportPreference = z.infer<typeof TransportPreferenceSchema>;

// 觀光署合法旅宿名單的一筆；房價是業者登記的房價，不是訂房網站的即時價格
export type LodgingPlace = {
  name: string;
  city: string;
  town: string;
  lat: number;
  lng: number;
  kind: 'hotel' | 'homestay';
  rooms: number;
  lowTwd: number;
  highTwd: number;
  stars?: number;
  taiwanHost?: boolean;
  // 業者登記的介紹（只留前一兩句）、設施與官網
  intro?: string;
  amenities?: string[];
  website?: string;
  // 選房時真的會拿來比的特色，由介紹、設施和離車站夜市的距離判斷
  features?: LodgingFeature[];
};
export const LODGING_FEATURES = [
  '溫泉', '海景', '山林田園', '老屋', '設計感', '親子', '寵物友善', '包棟', '泳池', '青年旅館', '汽車旅館', '走路到車站', '走路到夜市老街',
] as const;
export type LodgingFeature = (typeof LODGING_FEATURES)[number];

export const LodgingTierSchema = z.enum(['budget', 'standard', 'premium', 'none']);
export type LodgingTier = z.infer<typeof LodgingTierSchema>;

const DATE_YYYY_MM_DD_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_HH_MM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const ISO_DATETIME_RE =
  /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|([+-])(\d{2}):(\d{2}))$/;

function isValidCalendarDate(value: string): boolean {
  if (!DATE_YYYY_MM_DD_RE.test(value)) return false;
  const [yearStr, monthStr, dayStr] = value.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
  );
}

function isValidIsoDateTime(value: string): boolean {
  const match = ISO_DATETIME_RE.exec(value);
  if (!match) return false;
  const [, datePart, hourStr, minStr, secStr, tzPart, , tzHourStr, tzMinStr] = match;
  if (!isValidCalendarDate(datePart)) return false;
  const hour = Number(hourStr);
  const minute = Number(minStr);
  const second = Number(secStr);
  if (hour > 23 || minute > 59 || second > 59) return false;
  if (tzPart !== 'Z') {
    const tzHour = Number(tzHourStr);
    const tzMin = Number(tzMinStr);
    if (tzHour > 23 || tzMin > 59) return false;
  }
  return Number.isFinite(Date.parse(value));
}

function isHttpOrHttpsUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function calendarDateSchema(formatMessage: string) {
  return z
    .string()
    .regex(DATE_YYYY_MM_DD_RE, formatMessage)
    .refine(isValidCalendarDate, '須為有效的日曆日期');
}

const HttpUrlSchema = z
  .string()
  .url('須為有效的網址')
  .refine(isHttpOrHttpsUrl, '網址僅允許 http 或 https 協定');

export const SpotTagSchema = z.enum([
  // 吃
  'meal',
  'street_food',
  'afternoon_tea',
  'night_market',
  'seafood',
  // 買
  'shopping',
  'souvenir',
  'old_street',
  // 看
  'scenic',
  'photo_spot',
  'night_view',
  'ocean_view',
  // 玩
  'relax',
  'nature_walk',
  'beach',
  'family',
  'diy_experience',
  'water_sports',
  'adventure',
  'exhibition',
  'culture_history',
  'temple',
  'hot_spring',
  // 條件
  'indoor_ac',
  'easy_walk',
  'free_spot',
  'paid_experience',
]);
export type SpotTag = z.infer<typeof SpotTagSchema>;

export const PriceSourceSchema = z.enum([
  'curated',
  'official',
  'estimated_by_category',
  'google_price_level',
  'web_search',
  'user_input',
]);
export type PriceSource = z.infer<typeof PriceSourceSchema>;

// 定義在 TripInputSchema 之前，因為 mustVisit 的外部景點要用它
// 營業時段；days 沒寫就是每天（公休看 closedDays），close 早於 open 代表開到隔天
export const OpenPeriodSchema = z.object({
  days: z.array(z.number().int().min(0).max(6)).min(1).optional(),
  open: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  close: z.string().regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/),
});
export type OpenPeriod = z.infer<typeof OpenPeriodSchema>;

export const CuratedSpotSchema = z
  .object({
    id: z.string().min(1),
    region: RegionCodeSchema,
    name: z.string().min(1),
    category: z.enum(['sightseeing', 'food', 'indoor_backup', 'lodging']),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    stayMinutes: z.number().int().min(1),
    closedDays: z.array(z.number().int().min(0).max(6)),
    // 沒填代表沒有資料，不是全天開放
    openHours: z.array(OpenPeriodSchema).min(1).optional(),
    // 查不到營業時間時，排程拿來抓順序的保守時段；是假設的，不顯示也不拿來提醒
    planHours: z.array(OpenPeriodSchema).optional(),
    isIndoor: z.boolean(),
    wheelchairAndStrollerFriendly: z.boolean(),
    estimatedCostTwd: z.number().int().min(0),
    source: z.enum(['curated', 'tdx_v2', 'gov_open', 'osm', 'google_places', 'web_search', 'user_input']),
    tips: z.string().min(1).optional(),
    area: z.string().min(1).optional(),
    tags: z.array(SpotTagSchema).optional(),
    sourceUrl: HttpUrlSchema.optional(),
    // 觀光署開放資料附的照片，直接連原網站
    photoUrl: HttpUrlSchema.optional(),
    // 熱門程度 0–100（依可驗證的資料訊號計算，非主觀印象分）
    popularity: z.number().int().min(0).max(100).optional(),
    // 沒填視為 'curated'
    priceSource: PriceSourceSchema.optional(),
    priceSourceUrl: HttpUrlSchema.optional(),
    hoursVerified: z.boolean().optional(),
    // 私人體驗活動，多半要預約；使用者選了那種玩法才會自動排進行程。酒吧也標這個，只讓人自己加
    isActivity: z.boolean().optional(),
    // 逐家查證過近期還在營業的私人店家與在地人去的地方，排程時優先於一般名單
    isLocalPick: z.boolean().optional(),
    // 在地店家的細分類（老屋咖啡、麵飯老攤…），畫面直接顯示，排程用來避免一趟都是同一種店
    style: z.string().min(1).optional(),
    // 市集、老街、商圈裡面值得逛的店或東西
    highlights: z.array(z.object({ name: z.string().min(1), note: z.string().min(1) })).min(1).optional(),
    // 要自己湊滿幾人才開；跟別人併團的不填
    minPeople: z.number().int().min(1).optional(),
    // 只在這幾個月開（1–12）；沒填就是全年
    openMonths: z.array(z.number().int().min(1).max(12)).min(1).optional(),
    // Google 條款：長期只存 place_id，其他欄位不落地
    googlePlaceId: z.string().min(1).optional(),
  })
  .superRefine((s, ctx) => {
    if ((s.priceSource === 'official' || s.priceSource === 'web_search') && !s.priceSourceUrl) {
      ctx.addIssue({
        code: 'custom',
        message: '價格來自官網或網路搜尋時須附上來源網址',
        path: ['priceSourceUrl'],
      });
    }
  });
export type CuratedSpot = z.infer<typeof CuratedSpotSchema>;

export const MustVisitRefSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('library'), spotId: z.string().min(1) }),
  z.object({ kind: z.literal('external'), spot: CuratedSpotSchema }),
]);
export type MustVisitRef = z.infer<typeof MustVisitRefSchema>;

// 跨縣市行程的一段：在這個縣市玩幾天
export const TripSegmentSchema = z.object({
  region: RegionCodeSchema,
  days: z.number().int().min(1),
});
export type TripSegment = z.infer<typeof TripSegmentSchema>;

// 使用者先選定的住處；dayIndex 是住的那一晚（第幾天晚上）
export const StaySchema = z.object({
  dayIndex: z.number().int().min(1),
  region: RegionCodeSchema,
  name: z.string().min(1),
  city: z.string(),
  town: z.string(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});
export type Stay = z.infer<typeof StaySchema>;

export const TripInputSchema = z.object({
  origin: OriginRegionSchema,
  destination: RegionCodeSchema,
  // 跨縣市才填，照順序走；第一段等於 destination，天數加起來等於 days
  route: z
    .array(TripSegmentSchema)
    .min(2)
    .refine((r) => new Set(r.map((s) => s.region)).size === r.length, '同一個縣市不能重複')
    .optional(),
  startDate: calendarDateSchema('出發日期格式須為 YYYY-MM-DD'),
  days: z.number().int().min(1).max(30),
  budgetPerPersonTwd: z.number().int().min(0),
  lodgingTier: LodgingTierSchema,
  roomCount: z.number().int().min(1).optional(),
  stays: z.array(StaySchema).optional(),
  group: IdentityCountsSchema,
  passes: TravelPassOwnedSchema,
  preferredTransport: z.array(TransportPreferenceSchema).min(1),
  pace: z.enum(['relaxed', 'balanced', 'packed']),
  avoidRainOutdoor: z.boolean().optional(),
  mustVisit: z.array(MustVisitRefSchema).optional(),
  preferredTags: z.array(SpotTagSchema).min(1).optional(),
  // 排行程前先問的重點；選了會一起帶出 preferredTags 和 foodBalance，any 代表都可以
  tripFocus: z
    .array(z.enum(['food', 'experience', 'together', 'scenery', 'culture', 'relax', 'any']))
    .min(1)
    .optional(),
  // 沒填就照熱門度排，不管餐廳與景點的比例
  foodBalance: z.enum(['more_food', 'balanced', 'more_sights']).optional(),
  // 沒填就用中午 12 點、晚上 6 點
  mealTimes: z
    .object({
      lunch: z.string().regex(TIME_HH_MM_RE, '午餐時間格式須為 HH:MM'),
      dinner: z.string().regex(TIME_HH_MM_RE, '晚餐時間格式須為 HH:MM'),
    })
    .optional(),
});
export type TripInput = z.infer<typeof TripInputSchema>;

/** 每個縣市各玩幾天；route 和目的地、天數對不上時當成單一縣市 */
export function tripSegments(input: Pick<TripInput, 'destination' | 'days' | 'route'>): TripSegment[] {
  const { route, destination, days } = input;
  const isValid =
    route !== undefined &&
    route.length > 1 &&
    route[0].region === destination &&
    route.reduce((sum, s) => sum + s.days, 0) === days;
  return isValid ? route : [{ region: destination, days }];
}

/** 第幾天在哪個縣市（從 1 算起） */
export function regionOfDay(input: Pick<TripInput, 'destination' | 'days' | 'route'>, dayIndex: number): RegionCode {
  let passed = 0;
  for (const segment of tripSegments(input)) {
    passed += segment.days;
    if (dayIndex <= passed) return segment.region;
  }
  return input.destination;
}

/** 那天晚上住哪；換了目的地或天數後對不上的就不算 */
export function stayOfDay(
  input: Pick<TripInput, 'destination' | 'days' | 'route' | 'lodgingTier' | 'stays'>,
  dayIndex: number,
): Stay | undefined {
  if (input.lodgingTier === 'none' || dayIndex >= input.days) return undefined;
  return input.stays?.find((s) => s.dayIndex === dayIndex && s.region === regionOfDay(input, dayIndex));
}

// ============================================================================
// 2. Output Contract Types & Zod Schemas
// ============================================================================

export const SeaRiskLevelSchema = z.enum(['green', 'amber', 'orange', 'red']);
export type SeaRiskLevel = z.infer<typeof SeaRiskLevelSchema>;

export const SeaRiskInfoSchema = z.object({
  level: SeaRiskLevelSchema,
  waveHeightM: z.number().min(0).optional(),
  warning: z.string().min(1).optional(),
});

export const TransportLegSchema = z.object({
  mode: TransportPreferenceSchema,
  from: z.string().min(1),
  to: z.string().min(1),
  departureTime: z.string().regex(TIME_HH_MM_RE, '出發時間格式須為 HH:MM').optional(),
  arrivalTime: z.string().regex(TIME_HH_MM_RE, '抵達時間格式須為 HH:MM').optional(),
  estimatedMinutes: z.number().int().min(1),
  source: z.enum(['tdx_live', 'tdx_static', 'ferry_fallback', 'distance_estimate']),
  sourceUrl: HttpUrlSchema.optional(),
  groupTotalFareTwd: z.number().int().min(0),
  discountNotes: z.array(z.string()),
  seaRisk: SeaRiskInfoSchema.optional(),
  // 高鐵、台鐵查得到直達車時才有；出發與抵達時間就是這班車的時刻
  train: z
    .object({
      trainNo: z.string().min(1),
      trainType: z.string().min(1),
      fromStation: z.string().min(1),
      toStation: z.string().min(1),
    })
    .optional(),
});
export type TransportLeg = z.infer<typeof TransportLegSchema>;

export const DayStopSchema = z.object({
  stopId: z.string().min(1),
  spot: CuratedSpotSchema,
  startTime: z.string().regex(TIME_HH_MM_RE, '開始時間格式須為 HH:MM'),
  endTime: z.string().regex(TIME_HH_MM_RE, '結束時間格式須為 HH:MM'),
  isUsingBackup: z.boolean().optional(),
  backupSpot: CuratedSpotSchema.optional(),
  googleMapsUrl: HttpUrlSchema,
});
export type DayStop = z.infer<typeof DayStopSchema>;

export const DayPlanSchema = z.object({
  dayIndex: z.number().int().min(1),
  date: calendarDateSchema('日期格式須為 YYYY-MM-DD'),
  weekday: z.number().int().min(0).max(6),
  isHolidayOrWeekend: z.boolean(),
  seaRisk: SeaRiskInfoSchema.optional(),
  legs: z.array(TransportLegSchema),
  stops: z.array(DayStopSchema),
  // 趕船或趕著回家的那天不留用餐空檔，之後調整行程也照這個設定
  skipMealWaits: z.boolean().optional(),
  googleMapsRouteUrl: HttpUrlSchema,
}).refine((d) => new Date(`${d.date}T00:00:00Z`).getUTCDay() === d.weekday, {
  message: 'weekday 須與 date 的星期一致（0 = 週日）',
  path: ['weekday'],
});
export type DayPlan = z.infer<typeof DayPlanSchema>;

export const IdentityCostShareSchema = z.object({
  identity: IdentityKeySchema,
  count: z.number().int().min(1),
  transportPerPersonTwd: z.number().int().min(0),
  lodgingPerPersonTwd: z.number().int().min(0),
  activityPerPersonTwd: z.number().int().min(0),
  totalPerPersonTwd: z.number().int().min(0),
  appliedDiscounts: z.array(z.string()),
});
export type IdentityCostShare = z.infer<typeof IdentityCostShareSchema>;

export const WeekdayShiftSavingHintSchema = z.object({
  suggestedStartDate: calendarDateSchema('建議日期格式須為 YYYY-MM-DD'),
  estimatedSaveTwd: z.number().int().min(0),
  reason: z.string().min(1),
});

export const BudgetBreakdownSchema = z.object({
  originalTotalTwd: z.number().int().min(0),
  discountedTotalTwd: z.number().int().min(0),
  savedTotalTwd: z.number().int().min(0),
  transportTwd: z.number().int().min(0),
  lodgingTwd: z.number().int().min(0),
  activityAndFoodTwd: z.number().int().min(0),
  isOverBudget: z.boolean(),
  weekdayShiftSavingHint: WeekdayShiftSavingHintSchema.optional(),
  perIdentitySplit: z.array(IdentityCostShareSchema).min(1),
  // 尾差 = discountedTotalTwd − Σ(count × totalPerPersonTwd)；整數分帳除不盡時由它補平，可為負
  roundingRemainderTwd: z.number().int(),
}).refine(
  (b) =>
    b.perIdentitySplit.reduce((sum, s) => sum + s.count * s.totalPerPersonTwd, 0) +
      b.roundingRemainderTwd ===
    b.discountedTotalTwd,
  { message: '各身分分帳加總加上尾差須等於優惠後總額', path: ['roundingRemainderTwd'] }
);
export type BudgetBreakdown = z.infer<typeof BudgetBreakdownSchema>;

export const ReviewWarningSchema = z.object({
  severity: z.enum(['red', 'amber', 'info']),
  code: z.enum(['CLOSED_DAY', 'CLOSED_HOURS', 'TIGHT_TRANSFER', 'OVER_BUDGET', 'SEA_RISK', 'HOLIDAY_SURGE']),
  message: z.string().min(1),
  dayIndex: z.number().int().min(1).optional(),
});
export type ReviewWarning = z.infer<typeof ReviewWarningSchema>;

export const TripPlanResultSchema = z.object({
  input: TripInputSchema,
  days: z.array(DayPlanSchema).min(1),
  budget: BudgetBreakdownSchema,
  reviewWarnings: z.array(ReviewWarningSchema),
  aiSummary: z.string().min(1).max(150).optional(),
  modeUsed: z.enum(['ai_assisted', 'rule_only']),
  generatedAt: z
    .string()
    .regex(ISO_DATETIME_RE, '時間戳記須為 ISO-8601 格式')
    .refine(isValidIsoDateTime, '時間戳記須為有效的 ISO-8601 日期時間'),
});
export type TripPlanResult = z.infer<typeof TripPlanResultSchema>;

// ============================================================================
// 3. Progressive Clarification & Budget Tradeoff (v4 plan)
// ============================================================================

const ClarificationOptionBase = {
  optionId: z.string().min(1),
  label: z.string().min(1),
  description: z.string().min(1).optional(),
};

// 每個 fieldKey 綁定自己的 value 型別，選項值不會和欄位對不上
const option = <K extends string, V extends z.ZodType>(fieldKey: K, value: V) =>
  z.object({ ...ClarificationOptionBase, fieldKey: z.literal(fieldKey), value });

export const ClarificationOptionSchema = z.discriminatedUnion('fieldKey', [
  option('origin', OriginRegionSchema),
  option('destination', RegionCodeSchema),
  option('startDate', calendarDateSchema('出發日期格式須為 YYYY-MM-DD')),
  option('days', TripInputSchema.shape.days),
  option('group', IdentityCountsSchema),
  option('budgetPerPersonTwd', TripInputSchema.shape.budgetPerPersonTwd),
  option('lodgingTier', LodgingTierSchema),
  option('preferredTransport', TripInputSchema.shape.preferredTransport),
  option('pace', TripInputSchema.shape.pace),
  option('preferredTags', z.array(SpotTagSchema).min(1)),
  option('spotCost', z.object({ spotId: z.string().min(1), estimatedCostTwd: z.number().int().min(0) })),
]);
export type ClarificationOption = z.infer<typeof ClarificationOptionSchema>;

export const ClarificationQuestionSchema = z.object({
  questionId: z.string().min(1),
  round: z.number().int().min(1).max(3),
  kind: z.enum(['missing_core', 'spot_price_tier', 'style_preference']),
  prompt: z.string().min(1).max(120),
  multiSelect: z.boolean(),
  targetSpotId: z.string().min(1).optional(),
  options: z.array(ClarificationOptionSchema).min(2).max(5),
});
export type ClarificationQuestion = z.infer<typeof ClarificationQuestionSchema>;

export const BudgetTradeoffOptionSchema = z.object({
  optionId: z.string().min(1),
  title: z.string().min(1),
  summary: z.string().min(1),
  projectedTotalTwd: z.number().int().min(0),
  savedTotalTwd: z.number().int().min(0),
  projectedPerIdentity: z.array(IdentityCostShareSchema).min(1),
  fitsBudget: z.boolean(),
  keptMustVisitIds: z.array(z.string().min(1)),
  patch: z.object({
    lodgingTier: LodgingTierSchema.optional(),
    preferredTransport: TripInputSchema.shape.preferredTransport.optional(),
    startDate: calendarDateSchema('建議日期格式須為 YYYY-MM-DD').optional(),
    preferFreeSideSpots: z.boolean().optional(),
  }),
});
export type BudgetTradeoffOption = z.infer<typeof BudgetTradeoffOptionSchema>;

export const BudgetTradeoffProposalSchema = z.object({
  isOverBudget: z.boolean(),
  currentProjectedTotalTwd: z.number().int().min(0),
  budgetTotalTwd: z.number().int().min(0),
  minimumFeasibleTotalTwd: z.number().int().min(0),
  belowPhysicalFloor: z.boolean(),
  options: z.array(BudgetTradeoffOptionSchema).max(3),
});
export type BudgetTradeoffProposal = z.infer<typeof BudgetTradeoffProposalSchema>;
