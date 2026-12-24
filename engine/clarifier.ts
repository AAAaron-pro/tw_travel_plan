import {
  countTravelers,
  type ClarificationOption,
  type ClarificationQuestion,
  type SpotTag,
  type TripInput,
} from '../schema/trip';

export type { ClarificationOption, ClarificationQuestion };

export type UnresolvedSpotCostInput = {
  spotId: string;
  spotName: string;
};

export type SpotTagCandidate = {
  tag: SpotTag;
  label: string;
  count: number;
};

const MAX_QUESTIONS_PER_ROUND = 3;
const MAX_ROUNDS = 3;

function getTaipeiTodayStr(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const y = parts.find((x) => x.type === "year")?.value ?? "2026";
  const m = parts.find((x) => x.type === "month")?.value ?? "01";
  const d = parts.find((x) => x.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

function findNextDateByPredicate(baseDateStr: string, predicate: (dow: number) => boolean, minOffset = 1): string {
  for (let offset = minOffset; offset <= 14; offset++) {
    const candidate = addDaysUtc(baseDateStr, offset);
    const [y, m, d] = candidate.split("-").map(Number);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (predicate(dow)) return candidate;
  }
  return addDaysUtc(baseDateStr, minOffset);
}

function addDaysUtc(baseDateStr: string, offsetDays: number): string {
  const [y, m, d] = baseDateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function buildClarificationQuestions(
  partialInput: Partial<TripInput>,
  unresolvedSpots: UnresolvedSpotCostInput[] = [],
  topTagCandidates: SpotTagCandidate[] = [],
  round: number = 1,
  baseDateStr: string = getTaipeiTodayStr(),
): ClarificationQuestion[] {
  if (round < 1 || round > MAX_ROUNDS) {
    return [];
  }

  const typedRound = round as 1 | 2 | 3;
  const questions: ClarificationQuestion[] = [];

  // 優先 1：庫外景點缺價位時先出估價選項卡
  for (const spot of unresolvedSpots) {
    if (questions.length >= MAX_QUESTIONS_PER_ROUND) break;
    questions.push({
      questionId: `q-r${typedRound}-spot-${spot.spotId}`,
      round: typedRound,
      kind: 'spot_price_tier',
      prompt: `「${spot.spotName}」每人花費大概落在哪一檔？`,
      multiSelect: false,
      targetSpotId: spot.spotId,
      options: [
        {
          optionId: `${spot.spotId}-0`,
          label: '免費（0 元）',
          fieldKey: 'spotCost',
          value: { spotId: spot.spotId, estimatedCostTwd: 0 },
        },
        {
          optionId: `${spot.spotId}-150`,
          label: '銅板小吃（約 150 元）',
          fieldKey: 'spotCost',
          value: { spotId: spot.spotId, estimatedCostTwd: 150 },
        },
        {
          optionId: `${spot.spotId}-600`,
          label: '一般餐飲或體驗（約 600 元）',
          fieldKey: 'spotCost',
          value: { spotId: spot.spotId, estimatedCostTwd: 600 },
        },
        {
          optionId: `${spot.spotId}-1200`,
          label: '高單價大餐或活動（約 1,200 元）',
          fieldKey: 'spotCost',
          value: { spotId: spot.spotId, estimatedCostTwd: 1200 },
        },
      ],
    });
  }

  // 優先 2：補齊最影響金額與動線的核心條件（最多挑 2 題）
  const coreCandidates: ClarificationQuestion[] = [];

  if (!partialInput.origin) {
    coreCandidates.push({
      questionId: `q-r${typedRound}-origin`,
      round: typedRound,
      kind: 'missing_core',
      prompt: '這次旅程從哪個地區出發？',
      multiSelect: false,
      options: [
        { optionId: 'orig-north', label: '台北／北部', fieldKey: 'origin', value: 'taipei_keelung' },
        { optionId: 'orig-central', label: '台中／中部', fieldKey: 'origin', value: 'taichung_changhua_nantou' },
        { optionId: 'orig-tainan', label: '台南／南部', fieldKey: 'origin', value: 'tainan' },
        { optionId: 'orig-kaohsiung', label: '高雄／南部', fieldKey: 'origin', value: 'kaohsiung' },
      ],
    });
  }

  if (!partialInput.startDate) {
    coreCandidates.push({
      questionId: `q-r${typedRound}-startDate`,
      round: typedRound,
      kind: 'missing_core',
      prompt: '預計哪一天出發？（平日住宿通常比週末省）',
      multiSelect: false,
      options: [
        { optionId: 'date-opt-1', label: '近期平日出發', fieldKey: 'startDate', value: findNextDateByPredicate(baseDateStr, (d) => d >= 1 && d <= 5, 1) },
        { optionId: 'date-opt-2', label: '近期週末出發', fieldKey: 'startDate', value: findNextDateByPredicate(baseDateStr, (d) => d === 0 || d === 6, 1) },
        { optionId: 'date-opt-3', label: '下週一出發', fieldKey: 'startDate', value: findNextDateByPredicate(baseDateStr, (d) => d === 1, 7) },
      ],
    });
  }

  if (!partialInput.days) {
    coreCandidates.push({
      questionId: `q-r${typedRound}-days`,
      round: typedRound,
      kind: 'missing_core',
      prompt: '打算安排幾天幾夜？',
      multiSelect: false,
      options: [
        { optionId: 'days-2', label: '2 天 1 夜', fieldKey: 'days', value: 2 },
        { optionId: 'days-3', label: '3 天 2 夜', fieldKey: 'days', value: 3 },
        { optionId: 'days-4', label: '4 天 3 夜', fieldKey: 'days', value: 4 },
      ],
    });
  }

  const totalTravelers = partialInput.group ? countTravelers(partialInput.group) : 0;
  if (totalTravelers <= 0) {
    coreCandidates.push({
      questionId: `q-r${typedRound}-group`,
      round: typedRound,
      kind: 'missing_core',
      prompt: '這次同行有幾位大人？',
      multiSelect: false,
      options: [
        {
          optionId: 'grp-2a',
          label: '2 位大人',
          fieldKey: 'group',
          value: {
            adult: 2,
            collegeStudent: 0,
            senior65Plus: 0,
            child3To12: 0,
            infantUnder3: 0,
            disabled: 0,
            disabledCompanion: 0,
            offshoreResidentCount: 0,
          },
        },
        {
          optionId: 'grp-4a',
          label: '4 位大人',
          fieldKey: 'group',
          value: {
            adult: 4,
            collegeStudent: 0,
            senior65Plus: 0,
            child3To12: 0,
            infantUnder3: 0,
            disabled: 0,
            disabledCompanion: 0,
            offshoreResidentCount: 0,
          },
        },
      ],
    });
  }

  for (const q of coreCandidates.slice(0, 2)) {
    if (questions.length >= MAX_QUESTIONS_PER_ROUND) break;
    questions.push(q);
  }

  // 優先 3：空檔風格偏好（最多取當地前 4 個熱門標籤，可複選）
  const hasPreferredTags =
    partialInput.tripFocus !== undefined ||
    partialInput.foodBalance !== undefined ||
    (Array.isArray(partialInput.preferredTags) &&
      partialInput.preferredTags.length > 0);

  if (!hasPreferredTags && topTagCandidates.length > 0 && questions.length < MAX_QUESTIONS_PER_ROUND) {
    const topFour = [...topTagCandidates]
      .sort((a, b) => b.count - a.count)
      .slice(0, 4);

    if (topFour.length >= 2) {
      questions.push({
        questionId: `q-r${typedRound}-style`,
        round: typedRound,
        kind: 'style_preference',
        prompt: '空檔時間比較想逛哪幾類景點？（可複選）',
        multiSelect: true,
        options: topFour.map((item) => ({
          optionId: `tag-${item.tag}`,
          label: item.label,
          fieldKey: 'preferredTags',
          value: [item.tag],
        })),
      });
    }
  }

  return questions.slice(0, MAX_QUESTIONS_PER_ROUND);
}
