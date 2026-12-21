import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  Compass,
  CreditCard,
  Gauge,
  Hotel,
  Info,
  MapPin,
  Minus,
  Mountain,
  Plus,
  Ship,
  TrainFront,
  Umbrella,
  Users,
  Wallet,
  Wand2,
} from 'lucide-react';
import { REGION_SPOT_COUNTS } from '../../data/regions';
import {
  countTravelers,
  TripInputSchema,
  type IdentityKey,
  type LodgingTier,
  type OriginRegion,
  type RegionCode,
  type TransportPreference,
  type TripInput,
} from '../../schema/trip';
import {
  DESTINATION_OPTIONS,
  getEarlyBirdHint,
  IDENTITY_META_LIST,
  isOffshoreDestination,
  LODGING_OPTIONS,
  ORIGIN_OPTIONS,
  PACE_OPTIONS,
  REGION_LABELS,
  TPASS_OPTIONS,
  TRANSPORT_OPTIONS,
} from '../constants/labels';
import { sanitizeGroupCounts } from '../lib/engineAdapter';
import type { TripDraftInput } from '../types/mutations';

export type SurveyStep = 1 | 2 | 3 | 4;

interface SurveyWizardProps {
  value: TripDraftInput;
  missingFields: string[];
  activeStep?: SurveyStep;
  onStepChange?: (step: SurveyStep) => void;
  onChange: (next: TripDraftInput, clearedField?: string) => void;
  onBackToHub?: () => void;
  onSubmit: (validInput: TripInput) => void;
}

const STEP_META: ReadonlyArray<{
  step: SurveyStep;
  title: string;
  subtitle: string;
}> = [
  { step: 1, title: '1. 出發與目的地', subtitle: '出發日與本島離島' },
  { step: 2, title: '2. 同團身分、票卡', subtitle: '敬老學生與優惠卡' },
  { step: 3, title: '3. 預算與住宿', subtitle: '房型等級與預算' },
  { step: 4, title: '4. 交通・行程節奏', subtitle: '交通工具與慢活感' },
];

export function SurveyWizard({
  value,
  missingFields,
  activeStep: controlledStep,
  onStepChange,
  onChange,
  onBackToHub,
  onSubmit,
}: SurveyWizardProps) {
  const [internalStep, setInternalStep] = useState<SurveyStep>(1);
  const [destinationTier, setDestinationTier] = useState<
    'root' | 'mainland' | 'offshore'
  >('root');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [autoPaceHint, setAutoPaceHint] = useState<string | null>(null);
  const tabRefs = useRef<Partial<Record<SurveyStep, HTMLButtonElement | null>>>({});

  const step = controlledStep ?? internalStep;
  const setStep = (next: SurveyStep) => {
    setValidationError(null);
    setInternalStep(next);
    onStepChange?.(next);
  };

  useEffect(() => {
    tabRefs.current[step]?.scrollIntoView?.({
      behavior: 'smooth',
      inline: 'nearest',
      block: 'nearest',
    });
  }, [step]);

  const missingSet = useMemo(() => new Set(missingFields), [missingFields]);
  const totalPeople = countTravelers(value.group);
  const guardianCount =
    value.group.adult +
    value.group.collegeStudent +
    value.group.senior65Plus +
    value.group.disabled;

  const earlyBirdHint = useMemo(() => {
    if (!value.destination || !value.startDate) return null;
    return getEarlyBirdHint(value.startDate, value.destination);
  }, [value.startDate, value.destination]);

  const mainlandOptions = useMemo(
    () =>
      DESTINATION_OPTIONS.filter(
        (d) => !d.isOffshore && (REGION_SPOT_COUNTS[d.value] ?? 0) > 0
      ),
    []
  );
  const offshoreOptions = useMemo(
    () =>
      DESTINATION_OPTIONS.filter(
        (d) => d.isOffshore && (REGION_SPOT_COUNTS[d.value] ?? 0) > 0
      ),
    []
  );

  // 各步驟必填項目即時檢查，未完成前右下角主按鈕先停用並顯示柔和提示
  const step1Missing = useMemo(() => {
    const items: string[] = [];
    if (!value.origin) items.push('出發地');
    if (!value.startDate) items.push('出發日期');
    if (!value.destination) items.push('旅遊目的地');
    return items;
  }, [value.origin, value.startDate, value.destination]);

  const step2Missing = useMemo(() => {
    return guardianCount < 1
      ? ['至少 1 位成人、大專生、長輩或身障旅客']
      : [];
  }, [guardianCount]);

  const step3Missing = useMemo(() => {
    const items: string[] = [];
    if (
      value.budgetPerPersonTwd === undefined ||
      value.budgetPerPersonTwd <= 0
    ) {
      items.push('每人預算');
    }
    if (!value.lodgingTier) {
      items.push('住宿等級');
    } else if (
      value.lodgingTier !== 'none' &&
      (!value.roomCount || value.roomCount < 1)
    ) {
      items.push('房間數');
    }
    return items;
  }, [value.budgetPerPersonTwd, value.lodgingTier, value.roomCount]);

  const step4Missing = useMemo(() => {
    const items: string[] = [];
    if (value.preferredTransport.length === 0) items.push('至少 1 種交通工具');
    if (!value.pace) items.push('行程節奏');
    return items;
  }, [value.preferredTransport, value.pace]);

  const currentStepMissing =
    step === 1
      ? step1Missing
      : step === 2
        ? step2Missing
        : step === 3
          ? step3Missing
          : step4Missing;

  const allMissingForSubmit = useMemo(() => {
    const summary: string[] = [];
    if (step1Missing.length > 0) summary.push(`第 1 層（${step1Missing.join('、')}）`);
    if (step2Missing.length > 0) summary.push(`第 2 層（${step2Missing.join('、')}）`);
    if (step3Missing.length > 0) summary.push(`第 3 層（${step3Missing.join('、')}）`);
    if (step4Missing.length > 0) summary.push(`第 4 層（${step4Missing.join('、')}）`);
    return summary;
  }, [step1Missing, step2Missing, step3Missing, step4Missing]);

  const isNextOrSubmitDisabled =
    step < 4 ? currentStepMissing.length > 0 : allMissingForSubmit.length > 0;
  const activeHintText =
    step < 4
      ? currentStepMissing.length > 0
        ? currentStepMissing.length === 1 && currentStepMissing[0] === '出發地'
          ? '請先選擇出發地'
          : `請先填寫或點選：${currentStepMissing.join('、')}`
        : null
      : allMissingForSubmit.length > 0
        ? `請先完成尚缺項目：${allMissingForSubmit.join('；')}`
        : null;

  const updateOrigin = (origin: OriginRegion) => {
    setValidationError(null);
    onChange({ ...value, origin }, 'origin');
  };

  const updateDestination = (destination: RegionCode) => {
    setValidationError(null);
    const offshore = isOffshoreDestination(destination);
    let nextTransports = [...value.preferredTransport];
    if (
      offshore &&
      nextTransports.length > 0 &&
      !nextTransports.includes('domestic_air') &&
      !nextTransports.includes('ferry')
    ) {
      nextTransports = ['domestic_air', 'ferry', ...nextTransports];
    }
    onChange(
      {
        ...value,
        destination,
        preferredTransport: nextTransports,
      },
      'destination'
    );
  };

  const updateIdentityCount = (key: IdentityKey, delta: number) => {
    setValidationError(null);
    const current = value.group[key];
    const nextVal = Math.max(0, current + delta);
    const nextGroup = sanitizeGroupCounts({
      ...value.group,
      [key]: nextVal,
    });
    onChange({ ...value, group: nextGroup }, 'group');
  };

  const updateOffshoreResidentCount = (delta: number) => {
    setValidationError(null);
    const nextGroup = sanitizeGroupCounts({
      ...value.group,
      offshoreResidentCount: value.group.offshoreResidentCount + delta,
    });
    onChange({ ...value, group: nextGroup }, 'group');
  };

  const toggleTransport = (mode: TransportPreference) => {
    setValidationError(null);
    const exists = value.preferredTransport.includes(mode);
    const next = exists
      ? value.preferredTransport.filter((m) => m !== mode)
      : [...value.preferredTransport, mode];
    onChange({ ...value, preferredTransport: next }, 'preferredTransport');
  };

  const handleSmartDecidePace = () => {
    const hasSeniorOrKids =
      value.group.senior65Plus > 0 ||
      value.group.infantUnder3 > 0 ||
      value.group.disabled > 0;
    const recommended: TripInput['pace'] = hasSeniorOrKids ? 'relaxed' : 'balanced';
    onChange({ ...value, pace: recommended }, 'pace');
    setAutoPaceHint(
      hasSeniorOrKids
        ? '同行有長輩、幼兒或無障礙需求，已自動幫你選「慢活輕鬆」，轉乘與休息更從容。'
        : '依同行人數與天數，已自動幫你選「剛剛好」，兼顧招牌景點與在地美食。'
    );
  };

  const handleFinalSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (step < 4) {
      if (currentStepMissing.length === 0) {
        setStep((step + 1) as SurveyStep);
      }
      return;
    }

    const parsed = TripInputSchema.safeParse(value);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      setValidationError(
        firstIssue?.message ?? '部分旅遊條件尚未填寫完整，請檢查後再送出。'
      );
      const issueField = String(firstIssue?.path[0] ?? '');
      if (['origin', 'destination', 'startDate', 'days'].includes(issueField)) {
        setStep(1);
      } else if (issueField === 'group' || issueField === 'passes') {
        setStep(2);
      } else if (
        ['budgetPerPersonTwd', 'lodgingTier', 'roomCount'].includes(issueField)
      ) {
        setStep(3);
      } else {
        setStep(4);
      }
      return;
    }
    setValidationError(null);
    onSubmit(parsed.data);
  };

  const progressPercent = (step / 4) * 100;
  const hasSelectedDestination = value.destination !== undefined;
  const activeRegionIsOffshore = value.destination
    ? isOffshoreDestination(value.destination)
    : false;

  return (
    <form
      onSubmit={handleFinalSubmit}
      aria-label="四步驟旅遊條件引導表單"
      className="flex flex-col gap-7"
    >
      {/* 柔和膠囊進度條與四層步驟切換 */}
      <div className="morandi-card p-5 sm:px-7 sm:py-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="tabular-nums inline-flex items-center rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--accent-primary-deep)]">
              第 {step} 層 · 共 4 層
            </span>
          </div>
          <span className="text-xs text-[var(--text-secondary)]">
            {STEP_META[step - 1].subtitle}
          </span>
        </div>

        <div
          aria-hidden="true"
          className="mt-3.5 h-2 w-full overflow-hidden rounded-full bg-[var(--bg-muted)]"
        >
          <div
            className="h-full rounded-full bg-[var(--accent-primary)] transition-all duration-200 ease-out"
            style={{ width: `${progressPercent}%` }}
          />
        </div>

        <div
          role="tablist"
          aria-label="調查表步驟"
          className="mt-4 flex gap-2 overflow-x-auto pb-1"
        >
          {STEP_META.map((item) => {
            const isCurrent = step === item.step;
            return (
              <button
                key={item.step}
                ref={(el) => {
                  tabRefs.current[item.step] = el;
                }}
                type="button"
                role="tab"
                aria-selected={isCurrent}
                aria-current={isCurrent ? 'step' : undefined}
                onClick={() => setStep(item.step)}
                className={`editorial-tab tabular-nums inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center px-4 py-2 text-xs sm:text-sm ${
                  isCurrent
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] font-semibold text-white'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                {item.title}
              </button>
            );
          })}
        </div>
      </div>

      {/* Step 1: 出發地、出發日期天數、階層式目的地 */}
      {step === 1 && (
        <div className="flex flex-col gap-7">
          <section
            aria-label="出發地與日期天數"
            className="morandi-card overflow-hidden divide-y divide-[var(--border-subtle)]"
          >
            <div className="grid grid-cols-1 gap-4 px-5 py-5 sm:grid-cols-2 sm:items-center sm:px-7">
              <label
                htmlFor="origin-select"
                className="flex items-center gap-2.5 text-[15px] font-semibold text-[var(--text-primary)]"
              >
                <Compass
                  size={18}
                  strokeWidth={1.5}
                  className="text-[var(--accent-primary-deep)]"
                  aria-hidden="true"
                />
                <span>從哪裡出發</span>
              </label>
              <select
                id="origin-select"
                aria-label="從哪裡出發"
                value={value.origin ?? ''}
                onChange={(e) => {
                  const next = e.target.value;
                  if (!next) return;
                  updateOrigin(next as OriginRegion);
                }}
                className={`tactile-field w-full px-3.5 py-2.5 text-base ${
                  !value.origin ? 'text-[var(--text-muted)]' : ''
                } ${missingSet.has('origin') ? 'field-missing-ring' : ''}`}
              >
                <option value="" disabled>
                  請選擇出發地
                </option>
                {ORIGIN_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 gap-4 px-5 py-5 sm:grid-cols-2 sm:items-center sm:px-7">
              <label
                htmlFor="start-date-input"
                className="flex items-center gap-2.5 text-[15px] font-semibold text-[var(--text-primary)]"
              >
                <Calendar
                  size={18}
                  strokeWidth={1.5}
                  className="text-[var(--accent-primary-deep)]"
                  aria-hidden="true"
                />
                <span>出發日期與玩幾天</span>
              </label>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  id="start-date-input"
                  type="date"
                  aria-label="出發日期"
                  value={value.startDate}
                  onChange={(e) =>
                    onChange({ ...value, startDate: e.target.value }, 'startDate')
                  }
                  className={`tactile-field tabular-nums flex-1 px-3 py-2 text-base ${
                    missingSet.has('startDate') ? 'field-missing-ring' : ''
                  }`}
                />
                <div className="editorial-stepper">
                  <button
                    type="button"
                    aria-label="減少旅遊天數"
                    disabled={value.days <= 1}
                    onClick={() =>
                      onChange(
                        { ...value, days: Math.max(1, value.days - 1) },
                        'days'
                      )
                    }
                    className="editorial-stepper-btn"
                  >
                    <Minus size={16} strokeWidth={1.5} aria-hidden="true" />
                  </button>
                  <span className="tabular-nums min-w-[54px] border-x border-[var(--border-subtle)] px-2 text-center text-sm font-semibold text-[var(--text-primary)]">
                    {value.days} 天
                  </span>
                  <button
                    type="button"
                    aria-label="增加旅遊天數"
                    disabled={value.days >= 30}
                    onClick={() =>
                      onChange(
                        { ...value, days: Math.min(30, value.days + 1) },
                        'days'
                      )
                    }
                    className="editorial-stepper-btn"
                  >
                    <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>

            {earlyBirdHint && (
              <div className="tabular-nums flex items-start gap-2.5 bg-[var(--accent-oat-soft)] px-5 py-3.5 text-xs text-[var(--accent-oat-text)] sm:px-7">
                <Info
                  size={15}
                  strokeWidth={1.5}
                  className="mt-0.5 shrink-0"
                  aria-hidden="true"
                />
                <span>{earlyBirdHint}</span>
              </div>
            )}
          </section>

          {/* 階層感地點選擇：先顯示本島／離島兩大分類卡，點入才展開區域 */}
          <section
            aria-label="選擇旅遊目的地"
            className={`morandi-card p-5 sm:p-7 ${
              missingSet.has('destination')
                ? 'ring-2 ring-[var(--accent-primary)]'
                : ''
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-5">
              <div className="flex items-center gap-2.5 text-[15px] font-semibold text-[var(--text-primary)]">
                <MapPin
                  size={18}
                  strokeWidth={1.5}
                  className="text-[var(--accent-primary-deep)]"
                  aria-hidden="true"
                />
                <span>想去哪裡玩（必選）</span>
              </div>
              {value.destination ? (
                <span className="inline-flex items-center rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--accent-primary-deep)]">
                  已選擇：{REGION_LABELS[value.destination]}
                </span>
              ) : (
                <span className="inline-flex items-center rounded-full bg-[var(--accent-rose-soft)] px-3 py-1 text-xs font-medium text-[var(--accent-rose-text)]">
                  請從下方挑選目的地
                </span>
              )}
            </div>

            {destinationTier === 'root' && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setDestinationTier('mainland')}
                  className={`tactile-btn morandi-card-interactive flex flex-col items-start justify-between gap-4 p-5 text-left ${
                    hasSelectedDestination && !activeRegionIsOffshore
                      ? 'border-[var(--accent-primary)] bg-[#F3F7F4]'
                      : ''
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-primary-deep)]">
                      <Mountain size={20} strokeWidth={1.5} aria-hidden="true" />
                    </span>
                    <span className="tabular-nums rounded-full bg-[var(--accent-oat-soft)] px-3 py-1 text-xs font-medium text-[var(--accent-oat-text)]">
                      本島 {mainlandOptions.length} 區
                    </span>
                  </div>
                  <div>
                    <div className="text-base font-semibold text-[var(--text-primary)]">
                      台灣本島
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                      涵蓋台北、新北、基隆、桃園、新竹、苗栗、台中、彰化、南投、雲林、嘉義、台南、高雄、屏東、宜蘭與花東，雙鐵與台灣好行順路串聯。
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-primary-deep)]">
                    <span>挑選本島城市</span>
                    <ArrowRight size={14} strokeWidth={1.5} aria-hidden="true" />
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setDestinationTier('offshore')}
                  className={`tactile-btn morandi-card-interactive flex flex-col items-start justify-between gap-4 p-5 text-left ${
                    hasSelectedDestination && activeRegionIsOffshore
                      ? 'border-[var(--accent-primary)] bg-[#F3F7F4]'
                      : ''
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--accent-rose-soft)] text-[var(--accent-rose-text)]">
                      <Ship size={20} strokeWidth={1.5} aria-hidden="true" />
                    </span>
                    <span className="tabular-nums rounded-full bg-[var(--accent-rose-soft)] px-3 py-1 text-xs font-medium text-[var(--accent-rose-text)]">
                      {offshoreOptions.length} 大離島・含海象
                    </span>
                  </div>
                  <div>
                    <div className="text-base font-semibold text-[var(--text-primary)]">
                      離島跳島
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                      涵蓋澎湖、小琉球、金門、馬祖、綠島與蘭嶼，自動納入航班、船班與室內雨備。
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-rose-text)]">
                    <span>挑選離島地區</span>
                    <ArrowRight size={14} strokeWidth={1.5} aria-hidden="true" />
                  </span>
                </button>
              </div>
            )}

            {destinationTier !== 'root' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setDestinationTier('root')}
                    className="tactile-btn inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent-primary)]"
                  >
                    <ArrowLeft size={14} strokeWidth={1.5} aria-hidden="true" />
                    <span>返回選擇本島或離島</span>
                  </button>
                  <span className="text-xs font-semibold text-[var(--text-secondary)]">
                    {destinationTier === 'mainland'
                      ? '台灣本島旅遊區域'
                      : '台灣離島跳島區域'}
                  </span>
                </div>

                <div
                  className={`grid grid-cols-1 gap-3 ${
                    destinationTier === 'offshore' ? 'sm:grid-cols-3' : 'sm:grid-cols-2'
                  }`}
                >
                  {(destinationTier === 'mainland'
                    ? mainlandOptions
                    : offshoreOptions
                  ).map((dest) => {
                    const selected = value.destination === dest.value;
                    return (
                      <button
                        key={dest.value}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => updateDestination(dest.value)}
                        className={`tactile-btn morandi-card-interactive flex items-center justify-between gap-3 px-5 py-4 text-left ${
                          selected
                            ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]'
                            : 'bg-[var(--bg-surface)]'
                        }`}
                      >
                        <div>
                          <div className="text-[15px] font-semibold text-[var(--text-primary)]">
                            {dest.label}
                          </div>
                          <div className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                            {dest.subtitle}
                          </div>
                        </div>
                        {selected && (
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--accent-primary)] text-white">
                            <Check size={15} strokeWidth={1.5} aria-hidden="true" />
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Step 2: 同團混搭身分人數 + 離島設籍 + 優惠票卡 */}
      {step === 2 && (
        <div className="flex flex-col gap-7">
          <section
            aria-label="同團混搭身分人數"
            className={`morandi-card overflow-hidden divide-y divide-[var(--border-subtle)] ${
              missingSet.has('group') ? 'ring-2 ring-[var(--accent-primary)]' : ''
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-5 sm:px-7">
              <div className="flex items-center gap-2.5 text-[15px] font-semibold text-[var(--text-primary)]">
                <Users
                  size={18}
                  strokeWidth={1.5}
                  className="text-[var(--accent-primary-deep)]"
                  aria-hidden="true"
                />
                <span>同團混搭身分人數</span>
              </div>
              <span className="tabular-nums rounded-full bg-[var(--accent-oat-soft)] px-3.5 py-1 text-xs font-semibold text-[var(--accent-oat-text)]">
                目前共 {totalPeople} 人同行
              </span>
            </div>

            {IDENTITY_META_LIST.map((meta) => {
              const count = value.group[meta.key];
              const isCompanion = meta.key === 'disabledCompanion';
              const disableMinus =
                count <= 0 ||
                ([
                  'adult',
                  'collegeStudent',
                  'senior65Plus',
                  'disabled',
                ].includes(meta.key) &&
                  guardianCount <= 1 &&
                  count === 1);
              const disablePlus =
                isCompanion && count >= value.group.disabled;

              return (
                <div
                  key={meta.key}
                  className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-7"
                >
                  <div>
                    <div className="text-[15px] font-medium text-[var(--text-primary)]">
                      {meta.label}
                    </div>
                    <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      {meta.discountHint}
                      {isCompanion && value.group.disabled === 0
                        ? '（請先增加身心障礙旅客人數）'
                        : ''}
                    </div>
                  </div>

                  <div className="editorial-stepper self-start sm:self-auto">
                    <button
                      type="button"
                      aria-label={`減少${meta.label}人數`}
                      disabled={disableMinus}
                      onClick={() => updateIdentityCount(meta.key, -1)}
                      className="editorial-stepper-btn"
                    >
                      <Minus size={16} strokeWidth={1.5} aria-hidden="true" />
                    </button>
                    <output
                      aria-label={`${meta.label}人數`}
                      className="tabular-nums min-w-[44px] border-x border-[var(--border-subtle)] px-2 text-center text-base font-semibold text-[var(--text-primary)]"
                    >
                      {count}
                    </output>
                    <button
                      type="button"
                      aria-label={`增加${meta.label}人數`}
                      disabled={disablePlus}
                      onClick={() => updateIdentityCount(meta.key, 1)}
                      className="editorial-stepper-btn"
                    >
                      <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}

            <div className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-7">
              <div>
                <div className="text-[15px] font-medium text-[var(--text-primary)]">
                  其中幾位設籍離島（澎湖／金門／馬祖／綠島／蘭嶼／琉球）
                </div>
                <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  僅設籍離島本人享有居民票價，最多 {totalPeople} 位
                </div>
              </div>

              <div className="editorial-stepper self-start sm:self-auto">
                <button
                  type="button"
                  aria-label="減少設籍離島人數"
                  disabled={value.group.offshoreResidentCount <= 0}
                  onClick={() => updateOffshoreResidentCount(-1)}
                  className="editorial-stepper-btn"
                >
                  <Minus size={16} strokeWidth={1.5} aria-hidden="true" />
                </button>
                <output
                  aria-label="設籍離島人數"
                  className="tabular-nums min-w-[44px] border-x border-[var(--border-subtle)] px-2 text-center text-base font-semibold text-[var(--text-primary)]"
                >
                  {value.group.offshoreResidentCount}
                </output>
                <button
                  type="button"
                  aria-label="增加設籍離島人數"
                  disabled={value.group.offshoreResidentCount >= totalPeople}
                  onClick={() => updateOffshoreResidentCount(1)}
                  className="editorial-stepper-btn"
                >
                  <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
                </button>
              </div>
            </div>
          </section>

          <section
            aria-label="已持有的通勤月票與敬老卡"
            className="morandi-card overflow-hidden divide-y divide-[var(--border-subtle)]"
          >
            <div className="grid grid-cols-1 gap-4 px-5 py-5 sm:grid-cols-2 sm:items-center sm:px-7">
              <label
                htmlFor="tpass-select"
                className="flex items-center gap-2.5 text-[15px] font-semibold text-[var(--text-primary)]"
              >
                <CreditCard
                  size={18}
                  strokeWidth={1.5}
                  className="text-[var(--accent-primary-deep)]"
                  aria-hidden="true"
                />
                <span>已持有的 TPASS 通勤月票</span>
              </label>
              <select
                id="tpass-select"
                value={value.passes.tpassRegion ?? 'none'}
                onChange={(e) =>
                  onChange({
                    ...value,
                    passes: {
                      ...value.passes,
                      tpassRegion: e.target.value as NonNullable<
                        TripInput['passes']['tpassRegion']
                      >,
                    },
                  })
                }
                className="tactile-field w-full px-3.5 py-2.5 text-base"
              >
                {TPASS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 gap-4 px-5 py-5 sm:grid-cols-2 sm:items-center sm:px-7">
              <label
                htmlFor="senior-county-input"
                className="text-[15px] font-semibold text-[var(--text-primary)]"
              >
                敬老／愛心卡發卡縣市（選填）
              </label>
              <input
                id="senior-county-input"
                type="text"
                placeholder="例如：台北市、台中市、高雄市"
                value={value.passes.seniorCardCounty ?? ''}
                onChange={(e) => {
                  const trimmed = e.target.value.trim();
                  onChange({
                    ...value,
                    passes: {
                      ...value.passes,
                      seniorCardCounty: trimmed ? trimmed : undefined,
                    },
                  });
                }}
                className="tactile-field w-full px-3.5 py-2.5 text-base"
              />
            </div>
          </section>
        </div>
      )}

      {/* Step 3: 預算上限與住宿等級（自訂模式下空白未預選，由使用者親自填入） */}
      {step === 3 && (
        <section
          aria-label="預算與住宿等級"
          className="morandi-card overflow-hidden divide-y divide-[var(--border-subtle)]"
        >
          <div className="grid grid-cols-1 gap-4 px-5 py-6 sm:grid-cols-2 sm:items-center sm:px-7">
            <div>
              <label
                htmlFor="budget-per-person-input"
                className="flex items-center gap-2 text-[15px] font-semibold text-[var(--text-primary)]"
              >
                <Wallet
                  size={18}
                  strokeWidth={1.5}
                  className="text-[var(--accent-primary-deep)]"
                  aria-hidden="true"
                />
                <span>每人預算上限（新台幣）</span>
              </label>
              <p className="tabular-nums mt-1 text-xs text-[var(--text-secondary)]">
                {value.budgetPerPersonTwd !== undefined && value.budgetPerPersonTwd > 0
                  ? `目前同行 ${totalPeople} 人，全團合計約 NT$ ${(
                      value.budgetPerPersonTwd * totalPeople
                    ).toLocaleString('zh-TW')}`
                  : `填寫後將自動試算 ${totalPeople} 人全團預算`}
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="text-sm font-semibold text-[var(--text-secondary)]">
                NT$
              </span>
              <input
                id="budget-per-person-input"
                type="number"
                min={0}
                step={500}
                aria-label="每人預算上限"
                placeholder="請輸入每人預算，例如 8000"
                value={value.budgetPerPersonTwd ?? ''}
                onChange={(e) => {
                  const raw = e.target.value.trim();
                  if (!raw) {
                    onChange(
                      { ...value, budgetPerPersonTwd: undefined },
                      'budgetPerPersonTwd'
                    );
                    return;
                  }
                  const parsed = Math.max(0, Math.trunc(Number(raw) || 0));
                  onChange(
                    { ...value, budgetPerPersonTwd: parsed },
                    'budgetPerPersonTwd'
                  );
                }}
                className={`tactile-field tabular-nums w-full px-3.5 py-2 text-base placeholder:text-[var(--text-muted)] ${
                  missingSet.has('budgetPerPersonTwd') ? 'field-missing-ring' : ''
                }`}
              />
            </div>
          </div>

          <div className="px-5 py-6 sm:px-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 text-[15px] font-semibold text-[var(--text-primary)]">
                <Hotel
                  size={18}
                  strokeWidth={1.5}
                  className="text-[var(--accent-primary-deep)]"
                  aria-hidden="true"
                />
                <span>住宿等級</span>
              </div>
              {!value.lodgingTier && (
                <span className="text-xs text-[var(--accent-rose-text)]">
                  請選擇 1 種住宿安排
                </span>
              )}
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {LODGING_OPTIONS.map((tier) => {
                const selected = value.lodgingTier === tier.value;
                return (
                  <button
                    key={tier.value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      const nextTier: LodgingTier = tier.value;
                      onChange(
                        {
                          ...value,
                          lodgingTier: nextTier,
                          roomCount:
                            nextTier === 'none' ? undefined : value.roomCount,
                        },
                        'lodgingTier'
                      );
                    }}
                    className={`tactile-btn morandi-card-interactive flex items-center justify-between gap-2 px-4 py-3.5 text-left ${
                      selected
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]'
                        : 'bg-[var(--bg-surface)]'
                    }`}
                  >
                    <div>
                      <div className="text-sm font-semibold text-[var(--text-primary)]">
                        {tier.label}
                      </div>
                      <div className="tabular-nums mt-0.5 text-xs text-[var(--text-secondary)]">
                        {tier.priceHint}
                      </div>
                    </div>
                    {selected && (
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent-primary)] text-white">
                        <Check size={14} strokeWidth={1.5} aria-hidden="true" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {value.lodgingTier !== undefined && value.lodgingTier !== 'none' && (
            <div className="flex flex-col gap-3 px-5 py-6 sm:flex-row sm:items-center sm:justify-between sm:px-7">
              <div>
                <div className="text-[15px] font-semibold text-[var(--text-primary)]">
                  需要幾間房
                </div>
                <div className="tabular-nums mt-0.5 text-xs text-[var(--text-secondary)]">
                  目前同行 {totalPeople} 人，請點選房間數量（將依平假日係數計價）
                </div>
              </div>
              <div className="editorial-stepper self-start shrink-0 sm:self-auto">
                <button
                  type="button"
                  aria-label="減少房間數"
                  disabled={!value.roomCount || value.roomCount <= 1}
                  onClick={() =>
                    onChange(
                      {
                        ...value,
                        roomCount: Math.max(1, (value.roomCount ?? 1) - 1),
                      },
                      'roomCount'
                    )
                  }
                  className="editorial-stepper-btn"
                >
                  <Minus size={16} strokeWidth={1.5} aria-hidden="true" />
                </button>
                <span
                  className={`tabular-nums min-w-[66px] border-x border-[var(--border-subtle)] px-2 text-center text-sm font-semibold ${
                    value.roomCount
                      ? 'text-[var(--text-primary)]'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  {value.roomCount ? `${value.roomCount} 間` : '請選擇'}
                </span>
                <button
                  type="button"
                  aria-label="增加房間數"
                  onClick={() =>
                    onChange(
                      {
                        ...value,
                        roomCount: (value.roomCount ?? 0) + 1,
                      },
                      'roomCount'
                    )
                  }
                  className="editorial-stepper-btn"
                >
                  <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Step 4: 交通複選與行程節奏（未選擇前不預設，選滿後右下角提供送出排程） */}
      {step === 4 && (
        <div className="flex flex-col gap-7">
          <section
            aria-label="想搭的交通工具"
            className={`morandi-card p-5 sm:p-7 ${
              missingSet.has('preferredTransport')
                ? 'ring-2 ring-[var(--accent-primary)]'
                : ''
            }`}
          >
            <div className="flex items-center justify-between gap-2 pb-4">
              <div className="flex items-center gap-2.5 text-[15px] font-semibold text-[var(--text-primary)]">
                <TrainFront
                  size={18}
                  strokeWidth={1.5}
                  className="text-[var(--accent-primary-deep)]"
                  aria-hidden="true"
                />
                <span>想搭哪些交通工具</span>
              </div>
              <span className="text-xs text-[var(--text-secondary)]">
                可複選，至少選 1 項
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {TRANSPORT_OPTIONS.map((opt) => {
                const checked = value.preferredTransport.includes(opt.value);
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={checked}
                    onClick={() => toggleTransport(opt.value)}
                    className={`tactile-btn morandi-card-interactive flex items-center justify-between gap-3 px-5 py-3.5 text-left ${
                      checked
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]'
                        : 'bg-[var(--bg-surface)]'
                    }`}
                  >
                    <div>
                      <div className="text-[15px] font-semibold text-[var(--text-primary)]">
                        {opt.label}
                      </div>
                      <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                        {opt.hint}
                      </div>
                    </div>
                    {checked && (
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent-primary)] text-white">
                        <Check size={14} strokeWidth={1.5} aria-hidden="true" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          <section
            aria-label="行程節奏與雨備偏好"
            className={`morandi-card overflow-hidden divide-y divide-[var(--border-subtle)] ${
              missingSet.has('pace') ? 'ring-2 ring-[var(--accent-primary)]' : ''
            }`}
          >
            <div className="px-5 py-6 sm:px-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 text-[15px] font-semibold text-[var(--text-primary)]">
                  <Gauge
                    size={18}
                    strokeWidth={1.5}
                    className="text-[var(--accent-primary-deep)]"
                    aria-hidden="true"
                  />
                  <span>行程節奏偏好</span>
                </div>
                <button
                  type="button"
                  onClick={handleSmartDecidePace}
                  className="tactile-btn inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-oat-soft)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-oat-text)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent-primary-deep)]"
                >
                  <Wand2 size={14} strokeWidth={1.5} aria-hidden="true" />
                  <span>幫我決定節奏</span>
                </button>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                {PACE_OPTIONS.map((p) => {
                  const selected = value.pace === p.value;
                  return (
                    <button
                      key={p.value}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => {
                        setAutoPaceHint(null);
                        onChange({ ...value, pace: p.value }, 'pace');
                      }}
                      className={`tactile-btn morandi-card-interactive flex flex-col items-start justify-center px-4 py-4 text-left ${
                        selected
                          ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]'
                          : 'bg-[var(--bg-surface)]'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between">
                        <span className="text-sm font-semibold text-[var(--text-primary)]">
                          {p.label}
                        </span>
                        {selected && (
                          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--accent-primary)] text-white">
                            <Check size={13} strokeWidth={1.5} aria-hidden="true" />
                          </span>
                        )}
                      </div>
                      <span className="mt-1.5 text-xs font-normal leading-relaxed text-[var(--text-secondary)]">
                        {p.description}
                      </span>
                    </button>
                  );
                })}
              </div>

              {autoPaceHint && (
                <p className="mt-3 text-xs text-[var(--accent-primary-deep)]">
                  {autoPaceHint}
                </p>
              )}
            </div>

            <div className="px-5 py-5 sm:px-7">
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(value.avoidRainOutdoor)}
                onClick={() =>
                  onChange({
                    ...value,
                    avoidRainOutdoor: !value.avoidRainOutdoor,
                  })
                }
                className="tactile-btn flex w-full items-center justify-between gap-4 text-left"
              >
                <span className="flex items-center gap-2.5 text-[15px] font-medium text-[var(--text-primary)]">
                  <Umbrella
                    size={18}
                    strokeWidth={1.5}
                    className="shrink-0 text-[var(--accent-primary-deep)]"
                    aria-hidden="true"
                  />
                  <span>若遇東北季風浪大或降雨，優先替換室內展館雨備</span>
                </span>

                <span
                  aria-hidden="true"
                  className={`relative inline-flex h-8 w-[52px] shrink-0 items-center rounded-full p-0.5 transition-colors duration-150 ${
                    value.avoidRainOutdoor
                      ? 'bg-[var(--accent-primary)]'
                      : 'bg-[var(--bg-muted)]'
                  }`}
                >
                  <span
                    className={`inline-block h-7 w-7 rounded-full bg-white shadow-sm transition-transform duration-150 ${
                      value.avoidRainOutdoor ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>
            </div>
          </section>
        </div>
      )}

      {/* 驗證與缺漏小提示 */}
      {validationError && (
        <div
          role="alert"
          className="rounded-[20px] border border-[var(--accent-rose)] bg-[var(--accent-rose-soft)] px-5 py-3.5 text-sm text-[var(--accent-rose-text)]"
        >
          {validationError}
        </div>
      )}

      {activeHintText && (
        <p
          role="status"
          aria-live="polite"
          className="flex items-center justify-end gap-1.5 text-right text-xs font-medium text-[var(--accent-rose-text)]"
        >
          <Info size={14} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
          <span>{activeHintText}</span>
        </p>
      )}

      {/* 固定左右分邊底欄：左下為上一步／返回入口，右下在第 1–3 步只放「下一步 →」，第 4 步才變成「開始排行程、算優惠」 */}
      <div className="flex items-center justify-between gap-3 pt-1">
        <div>
          {step === 1 ? (
            onBackToHub && (
              <button
                type="button"
                onClick={onBackToHub}
                className="tactile-btn inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] hover:border-[var(--accent-primary)]"
              >
                <ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>返回入口</span>
              </button>
            )
          ) : (
            <button
              type="button"
              onClick={() => setStep((step - 1) as SurveyStep)}
              className="tactile-btn inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-2.5 text-sm font-medium text-[var(--text-primary)] hover:border-[var(--accent-primary)]"
            >
              <ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" />
              <span>上一步</span>
            </button>
          )}
        </div>

        <div>
          {step < 4 ? (
            <button
              key="wizard-next-btn"
              type="button"
              disabled={isNextOrSubmitDisabled}
              onClick={() => setStep((step + 1) as SurveyStep)}
              className="tactile-btn inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[var(--radius-control)] bg-[var(--accent-primary)] px-6 py-2.5 text-base font-semibold text-white shadow-sm hover:bg-[var(--accent-primary-hover)]"
            >
              <span>下一步</span>
              <ArrowRight size={17} strokeWidth={1.5} aria-hidden="true" />
            </button>
          ) : (
            <button
              key="wizard-submit-btn"
              type="submit"
              disabled={isNextOrSubmitDisabled}
              className="tactile-btn inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[var(--radius-control)] bg-[var(--accent-primary)] px-6 py-2.5 text-base font-semibold text-white shadow-sm hover:bg-[var(--accent-primary-hover)]"
            >
              <Check size={17} strokeWidth={1.5} aria-hidden="true" />
              <span>開始排行程、算優惠</span>
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
