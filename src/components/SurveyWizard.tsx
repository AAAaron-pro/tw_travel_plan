import { useMemo, useState, type FormEvent } from 'react';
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
  Plus,
  TrainFront,
  Umbrella,
  Users,
  Wand2,
} from 'lucide-react';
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
  TPASS_OPTIONS,
  TRANSPORT_OPTIONS,
} from '../constants/labels';
import { sanitizeGroupCounts } from '../lib/engineAdapter';

interface SurveyWizardProps {
  value: TripInput;
  missingFields: string[];
  activeStep?: 1 | 2 | 3;
  onStepChange?: (step: 1 | 2 | 3) => void;
  onChange: (next: TripInput, clearedField?: string) => void;
  onSubmit: (validInput: TripInput) => void;
}

const STEP_META: ReadonlyArray<{ step: 1 | 2 | 3; title: string; subtitle: string }> = [
  { step: 1, title: '1. 去哪玩・住幾晚', subtitle: '出發地與預算' },
  { step: 2, title: '2. 同團身分・票卡', subtitle: '混搭優惠人數' },
  { step: 3, title: '3. 交通・行程節奏', subtitle: '交通偏好與慢活' },
];

export function SurveyWizard({
  value,
  missingFields,
  activeStep: controlledStep,
  onStepChange,
  onChange,
  onSubmit,
}: SurveyWizardProps) {
  const [internalStep, setInternalStep] = useState<1 | 2 | 3>(1);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [autoPaceHint, setAutoPaceHint] = useState<string | null>(null);

  const step = controlledStep ?? internalStep;
  const setStep = (next: 1 | 2 | 3) => {
    setInternalStep(next);
    onStepChange?.(next);
  };

  const missingSet = useMemo(() => new Set(missingFields), [missingFields]);
  const totalPeople = countTravelers(value.group);
  const guardianCount =
    value.group.adult +
    value.group.collegeStudent +
    value.group.senior65Plus +
    value.group.disabled;
  const earlyBirdHint = useMemo(
    () => getEarlyBirdHint(value.startDate, value.destination),
    [value.startDate, value.destination]
  );

  const mainlandOptions = useMemo(
    () => DESTINATION_OPTIONS.filter((d) => !d.isOffshore),
    []
  );
  const offshoreOptions = useMemo(
    () => DESTINATION_OPTIONS.filter((d) => d.isOffshore),
    []
  );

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
    if (exists && value.preferredTransport.length <= 1) {
      setValidationError('至少要保留 1 種想搭的交通方式喔！');
      return;
    }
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
    const parsed = TripInputSchema.safeParse(value);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      setValidationError(
        firstIssue?.message ?? '部分旅遊條件尚未填寫完整，請檢查後再送出。'
      );
      const issueField = String(firstIssue?.path[0] ?? '');
      if (
        [
          'origin',
          'destination',
          'startDate',
          'days',
          'budgetPerPersonTwd',
          'lodgingTier',
          'roomCount',
        ].includes(issueField)
      ) {
        setStep(1);
      } else if (issueField === 'group' || issueField === 'passes') {
        setStep(2);
      } else {
        setStep(3);
      }
      return;
    }
    setValidationError(null);
    onSubmit(parsed.data);
  };

  return (
    <form
      onSubmit={handleFinalSubmit}
      aria-label="三步驟旅遊條件調查表"
      className="flex flex-col gap-7"
    >
      {/* 單行底線步驟切換（無膠囊、無灰底框） */}
      <div
        role="tablist"
        aria-label="調查表步驟"
        className="flex overflow-x-auto border-b border-[var(--border-subtle)]"
      >
        {STEP_META.map((item) => {
          const isCurrent = step === item.step;
          return (
            <button
              key={item.step}
              type="button"
              role="tab"
              aria-selected={isCurrent}
              onClick={() => setStep(item.step)}
              className="editorial-tab mr-6 flex shrink-0 items-baseline gap-2 pb-3 text-left last:mr-0 sm:mr-8"
            >
              <span className="tabular-nums text-sm">{item.title}</span>
              <span className="hidden text-xs font-normal text-[var(--text-muted)] sm:inline">
                {item.subtitle}
              </span>
            </button>
          );
        })}
      </div>

      {/* Step 1: 出發地、日期天數、本島／離島、預算與住宿 */}
      {step === 1 && (
        <div className="flex flex-col gap-7">
          <section
            aria-label="出發地與日期天數"
            className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)]"
          >
            <div className="grid grid-cols-1 gap-4 px-5 py-5 sm:grid-cols-2 sm:items-center sm:px-7">
              <label
                htmlFor="origin-select"
                className="flex items-center gap-2.5 text-[15px] font-semibold text-[var(--text-primary)]"
              >
                <Compass
                  size={18}
                  strokeWidth={1.5}
                  className="text-[var(--text-secondary)]"
                  aria-hidden="true"
                />
                <span>從哪裡出發</span>
              </label>
              <select
                id="origin-select"
                aria-label="從哪裡出發"
                value={value.origin}
                onChange={(e) => updateOrigin(e.target.value as OriginRegion)}
                className={`tactile-field w-full px-3.5 py-2.5 text-base ${
                  missingSet.has('origin') ? 'field-missing-ring' : ''
                }`}
              >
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
                  className="text-[var(--text-secondary)]"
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
              <div className="tabular-nums flex items-start gap-2.5 bg-[var(--bg-subtle)] px-5 py-3.5 text-xs text-[var(--text-secondary)] sm:px-7">
                <Info
                  size={15}
                  strokeWidth={1.5}
                  className="mt-0.5 shrink-0 text-[var(--text-secondary)]"
                  aria-hidden="true"
                />
                <span>{earlyBirdHint}</span>
              </div>
            )}
          </section>

          {/* 目的地（純白單層細線格，零巢狀卡片） */}
          <section
            aria-label="選擇旅遊目的地"
            className={`overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] ${
              missingSet.has('destination') ? 'ring-2 ring-[var(--accent-primary)]' : ''
            }`}
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-5 py-4 sm:px-7">
              <div className="flex items-center gap-2.5 text-[15px] font-semibold text-[var(--text-primary)]">
                <MapPin
                  size={18}
                  strokeWidth={1.5}
                  className="text-[var(--text-secondary)]"
                  aria-hidden="true"
                />
                <span>想去哪裡玩</span>
              </div>
              <span className="text-xs text-[var(--text-secondary)]">
                台灣本島 · 離島跳島
              </span>
            </div>

            <div className="bg-[var(--bg-subtle)] px-5 py-2.5 text-xs font-semibold text-[var(--text-secondary)] sm:px-7">
              台灣本島
            </div>
            <div className="grid grid-cols-1 divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] sm:grid-cols-2 sm:divide-x">
              {mainlandOptions.map((dest) => {
                const selected = value.destination === dest.value;
                return (
                  <button
                    key={dest.value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => updateDestination(dest.value)}
                    className={`tactile-btn flex items-center justify-between gap-3 px-5 py-3.5 text-left sm:px-7 ${
                      selected
                        ? 'bg-[var(--bg-subtle)]'
                        : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <div>
                      <div className="text-[15px] font-semibold text-[var(--text-primary)]">
                        {dest.label}
                      </div>
                      <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                        {dest.subtitle}
                      </div>
                    </div>
                    {selected && (
                      <Check
                        size={18}
                        strokeWidth={1.5}
                        className="shrink-0 text-[var(--text-primary)]"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-5 py-2.5 text-xs font-semibold text-[var(--text-secondary)] sm:px-7">
              離島跳島（自動納入金門澎湖馬祖航班與船班海象預警）
            </div>
            <div className="grid grid-cols-1 divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] sm:grid-cols-3 sm:divide-x">
              {offshoreOptions.map((dest) => {
                const selected = value.destination === dest.value;
                return (
                  <button
                    key={dest.value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => updateDestination(dest.value)}
                    className={`tactile-btn flex items-center justify-between gap-3 px-5 py-3.5 text-left ${
                      selected
                        ? 'bg-[var(--bg-subtle)]'
                        : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <div>
                      <div className="text-[15px] font-semibold text-[var(--text-primary)]">
                        {dest.label}
                      </div>
                      <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                        {dest.subtitle}
                      </div>
                    </div>
                    {selected && (
                      <Check
                        size={18}
                        strokeWidth={1.5}
                        className="shrink-0 text-[var(--text-primary)]"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          {/* 預算、住宿等級與房間數 */}
          <section
            aria-label="預算與住宿等級"
            className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)]"
          >
            <div className="grid grid-cols-1 gap-4 px-5 py-5 sm:grid-cols-2 sm:items-center sm:px-7">
              <div>
                <label
                  htmlFor="budget-per-person-input"
                  className="block text-[15px] font-semibold text-[var(--text-primary)]"
                >
                  每人預算上限（新台幣）
                </label>
                <p className="tabular-nums mt-0.5 text-xs text-[var(--text-secondary)]">
                  目前同行 {totalPeople} 人，全團合計約 NT${' '}
                  {(value.budgetPerPersonTwd * totalPeople).toLocaleString('zh-TW')}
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
                  value={value.budgetPerPersonTwd}
                  onChange={(e) => {
                    const parsed = Math.max(
                      0,
                      Math.trunc(Number(e.target.value) || 0)
                    );
                    onChange(
                      { ...value, budgetPerPersonTwd: parsed },
                      'budgetPerPersonTwd'
                    );
                  }}
                  className={`tactile-field tabular-nums w-full px-3.5 py-2 text-base ${
                    missingSet.has('budgetPerPersonTwd') ? 'field-missing-ring' : ''
                  }`}
                />
              </div>
            </div>

            <div className="px-5 py-5 sm:px-7">
              <div className="flex items-center gap-2.5 text-[15px] font-semibold text-[var(--text-primary)]">
                <Hotel
                  size={18}
                  strokeWidth={1.5}
                  className="text-[var(--text-secondary)]"
                  aria-hidden="true"
                />
                <span>住宿等級</span>
              </div>
              <div className="mt-3 grid grid-cols-1 divide-y divide-[var(--border-subtle)] overflow-hidden rounded-[var(--radius-control)] border border-[var(--border-subtle)] sm:grid-cols-2 sm:divide-x">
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
                              nextTier === 'none'
                                ? undefined
                                : (value.roomCount ??
                                  Math.max(1, Math.ceil(totalPeople / 2))),
                          },
                          'lodgingTier'
                        );
                      }}
                      className={`tactile-btn flex items-center justify-between gap-2 px-4 py-3 text-left ${
                        selected
                          ? 'bg-[var(--bg-subtle)]'
                          : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <div>
                        <div className="text-sm font-semibold text-[var(--text-primary)]">
                          {tier.label}
                        </div>
                        <div className="tabular-nums text-xs text-[var(--text-secondary)]">
                          {tier.priceHint}
                        </div>
                      </div>
                      {selected && (
                        <Check
                          size={17}
                          strokeWidth={1.5}
                          className="shrink-0 text-[var(--text-primary)]"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {value.lodgingTier !== 'none' && (
              <div className="flex items-center justify-between gap-4 px-5 py-5 sm:px-7">
                <div>
                  <div className="text-[15px] font-semibold text-[var(--text-primary)]">
                    需要幾間房
                  </div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    依房間數與平假日係數計價
                  </div>
                </div>
                <div className="editorial-stepper">
                  <button
                    type="button"
                    aria-label="減少房間數"
                    disabled={(value.roomCount ?? 1) <= 1}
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
                  <span className="tabular-nums min-w-[54px] border-x border-[var(--border-subtle)] px-2 text-center text-sm font-semibold text-[var(--text-primary)]">
                    {value.roomCount ?? 1} 間
                  </span>
                  <button
                    type="button"
                    aria-label="增加房間數"
                    onClick={() =>
                      onChange(
                        {
                          ...value,
                          roomCount: (value.roomCount ?? 1) + 1,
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
        </div>
      )}

      {/* Step 2: 同團混搭身分人數 + 離島設籍 + 優惠票卡 */}
      {step === 2 && (
        <div className="flex flex-col gap-7">
          <section
            aria-label="同團混搭身分人數"
            className={`overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)] ${
              missingSet.has('group') ? 'ring-2 ring-[var(--accent-primary)]' : ''
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4 sm:px-7">
              <div className="flex items-center gap-2.5 text-[15px] font-semibold text-[var(--text-primary)]">
                <Users
                  size={18}
                  strokeWidth={1.5}
                  className="text-[var(--text-secondary)]"
                  aria-hidden="true"
                />
                <span>同團混搭身分人數</span>
              </div>
              <span className="tabular-nums text-sm font-semibold text-[var(--text-primary)]">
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
                    <div className="text-xs text-[var(--text-secondary)]">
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
                <div className="text-xs text-[var(--text-secondary)]">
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
            className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)]"
          >
            <div className="grid grid-cols-1 gap-4 px-5 py-5 sm:grid-cols-2 sm:items-center sm:px-7">
              <label
                htmlFor="tpass-select"
                className="flex items-center gap-2.5 text-[15px] font-semibold text-[var(--text-primary)]"
              >
                <CreditCard
                  size={18}
                  strokeWidth={1.5}
                  className="text-[var(--text-secondary)]"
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

      {/* Step 3: 交通複選與行程節奏 */}
      {step === 3 && (
        <div className="flex flex-col gap-7">
          <section
            aria-label="想搭的交通工具"
            className={`overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] ${
              missingSet.has('preferredTransport')
                ? 'ring-2 ring-[var(--accent-primary)]'
                : ''
            }`}
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-5 py-4 sm:px-7">
              <div className="flex items-center gap-2.5 text-[15px] font-semibold text-[var(--text-primary)]">
                <TrainFront
                  size={18}
                  strokeWidth={1.5}
                  className="text-[var(--text-secondary)]"
                  aria-hidden="true"
                />
                <span>想搭哪些交通工具</span>
              </div>
              <span className="text-xs text-[var(--text-secondary)]">
                可複選，至少 1 項
              </span>
            </div>

            <div className="grid grid-cols-1 divide-y divide-[var(--border-subtle)] sm:grid-cols-2 sm:divide-x">
              {TRANSPORT_OPTIONS.map((opt) => {
                const checked = value.preferredTransport.includes(opt.value);
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={checked}
                    onClick={() => toggleTransport(opt.value)}
                    className={`tactile-btn flex items-center justify-between gap-3 px-5 py-3.5 text-left sm:px-7 ${
                      checked
                        ? 'bg-[var(--bg-subtle)]'
                        : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]'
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
                      <Check
                        size={18}
                        strokeWidth={1.5}
                        className="shrink-0 text-[var(--text-primary)]"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          <section
            aria-label="行程節奏與雨備偏好"
            className={`overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)] ${
              missingSet.has('pace') ? 'ring-2 ring-[var(--accent-primary)]' : ''
            }`}
          >
            <div className="px-5 py-5 sm:px-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 text-[15px] font-semibold text-[var(--text-primary)]">
                  <Gauge
                    size={18}
                    strokeWidth={1.5}
                    className="text-[var(--text-secondary)]"
                    aria-hidden="true"
                  />
                  <span>行程節奏偏好</span>
                </div>
                <button
                  type="button"
                  onClick={handleSmartDecidePace}
                  className="tactile-btn inline-flex items-center gap-1.5 px-2 text-xs font-semibold text-[var(--text-primary)] underline decoration-[var(--border-strong)] underline-offset-4 hover:text-[var(--text-secondary)]"
                >
                  <Wand2 size={15} strokeWidth={1.5} aria-hidden="true" />
                  <span>幫我決定節奏</span>
                </button>
              </div>

              <div className="mt-4 grid grid-cols-1 divide-y divide-[var(--border-subtle)] overflow-hidden rounded-[var(--radius-control)] border border-[var(--border-subtle)] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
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
                      className={`tactile-btn flex flex-col items-start justify-center px-4 py-3.5 text-left ${
                        selected
                          ? 'bg-[var(--bg-subtle)]'
                          : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between">
                        <span className="text-sm font-semibold text-[var(--text-primary)]">
                          {p.label}
                        </span>
                        {selected && (
                          <Check size={16} strokeWidth={1.5} aria-hidden="true" />
                        )}
                      </div>
                      <span className="mt-1 text-xs font-normal text-[var(--text-secondary)]">
                        {p.description}
                      </span>
                    </button>
                  );
                })}
              </div>

              {autoPaceHint && (
                <p className="mt-3 text-xs text-[var(--text-secondary)]">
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
                    className="shrink-0 text-[var(--text-secondary)]"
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

      {/* 驗證提醒與底欄（俐落 6px 純墨黑主按鈕＋無框輔助上下步） */}
      {validationError && (
        <div
          role="alert"
          className="border-l-2 border-[var(--status-amber-text)] bg-[var(--status-amber-bg)] px-4 py-3 text-sm text-[var(--status-amber-text)]"
        >
          {validationError}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="flex items-center gap-4">
          {step > 1 && (
            <button
              type="button"
              onClick={() => setStep((step - 1) as 1 | 2)}
              className="tactile-btn inline-flex items-center gap-1.5 px-2 text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" />
              <span>上一步</span>
            </button>
          )}
          {step < 3 && (
            <button
              type="button"
              onClick={() => setStep((step + 1) as 2 | 3)}
              className="tactile-btn inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
            >
              <span>下一步</span>
              <ArrowRight size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          )}
        </div>

        <button
          type="submit"
          className="tactile-btn inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[var(--radius-control)] bg-[var(--accent-primary)] px-6 py-2.5 text-base font-semibold text-white hover:bg-[var(--accent-primary-hover)] sm:w-auto"
        >
          <Check size={17} strokeWidth={1.5} aria-hidden="true" />
          <span>開始排行程、算優惠</span>
        </button>
      </div>
    </form>
  );
}
