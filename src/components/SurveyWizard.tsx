import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Calendar, Minus, Plus } from 'lucide-react';
import { REGION_SPOT_COUNTS } from '../../data/regions';
import { DEFAULT_MEAL_TIMES } from '../../engine';
import {
  countTravelers,
  tripSegments,
  TripInputSchema,
  type IdentityKey,
  type LodgingTier,
  type RegionCode,
  type SpotTag,
  type TransportPreference,
  type TripInput,
  type TripSegment,
} from '../../schema/trip';
import {
  DESTINATION_OPTIONS,
  FOOD_BALANCE_OPTIONS,
  getEarlyBirdHint,
  IDENTITY_META_LIST,
  INTEREST_OPTIONS,
  MEAL_TIME_FIELDS,
  isOffshoreDestination,
  LODGING_OPTIONS,
  ORIGIN_LABELS,
  ORIGIN_OPTIONS,
  PACE_OPTIONS,
  REGION_LABELS,
  TPASS_OPTIONS,
  TRANSPORT_LABELS,
  TRANSPORT_OPTIONS,
  TRIP_FOCUS_OPTIONS,
} from '../constants/labels';
import {
  formatTripDateRangeSummary,
  getLocalTodayDateString,
  isPastLocalDate,
  sanitizeGroupCounts,
  withoutRegionMustVisit,
} from '../lib/engineAdapter';
import { addRegion, removeRegion, resizeSegments, toRoutePatch } from '../lib/tripRoute';
import type { TripDraftInput } from '../types/mutations';
import { MustVisitPicker } from './MustVisitPicker';

interface SurveyWizardProps {
  value: TripDraftInput;
  onChange: (next: TripDraftInput) => void;
  onSubmit: (validInput: TripInput) => void;
}

type Field =
  | 'origin'
  | 'destination'
  | 'dates'
  | 'people'
  | 'budget'
  | 'lodging'
  | 'transport'
  | 'pace'
  | 'style'
  | 'mustVisit'
  | 'more';

const FIELD_TITLES: Record<Field, string> = {
  origin: '從哪裡出發',
  destination: '想去哪裡玩',
  dates: '哪天出發、玩幾天',
  people: '有誰一起去',
  budget: '每人預算上限',
  lodging: '住哪一種',
  transport: '想搭哪些交通工具',
  pace: '步調要多快',
  style: '這趟的重點',
  mustVisit: '一定要去的地方',
  more: '更多條件',
};

const ISSUE_FIELDS: Record<string, Field> = {
  origin: 'origin',
  destination: 'destination',
  route: 'destination',
  startDate: 'dates',
  days: 'dates',
  group: 'people',
  budgetPerPersonTwd: 'budget',
  lodgingTier: 'lodging',
  roomCount: 'lodging',
  preferredTransport: 'transport',
  pace: 'pace',
  tripFocus: 'style',
  foodBalance: 'style',
  mealTimes: 'style',
  preferredTags: 'style',
  mustVisit: 'mustVisit',
};

/** 還缺的欄位與提示，順序就是句子裡的順序 */
function getMissing(draft: TripDraftInput): Array<{ field: Field; message: string }> {
  const missing: Array<{ field: Field; message: string }> = [];
  const { group } = draft;
  if (!draft.origin) missing.push({ field: 'origin', message: '請先選擇出發地' });
  if (!draft.startDate) {
    missing.push({ field: 'dates', message: '請選擇出發日期' });
  } else if (isPastLocalDate(draft.startDate, getLocalTodayDateString())) {
    missing.push({ field: 'dates', message: '出發日期不能早於今天' });
  }
  if (!draft.destination) missing.push({ field: 'destination', message: '請選擇旅遊目的地' });
  if (countTravelers(group) < 1) {
    missing.push({ field: 'people', message: '請至少選擇 1 位同行人數' });
  } else if (group.adult + group.collegeStudent + group.senior65Plus + group.disabled < 1) {
    missing.push({ field: 'people', message: '至少要有 1 位成人、大專生、長輩或身障旅客同行' });
  }
  if (!draft.budgetPerPersonTwd) {
    missing.push({ field: 'budget', message: '請填寫每人預算' });
  }
  // 舊行程沒有 tripFocus，但已經選過玩法就不用再問
  if (!draft.tripFocus && !draft.preferredTags && !draft.foodBalance) {
    missing.push({ field: 'style', message: '請選這趟的重點' });
  }
  if (!draft.lodgingTier) {
    missing.push({ field: 'lodging', message: '請選擇住宿等級' });
  } else if (draft.lodgingTier !== 'none' && !draft.roomCount) {
    missing.push({ field: 'lodging', message: '請選擇房間數' });
  }
  if (draft.preferredTransport.length === 0) {
    missing.push({ field: 'transport', message: '請至少選 1 種交通工具' });
  }
  if (!draft.pace) missing.push({ field: 'pace', message: '請選擇行程節奏' });
  return missing;
}

type TripFocus = NonNullable<TripInput['tripFocus']>[number];
// 全部都選等於沒有重點
const MAX_FOCUS = 2;

const shortName = (label: string) => label.split(/[・／]/)[0];

interface StepperProps {
  label: string;
  /** 讀屏用的按鈕名稱，例如「旅遊天數」 */
  name: string;
  hint?: string;
  text: string;
  canDecrease: boolean;
  canIncrease: boolean;
  onStep: (delta: 1 | -1) => void;
}

function StepperRow({ label, name, hint, text, canDecrease, canIncrease, onStep }: StepperProps) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-[var(--border-strong)] py-3">
      <div>
        <div className="font-semibold">{label}</div>
        {hint && <div className="mt-0.5 text-xs text-[var(--text-secondary)]">{hint}</div>}
      </div>
      <div className="editorial-stepper shrink-0">
        <button
          type="button"
          aria-label={`減少${name}`}
          disabled={!canDecrease}
          onClick={() => onStep(-1)}
          className="editorial-stepper-btn"
        >
          <Minus size={16} strokeWidth={1.5} aria-hidden="true" />
        </button>
        <output aria-label={name} className="tabular-nums min-w-[52px] text-center font-bold">
          {text}
        </output>
        <button
          type="button"
          aria-label={`增加${name}`}
          disabled={!canIncrease}
          onClick={() => onStep(1)}
          className="editorial-stepper-btn"
        >
          <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

interface ChoiceProps {
  label: string;
  hint?: string;
  selected: boolean;
  onClick: () => void;
}

function Choice({ label, hint, selected, onClick }: ChoiceProps) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`tactile-btn border-b border-[var(--border-strong)] px-3 py-3 text-left ${
        selected
          ? 'bg-[var(--accent-primary)] text-white'
          : 'hover:bg-[var(--bg-muted)] hover:text-[var(--accent-primary-deep)]'
      }`}
    >
      <span className="block text-[19px] font-bold leading-snug">{label}</span>
      {hint && (
        <span
          className={`tabular-nums mt-0.5 block text-xs leading-relaxed ${
            selected ? 'text-white' : 'text-[var(--text-secondary)]'
          }`}
        >
          {hint}
        </span>
      )}
    </button>
  );
}

const availableDestinations = DESTINATION_OPTIONS.filter(
  (d) => (REGION_SPOT_COUNTS[d.value] ?? 0) > 0
);

export function SurveyWizard({ value, onChange, onSubmit }: SurveyWizardProps) {
  const [openField, setOpenField] = useState<Field | null>(() => getMissing(value)[0]?.field ?? null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [autoPaceHint, setAutoPaceHint] = useState<string | null>(null);
  const dateInputRef = useRef<HTMLInputElement>(null);
  const panelTitleRef = useRef<HTMLHeadingElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const [wantsMulti, setIsMulti] = useState(false);
  const isMulti = wantsMulti || value.route !== undefined;
  const shouldMoveFocus = useRef(false);

  // 換欄位後原本按的選項會消失，把焦點帶到新的面板或送出鈕
  useEffect(() => {
    if (!shouldMoveFocus.current) return;
    shouldMoveFocus.current = false;
    const target = openField ? panelTitleRef.current : submitRef.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: openField ? 'center' : 'nearest' });
  }, [openField]);

  const goTo = (field: Field | null) => {
    shouldMoveFocus.current = true;
    setOpenField(field);
  };

  const update = (patch: Partial<TripDraftInput>) => {
    setValidationError(null);
    onChange({ ...value, ...patch });
  };

  /** 單選題選完直接開下一個還沒填的詞；都填好就收起來 */
  const pick = (patch: Partial<TripDraftInput>) => {
    update(patch);
    goTo(getMissing({ ...value, ...patch })[0]?.field ?? null);
  };

  const totalPeople = countTravelers(value.group);
  const today = getLocalTodayDateString();
  const isStartDatePast = isPastLocalDate(value.startDate, today);
  const missing = getMissing(value);
  const isMissing = (field: Field) => missing.some((m) => m.field === field);

  const earlyBirdHint = useMemo(
    () =>
      value.destination && value.startDate
        ? getEarlyBirdHint(value.startDate, value.destination)
        : null,
    [value.startDate, value.destination]
  );
  const dateRangeSummary = formatTripDateRangeSummary(value.startDate, value.days);

  const openDatePicker = () => {
    const input = dateInputRef.current;
    if (!input) return;
    if (typeof input.showPicker === 'function') {
      try {
        input.showPicker();
        return;
      } catch {
        // 瀏覽器拒絕或未支援 showPicker 時退回聚焦輸入框
      }
    }
    input.focus();
  };

  const segments: TripSegment[] = value.destination
    ? tripSegments({ ...value, destination: value.destination })
    : [];
  const regionNames = segments.map((s) => REGION_LABELS[s.region]);
  const destinationWord =
    regionNames.length === 0
      ? '哪裡'
      : regionNames.length <= 2
        ? regionNames.join('、')
        : `${regionNames[0]}等 ${regionNames.length} 個縣市`;

  const setDays = (days: number) =>
    update(segments.length > 1 ? toRoutePatch(resizeSegments(segments, days)) : { days });

  const setSegmentDays = (region: RegionCode, delta: number) =>
    update(toRoutePatch(segments.map((s) => (s.region === region ? { ...s, days: s.days + delta } : s))));

  /** 跨縣市時點一下加進來，再點一下拿掉 */
  const toggleRegion = (region: RegionCode) => {
    if (segments.length === 0) {
      update({ destination: region });
    } else if (!segments.some((s) => s.region === region)) {
      update(toRoutePatch(addRegion(segments, region)));
    } else if (segments.length > 1) {
      update({
        ...toRoutePatch(removeRegion(segments, region)),
        mustVisit: withoutRegionMustVisit(value.mustVisit, region),
      });
    }
  };

  const toggleMulti = (on: boolean) => {
    setIsMulti(on);
    if (on || segments.length < 2) return;
    // 改回單一縣市：留第一個，總天數不變
    update({
      route: undefined,
      mustVisit: segments
        .slice(1)
        .reduce((kept, s) => withoutRegionMustVisit(kept, s.region), value.mustVisit),
    });
  };

  const pickDestination = (destination: RegionCode) => {
    const modes = value.preferredTransport;
    const needsCrossing =
      isOffshoreDestination(destination) &&
      modes.length > 0 &&
      !modes.includes('domestic_air') &&
      !modes.includes('ferry');
    pick({
      destination,
      // 換目的地後，原本指定的景點就不在那裡了
      mustVisit: destination === value.destination ? value.mustVisit : undefined,
      preferredTransport: needsCrossing ? ['domestic_air', 'ferry', ...modes] : modes,
    });
  };

  const updateGroup = (key: IdentityKey | 'offshoreResidentCount', delta: number) =>
    update({
      group: sanitizeGroupCounts({
        ...value.group,
        [key]: Math.max(0, value.group[key] + delta),
      }),
    });

  const toggleTransport = (mode: TransportPreference) =>
    update({
      preferredTransport: value.preferredTransport.includes(mode)
        ? value.preferredTransport.filter((m) => m !== mode)
        : [...value.preferredTransport, mode],
    });

  const toggleFocus = (focus: TripFocus) => {
    const previous = value.tripFocus ?? [];
    const next = previous.includes(focus)
      ? previous.filter((f) => f !== focus)
      : focus === 'any'
        ? [focus]
        : [...previous.filter((f) => f !== 'any'), focus].slice(-MAX_FOCUS);
    const optionsOf = (list: TripFocus[]) => TRIP_FOCUS_OPTIONS.filter((o) => list.includes(o.value));
    const oldTags = optionsOf(previous).flatMap((o) => o.tags);
    const kept = (value.preferredTags ?? []).filter((tag) => !oldTags.includes(tag));
    const preferredTags = [...new Set([...optionsOf(next).flatMap((o) => o.tags), ...kept])];
    const oldBalance = optionsOf(previous).find((o) => o.foodBalance)?.foodBalance;
    update({
      tripFocus: next.length > 0 ? next : undefined,
      preferredTags: preferredTags.length > 0 ? preferredTags : undefined,
      foodBalance:
        optionsOf(next).find((o) => o.foodBalance)?.foodBalance ??
        (value.foodBalance === oldBalance ? undefined : value.foodBalance),
    });
  };

  const hasInterest = (tags: SpotTag[]) =>
    tags.every((tag) => value.preferredTags?.includes(tag));

  const toggleInterest = (tags: SpotTag[]) => {
    const others = (value.preferredTags ?? []).filter((tag) => !tags.includes(tag));
    const next = hasInterest(tags) ? others : [...others, ...tags];
    update({ preferredTags: next.length > 0 ? next : undefined });
  };

  const handleSmartDecidePace = () => {
    const needsSlowPace =
      value.group.senior65Plus > 0 || value.group.infantUnder3 > 0 || value.group.disabled > 0;
    update({ pace: needsSlowPace ? 'relaxed' : 'balanced' });
    setAutoPaceHint(
      needsSlowPace
        ? '同行有長輩、幼兒或無障礙需求，幫你選了「慢活輕鬆」。'
        : '依同行人數與天數，幫你選了「剛剛好」。'
    );
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (missing.length > 0) {
      setValidationError(missing[0].message);
      goTo(missing[0].field);
      return;
    }
    const parsed = TripInputSchema.safeParse(value);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setValidationError(issue?.message ?? '有些條件還沒填好，請檢查後再送出。');
      goTo(ISSUE_FIELDS[String(issue?.path[0] ?? '')] ?? 'more');
      return;
    }
    setValidationError(null);
    onSubmit(parsed.data);
  };

  const word = (field: Field, name: string, text: string, isEmpty = false, tail = '') => (
    <span className="whitespace-nowrap">
    <button
      type="button"
      aria-label={`${name}：${text}`}
      aria-expanded={openField === field}
      aria-controls="trip-field-panel"
      onClick={() => goTo(openField === field ? null : field)}
      className={`trip-word tabular-nums ${isEmpty ? 'trip-word--empty' : ''}`}
    >
      {text}
    </button>
    {tail}
    </span>
  );

  const [, month, date] = (value.startDate || '--').split('-').map(Number);
  const transportNames = value.preferredTransport.map((m) => TRANSPORT_LABELS[m]);
  const lodging = LODGING_OPTIONS.find((o) => o.value === value.lodgingTier);
  const hasRooms = value.lodgingTier !== undefined && value.lodgingTier !== 'none';
  const lodgingWord = !lodging
    ? '哪一種'
    : value.lodgingTier === 'none'
      ? '不訂房'
      : `${shortName(lodging.label)} ${value.roomCount ? `${value.roomCount} 間` : '幾間'}`;

  const mealTimes = value.mealTimes ?? DEFAULT_MEAL_TIMES;
  const setMealTime = (meal: 'lunch' | 'dinner', time: string) => {
    const next = { ...mealTimes, [meal]: time };
    const isDefault =
      next.lunch === DEFAULT_MEAL_TIMES.lunch && next.dinner === DEFAULT_MEAL_TIMES.dinner;
    update({ mealTimes: isDefault ? undefined : next });
  };
  const styleNames = [
    FOOD_BALANCE_OPTIONS.find((o) => o.value === value.foodBalance)?.label,
    ...INTEREST_OPTIONS.filter((o) => hasInterest(o.tags)).map((o) => o.label),
    value.mealTimes && `${mealTimes.lunch} 午餐、${mealTimes.dinner} 晚餐`,
  ].filter((name) => name !== undefined);
  const focusNames = TRIP_FOCUS_OPTIONS.filter((o) => value.tripFocus?.includes(o.value)).map((o) => o.label);
  const styleWord = focusNames.length > 0
    ? focusNames.join('、')
    : styleNames.length === 0
      ? '還沒選'
      : styleNames.length <= 2
        ? styleNames.join('、')
        : `${styleNames[0]}等 ${styleNames.length} 項`;
  const mustVisitCount = value.mustVisit?.length ?? 0;

  const panels: Record<Field, () => ReactNode> = {
    origin: () => (
      <div className="grid grid-cols-2">
        {ORIGIN_OPTIONS.map((opt) => (
          <Choice
            key={opt.value}
            label={opt.shortLabel}
            hint={opt.label.match(/（(.+)）/)?.[1]}
            selected={value.origin === opt.value}
            onClick={() => pick({ origin: opt.value })}
          />
        ))}
      </div>
    ),
    destination: () => (
      <div className="space-y-8">
        {!(value.destination && isOffshoreDestination(value.destination)) && (
          <div>
            <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-4 border-b border-[var(--border-strong)] py-3">
              <span>
                <span className="block font-semibold">一趟跑好幾個縣市</span>
                <span className="mt-0.5 block text-xs text-[var(--text-secondary)]">
                  照點選的順序走，每個縣市各玩幾天可以調
                </span>
              </span>
              <input
                type="checkbox"
                checked={isMulti}
                onChange={(e) => toggleMulti(e.target.checked)}
                className="h-6 w-6 shrink-0 accent-[var(--accent-primary)]"
              />
            </label>
            {isMulti && segments.length > 0 && (
              <div aria-label="縣市順序與天數" role="group">
                {segments.map((s, i) => (
                  <StepperRow
                    key={s.region}
                    label={`${i + 1}. ${REGION_LABELS[s.region]}`}
                    name={`${REGION_LABELS[s.region]}天數`}
                    text={`${s.days} 天`}
                    canDecrease={s.days > 1}
                    canIncrease={value.days < 30}
                    onStep={(delta) => setSegmentDays(s.region, delta)}
                  />
                ))}
                <p className="tabular-nums mt-3 text-sm text-[var(--text-secondary)]">
                  {segments.length === 1
                    ? '再點下面的縣市，加進這趟行程。'
                    : `全程 ${value.days} 天。想換順序，先點掉再重新點選。`}
                </p>
                {segments.length > 1 && (
                  <button
                    type="button"
                    onClick={() => goTo(missing[0]?.field ?? null)}
                    className="tactile-btn mt-3 rounded-[var(--radius-control)] bg-[var(--accent-primary)] px-6 font-bold text-white hover:bg-[var(--accent-primary-hover)]"
                  >
                    就去這 {segments.length} 個縣市
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        {(isMulti ? [false] : [false, true]).map((offshore) => (
          <section key={String(offshore)} aria-label={offshore ? '離島' : '台灣本島'}>
            <h4 className="border-b border-[var(--border-strong)] pb-2 text-sm text-[var(--text-secondary)]">
              {offshore ? '離島' : '台灣本島'}
            </h4>
            <div className="grid grid-cols-3 sm:grid-cols-2">
              {availableDestinations
                .filter((d) => d.isOffshore === offshore)
                .map((d) => (
                  <button
                    key={d.value}
                    type="button"
                    aria-pressed={segments.some((s) => s.region === d.value)}
                    aria-label={REGION_LABELS[d.value]}
                    onClick={() => (isMulti ? toggleRegion(d.value) : pickDestination(d.value))}
                    className={`tactile-btn border-b border-[var(--border-strong)] px-3 py-3 text-left ${
                      segments.some((s) => s.region === d.value)
                        ? 'bg-[var(--accent-primary)] text-white'
                        : 'hover:bg-[var(--bg-muted)] hover:text-[var(--accent-primary-deep)]'
                    }`}
                  >
                    <span className="block text-[21px] font-bold leading-snug">
                      {REGION_LABELS[d.value]}
                    </span>
                    <span className="mt-0.5 hidden text-xs leading-relaxed sm:block">
                      {d.subtitle}
                    </span>
                  </button>
                ))}
            </div>
          </section>
        ))}
        {isMulti && (
          <p className="text-sm text-[var(--text-secondary)]">
            離島要搭船或飛機，目前不能和其他縣市排在同一趟，請另外規劃。
          </p>
        )}
      </div>
    ),
    dates: () => (
      <>
        <div className="relative">
          <input
            ref={dateInputRef}
            type="date"
            aria-label="出發日期"
            min={today}
            aria-invalid={isStartDatePast || !value.startDate ? 'true' : undefined}
            value={value.startDate}
            onClick={openDatePicker}
            onChange={(e) => update({ startDate: e.target.value })}
            className={`tactile-field tactile-date-input tabular-nums h-[52px] w-full min-w-0 py-2 pr-11 pl-3 text-lg ${
              isStartDatePast ? 'field-missing-ring' : ''
            }`}
          />
          <button
            type="button"
            aria-label="開啟出發日期月曆"
            onClick={openDatePicker}
            className="tactile-btn absolute top-1 right-0 z-10 flex items-center justify-center text-[var(--accent-primary)]"
          >
            <Calendar size={18} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
        <StepperRow
          label="玩幾天"
          name="旅遊天數"
          text={`${value.days} 天`}
          canDecrease={value.days > Math.max(1, segments.length)}
          canIncrease={value.days < 30}
          onStep={(delta) => setDays(value.days + delta)}
        />
        {segments.length > 1 && (
          <p className="tabular-nums mt-3 text-sm text-[var(--text-secondary)]">
            {segments.map((s) => `${REGION_LABELS[s.region]} ${s.days} 天`).join('、')}
          </p>
        )}
        {isStartDatePast ? (
          <p
            data-testid="start-date-past-warning"
            className="mt-3 text-sm font-semibold text-[var(--status-red-text)]"
          >
            出發日期不能早於今天
          </p>
        ) : (
          dateRangeSummary && (
            <p
              data-testid="trip-date-range-summary"
              className="tabular-nums mt-3 text-sm text-[var(--text-secondary)]"
            >
              {dateRangeSummary}
            </p>
          )
        )}
        {earlyBirdHint && (
          <p className="tabular-nums mt-3 text-sm text-[var(--accent-oat-text)]">{earlyBirdHint}</p>
        )}
      </>
    ),
    people: () => (
      <>
        {IDENTITY_META_LIST.map((meta) => {
          const count = value.group[meta.key];
          const isCompanion = meta.key === 'disabledCompanion';
          return (
            <StepperRow
              key={meta.key}
              label={meta.label}
              name={`${meta.label}人數`}
              hint={
                isCompanion && value.group.disabled === 0
                  ? `${meta.discountHint}（請先增加身心障礙旅客人數）`
                  : meta.discountHint
              }
              text={String(count)}
              canDecrease={count > 0}
              canIncrease={!isCompanion || count < value.group.disabled}
              onStep={(delta) => updateGroup(meta.key, delta)}
            />
          );
        })}
      </>
    ),
    budget: () => (
      <>
        <div className="flex items-center gap-3">
          <span className="font-semibold">NT$</span>
          <input
            type="number"
            inputMode="numeric"
            min={0}
            step={500}
            aria-label="每人預算上限"
            placeholder="例如 8000"
            value={value.budgetPerPersonTwd ?? ''}
            onChange={(e) => {
              const raw = e.target.value.trim();
              update({
                budgetPerPersonTwd: raw ? Math.max(0, Math.trunc(Number(raw) || 0)) : undefined,
              });
            }}
            className="tactile-field tabular-nums h-[60px] w-full px-4 text-[26px] font-bold"
          />
        </div>
        <p className="tabular-nums mt-3 text-sm text-[var(--text-secondary)]">
          {totalPeople > 0 && value.budgetPerPersonTwd
            ? `${totalPeople} 人合計約 NT$ ${(value.budgetPerPersonTwd * totalPeople).toLocaleString('zh-TW')}`
            : '包含交通、住宿、門票和吃飯。'}
        </p>
      </>
    ),
    lodging: () => (
      <>
        <div className="grid sm:grid-cols-2">
          {LODGING_OPTIONS.map((tier) => (
            <Choice
              key={tier.value}
              label={tier.label}
              hint={tier.priceHint}
              selected={value.lodgingTier === tier.value}
              onClick={() => {
                const next: LodgingTier = tier.value;
                if (next === 'none') pick({ lodgingTier: next, roomCount: undefined });
                else update({ lodgingTier: next });
              }}
            />
          ))}
        </div>
        {hasRooms && (
          <StepperRow
            label="需要幾間房"
            name="房間數"
            hint={totalPeople > 0 ? `目前 ${totalPeople} 人同行` : undefined}
            text={value.roomCount ? `${value.roomCount} 間` : '請選'}
            canDecrease={(value.roomCount ?? 0) > 1}
            canIncrease
            onStep={(delta) => update({ roomCount: Math.max(1, (value.roomCount ?? 0) + delta) })}
          />
        )}
      </>
    ),
    transport: () => (
      <div className="grid sm:grid-cols-2">
        {TRANSPORT_OPTIONS.map((opt) => (
          <Choice
            key={opt.value}
            label={opt.label}
            hint={opt.hint}
            selected={value.preferredTransport.includes(opt.value)}
            onClick={() => toggleTransport(opt.value)}
          />
        ))}
      </div>
    ),
    pace: () => (
      <>
        <div className="grid">
          {PACE_OPTIONS.map((p) => (
            <Choice
              key={p.value}
              label={p.label}
              hint={p.description}
              selected={value.pace === p.value}
              onClick={() => {
                setAutoPaceHint(null);
                pick({ pace: p.value });
              }}
            />
          ))}
        </div>
        <button
          type="button"
          onClick={handleSmartDecidePace}
          className="tactile-btn mt-2 text-sm font-semibold text-[var(--accent-primary-deep)] underline underline-offset-4"
        >
          幫我決定節奏
        </button>
        {autoPaceHint && (
          <p role="status" className="text-sm text-[var(--text-secondary)]">
            {autoPaceHint}
          </p>
        )}
      </>
    ),
    style: () => (
      <>
        <p className="mb-3 text-sm text-[var(--text-secondary)]">最多選兩個，行程會照這個排。</p>
        <div role="group" aria-label="這趟的重點" className="grid sm:grid-cols-2">
          {TRIP_FOCUS_OPTIONS.map((opt) => (
            <Choice
              key={opt.value}
              label={opt.label}
              hint={opt.description}
              selected={Boolean(value.tripFocus?.includes(opt.value))}
              onClick={() => toggleFocus(opt.value)}
            />
          ))}
        </div>
        <h4 className="mt-8 border-b border-[var(--border-strong)] pb-2 text-sm text-[var(--text-secondary)]">
          想再細調才看下面，不選也可以
        </h4>
        <div role="group" aria-label="美食和景點的比例" className="grid">
          {FOOD_BALANCE_OPTIONS.map((opt) => (
            <Choice
              key={opt.value}
              label={opt.label}
              hint={opt.description}
              selected={value.foodBalance === opt.value}
              onClick={() =>
                update({ foodBalance: value.foodBalance === opt.value ? undefined : opt.value })
              }
            />
          ))}
        </div>
        <h4
          id="trip-interest-title"
          className="mt-8 border-b border-[var(--border-strong)] pb-2 text-sm text-[var(--text-secondary)]"
        >
          喜歡哪幾類，可以選好幾個，會優先排
        </h4>
        <div role="group" aria-labelledby="trip-interest-title" className="grid grid-cols-2">
          {INTEREST_OPTIONS.map((opt) => (
            <Choice
              key={opt.label}
              label={opt.label}
              selected={hasInterest(opt.tags)}
              onClick={() => toggleInterest(opt.tags)}
            />
          ))}
        </div>
        <h4 className="mt-8 border-b border-[var(--border-strong)] pb-2 text-sm text-[var(--text-secondary)]">
          幾點吃飯，餐廳會盡量排在這個時間
        </h4>
        <div className="mt-3 grid grid-cols-2 gap-4">
          {MEAL_TIME_FIELDS.map(({ meal, label, times }) => (
            <label key={meal} className="block font-semibold">
              {label}
              <select
                value={mealTimes[meal]}
                onChange={(e) => setMealTime(meal, e.target.value)}
                className="tactile-field tabular-nums mt-2 w-full px-3 text-base font-normal"
              >
                {times.map((time) => (
                  <option key={time} value={time}>
                    {time}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </>
    ),
    mustVisit: () =>
      value.destination ? (
        <MustVisitPicker
          key={segments.map((s) => s.region).join()}
          regions={segments.map((s) => s.region)}
          days={value.days}
          value={value.mustVisit ?? []}
          onChange={(next) => update({ mustVisit: next.length > 0 ? next : undefined })}
        />
      ) : (
        <button
          type="button"
          onClick={() => goTo('destination')}
          className="tactile-btn font-semibold text-[var(--accent-primary-deep)] underline underline-offset-4"
        >
          先選目的地，才找得到景點
        </button>
      ),
    more: () => (
      <>
        <StepperRow
          label="其中幾位設籍離島"
          name="設籍離島人數"
          hint="澎湖、金門、馬祖、綠島、蘭嶼、琉球居民有居民票價"
          text={String(value.group.offshoreResidentCount)}
          canDecrease={value.group.offshoreResidentCount > 0}
          canIncrease={value.group.offshoreResidentCount < totalPeople}
          onStep={(delta) => updateGroup('offshoreResidentCount', delta)}
        />
        <label className="block border-b border-[var(--border-strong)] py-4 font-semibold">
          已持有的 TPASS 通勤月票
          <select
            value={value.passes.tpassRegion ?? 'none'}
            onChange={(e) =>
              update({
                passes: {
                  ...value.passes,
                  tpassRegion: e.target.value as NonNullable<TripInput['passes']['tpassRegion']>,
                },
              })
            }
            className="tactile-field mt-2 w-full px-3 text-base font-normal"
          >
            {TPASS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block border-b border-[var(--border-strong)] py-4 font-semibold">
          敬老／愛心卡發卡縣市（選填）
          <input
            type="text"
            placeholder="例如：台北市"
            value={value.passes.seniorCardCounty ?? ''}
            onChange={(e) =>
              update({
                passes: {
                  ...value.passes,
                  seniorCardCounty: e.target.value.trim() || undefined,
                },
              })
            }
            className="tactile-field mt-2 w-full px-3 text-base font-normal"
          />
        </label>
        <label className="flex min-h-[60px] cursor-pointer items-center justify-between gap-4 border-b border-[var(--border-strong)] py-3 font-semibold">
          遇到下雨或風浪大，優先換成室內景點
          <input
            type="checkbox"
            checked={Boolean(value.avoidRainOutdoor)}
            onChange={(e) => update({ avoidRainOutdoor: e.target.checked })}
            className="h-6 w-6 shrink-0 accent-[var(--accent-primary)]"
          />
        </label>
      </>
    ),
  };

  return (
    <form
      onSubmit={handleSubmit}
      aria-label="旅遊條件"
      noValidate
      className="grid gap-x-16 gap-y-10 pb-16 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]"
    >
      <div>
        <p className="trip-sentence font-bold">
          從{word('origin', '出發地', value.origin ? ORIGIN_LABELS[value.origin] : '哪裡', !value.origin)}
          出發，
          {word('dates', '出發日期', value.startDate ? `${month}/${date}` : '哪天', isMissing('dates'))}
          去
          {word(
            'destination',
            '目的地',
            destinationWord,
            !value.destination
          )}
          玩{word('dates', '天數', value.startDate || value.route ? `${value.days} 天` : '幾天', isMissing('dates'), '，')}
          {word('people', '人數', totalPeople > 0 ? `${totalPeople} 個人` : '幾個人', isMissing('people'), '，')}
          每人
          {word(
            'budget',
            '預算',
            value.budgetPerPersonTwd
              ? `${value.budgetPerPersonTwd.toLocaleString('zh-TW')} 元`
              : '多少錢',
            isMissing('budget'),
            '。'
          )}
        </p>
        <p className="trip-sentence trip-sentence--small mt-6 font-bold">
          這趟重點是{word('style', '重點', styleWord, isMissing('style'), '，')}
          {value.lodgingTier === 'none' ? '' : '住'}
          {word('lodging', '住宿', lodgingWord, isMissing('lodging'), '，')}交通用
          {word(
            'transport',
            '交通工具',
            transportNames.length === 0
              ? '什麼'
              : transportNames.length <= 2
                ? transportNames.join('、')
                : `${transportNames[0]}等 ${transportNames.length} 種`,
            isMissing('transport'),
            '，'
          )}
          步調
          {word(
            'pace',
            '步調',
            PACE_OPTIONS.find((p) => p.value === value.pace)?.label ?? '快或慢',
            isMissing('pace'),
            '。'
          )}
        </p>
        <p className="trip-sentence trip-sentence--small mt-2 font-bold">
          一定要去
          {word(
            'mustVisit',
            '一定要去的地方',
            mustVisitCount > 0 ? `${mustVisitCount} 個地方` : '（還沒指定）',
            false,
            '。'
          )}
        </p>

        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
          <button
            ref={submitRef}
            type="submit"
            className="tactile-btn min-h-[56px] rounded-[var(--radius-control)] bg-[var(--accent-primary)] px-7 text-lg font-bold text-white hover:bg-[var(--accent-primary-hover)]"
          >
            開始排行程、算優惠
          </button>
          <button
            type="button"
            aria-expanded={openField === 'more'}
            aria-controls="trip-field-panel"
            onClick={() => goTo(openField === 'more' ? null : 'more')}
            className="tactile-btn font-semibold text-[var(--accent-primary-deep)] underline decoration-[var(--border-strong)] underline-offset-4"
          >
            更多條件
          </button>
        </div>
        {validationError ? (
          <p role="alert" className="mt-3 font-semibold text-[var(--status-red-text)]">
            {validationError}
          </p>
        ) : (
          missing.length > 0 && (
            <p className="tabular-nums mt-3 text-sm text-[var(--text-secondary)]">
              還有 {missing.length} 項沒填，點句子裡的詞就能改。
            </p>
          )
        )}
      </div>

      <div id="trip-field-panel">
        {openField && (
          <section aria-labelledby="trip-field-title" className="scroll-mt-20">
            <div className="mb-4 flex items-center justify-between gap-4">
              <h3
                ref={panelTitleRef}
                id="trip-field-title"
                tabIndex={-1}
                className="scroll-mt-20 text-[22px] font-bold outline-none"
              >
                {FIELD_TITLES[openField]}
              </h3>
              <button
                type="button"
                onClick={() => goTo(missing.find((m) => m.field !== openField)?.field ?? null)}
                className="tactile-btn rounded-[var(--radius-control)] border border-[var(--accent-primary)] px-5 font-semibold text-[var(--accent-primary-deep)] hover:bg-[var(--accent-soft)]"
              >
                好了
              </button>
            </div>
            {panels[openField]()}
          </section>
        )}
      </div>
    </form>
  );
}
