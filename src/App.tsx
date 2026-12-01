import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Calendar,
  CalendarPlus,
  Compass,
  ExternalLink,
  MapPin,
  Printer,
  RefreshCw,
  Share2,
  TrainFront,
  Umbrella,
  Users,
  Wallet,
} from 'lucide-react';
import type { IdentityKey, SeaRiskLevel, TripInput, TripPlanResult } from '../schema/trip';
import { CURATED_SPOTS, REGION_LABELS } from '../data/curated';
import holidaysData from '../data/static/holidays.json';
import {
  generateCompleteTripPlan,
  generateIcsCalendar,
  reorderDayStops,
  replaceStopWithNearbyBackup,
  toggleRainBackup,
} from '../engine';
import { parseSeaRisk } from '../services/cwa';
import { TripMap } from './components/TripMap';
import { TripPlannerForm } from './components/TripPlannerForm';

const STORAGE_KEY = 'tw-travel-plan-offline-v1';

const IDENTITY_LABELS: Record<IdentityKey, string> = {
  adult: '一般成人',
  collegeStudent: '大專生',
  senior65Plus: '65 歲以上長輩',
  child3To12: '3–12 歲孩童',
  infantUnder3: '未滿 3 歲幼兒',
  disabledWithCompanion: '愛心／陪伴票',
};

const PRESET_INPUTS: Array<{ id: string; title: string; input: TripInput }> = [
  {
    id: 'penghu',
    title: '台北 → 澎湖 3 天 2 夜',
    input: {
      origin: 'taipei_keelung',
      destination: 'penghu',
      startDate: '2026-06-19',
      days: 3,
      budgetPerPersonTwd: 12000,
      lodgingTier: 'standard',
      roomCount: 2,
      group: {
        adult: 2,
        collegeStudent: 1,
        senior65Plus: 1,
        child3To12: 0,
        infantUnder3: 0,
        disabledWithCompanion: 0,
        offshoreResident: false,
      },
      passes: { seniorCardCounty: '台北市', tpassRegion: 'none' },
      preferredTransport: ['domestic_air', 'rental_car'],
      pace: 'balanced',
      avoidRainOutdoor: true,
    },
  },
  {
    id: 'xiaoliuqiu',
    title: '高雄 → 小琉球 2 天 1 夜',
    input: {
      origin: 'kaohsiung',
      destination: 'xiaoliuqiu',
      startDate: '2026-12-12',
      days: 2,
      budgetPerPersonTwd: 5500,
      lodgingTier: 'standard',
      roomCount: 2,
      group: {
        adult: 2,
        collegeStudent: 2,
        senior65Plus: 0,
        child3To12: 0,
        infantUnder3: 0,
        disabledWithCompanion: 0,
        offshoreResident: false,
      },
      passes: { tpassRegion: 'south' },
      preferredTransport: ['ferry', 'scooter'],
      pace: 'balanced',
      avoidRainOutdoor: true,
    },
  },
  {
    id: 'tainan',
    title: '台中 → 台南 2 天 1 夜',
    input: {
      origin: 'taichung_changhua_nantou',
      destination: 'tainan',
      startDate: '2026-12-05',
      days: 2,
      budgetPerPersonTwd: 6000,
      lodgingTier: 'standard',
      roomCount: 2,
      group: {
        adult: 2,
        collegeStudent: 2,
        senior65Plus: 0,
        child3To12: 0,
        infantUnder3: 0,
        disabledWithCompanion: 0,
        offshoreResident: false,
      },
      passes: { tpassRegion: 'central' },
      preferredTransport: ['hsr', 'tra', 'taiwan_tourist_shuttle', 'youbike'],
      pace: 'balanced',
      avoidRainOutdoor: false,
    },
  },
  {
    id: 'hualien_taitung',
    title: '台北 → 花東 3 天 2 夜',
    input: {
      origin: 'taipei_keelung',
      destination: 'hualien_taitung',
      startDate: '2026-11-20',
      days: 3,
      budgetPerPersonTwd: 9000,
      lodgingTier: 'standard',
      roomCount: 2,
      group: {
        adult: 2,
        collegeStudent: 0,
        senior65Plus: 1,
        child3To12: 1,
        infantUnder3: 0,
        disabledWithCompanion: 0,
        offshoreResident: false,
      },
      passes: { tpassRegion: 'none' },
      preferredTransport: ['tra', 'rental_car'],
      pace: 'relaxed',
      avoidRainOutdoor: true,
    },
  },
];

function getSeaForecastForLevel(level: SeaRiskLevel) {
  if (level === 'red') return parseSeaRisk(2.7);
  if (level === 'amber') return parseSeaRisk(1.8);
  return parseSeaRisk(0.9);
}

export function App() {
  const [selectedPresetId, setSelectedPresetId] = useState<string>('penghu');
  const [input, setInput] = useState<TripInput>(PRESET_INPUTS[0].input);
  const [seaLevel, setSeaLevel] = useState<SeaRiskLevel>('green');
  const [plan, setPlan] = useState<TripPlanResult>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        return JSON.parse(saved) as TripPlanResult;
      }
    } catch {
      // 忽略無效本地快取
    }
    return generateCompleteTripPlan(
      PRESET_INPUTS[0].input,
      CURATED_SPOTS,
      holidaysData,
      getSeaForecastForLevel('green')
    );
  });
  const [selectedDayIndex, setSelectedDayIndex] = useState(1);
  const [copiedShare, setCopiedShare] = useState(false);

  // 自動儲存離線快取供沒網路時閱讀
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(plan));
    } catch {
      // 忽略容量限制
    }
  }, [plan]);

  const recomputePlan = (nextInput: TripInput, nextSeaLevel: SeaRiskLevel) => {
    const isOffshore = [
      'penghu',
      'xiaoliuqiu',
      'kinmen',
      'matsu',
      'green_island',
      'orchid_island',
    ].includes(nextInput.destination);
    const sea = isOffshore ? getSeaForecastForLevel(nextSeaLevel) : undefined;
    const nextPlan = generateCompleteTripPlan(nextInput, CURATED_SPOTS, holidaysData, sea);
    setPlan(nextPlan);
    setSelectedDayIndex((prev) => Math.min(prev, nextPlan.days.length));
  };

  const handleSelectPreset = (preset: (typeof PRESET_INPUTS)[number]) => {
    setSelectedPresetId(preset.id);
    setInput(preset.input);
    setSelectedDayIndex(1);
    recomputePlan(preset.input, seaLevel);
  };

  const handleChangeInput = (nextInput: TripInput) => {
    setSelectedPresetId('');
    setInput(nextInput);
    recomputePlan(nextInput, seaLevel);
  };

  const handleChangeSeaLevel = (nextLevel: SeaRiskLevel) => {
    setSeaLevel(nextLevel);
    recomputePlan(input, nextLevel);
  };

  const activeDay =
    plan.days.find((d) => d.dayIndex === selectedDayIndex) ?? plan.days[0];
  const totalTravelers = plan.budget.perIdentitySplit.reduce(
    (sum, item) => sum + item.count,
    0
  );
  const isDayUsingRainBackup = activeDay.stops.some((s) => s.isUsingBackup);

  const handleDownloadIcs = () => {
    const icsText = generateIcsCalendar(plan);
    const blob = new Blob([icsText], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tw-trip-${plan.input.destination}-${plan.input.startDate}.ics`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleCopyShareSummary = async () => {
    const lines = [
      `${REGION_LABELS[plan.input.destination]} ${plan.input.days} 天（${plan.input.startDate} 出發）`,
      `總計 NT$ ${plan.budget.discountedTotalTwd.toLocaleString('zh-TW')}（已省 NT$ ${plan.budget.savedTotalTwd.toLocaleString('zh-TW')}）`,
      ...plan.budget.perIdentitySplit.map(
        (s) =>
          `${IDENTITY_LABELS[s.identity]} ×${s.count}：每人 NT$ ${s.totalPerPersonTwd.toLocaleString('zh-TW')}`
      ),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedShare(true);
      setTimeout(() => setCopiedShare(false), 1800);
    } catch {
      // 瀏覽器不支援剪貼簿時略過
    }
  };

  return (
    <div
      className="min-h-[100dvh] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
      style={{ paddingBottom: 'calc(24px + env(safe-area-inset-bottom))' }}
    >
      <header className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div className="mx-auto flex max-w-5xl flex-col gap-4 px-4 py-5 sm:px-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--accent-primary)]">
                <Compass size={22} strokeWidth={1.5} aria-hidden="true" />
              </span>
              <div>
                <h1 className="text-lg font-semibold tracking-tight">
                  台灣國內與離島旅遊規劃
                </h1>
                <p className="text-sm text-[var(--text-secondary)]">
                  出發地配對 · 混搭身分折價與 AA 分帳 · 海氣象雨備 · 離線外帶包
                </p>
              </div>
            </div>

            <div className="no-print flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleDownloadIcs}
                className="tactile-btn inline-flex items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm font-medium hover:bg-[var(--bg-canvas)]"
              >
                <CalendarPlus size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>匯出 .ics 行事曆</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="tactile-btn inline-flex items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm font-medium hover:bg-[var(--bg-canvas)]"
              >
                <Printer size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>列印行程</span>
              </button>
              <button
                type="button"
                onClick={handleCopyShareSummary}
                className="tactile-btn inline-flex items-center gap-2 rounded-[var(--radius-control)] border border-[var(--accent-primary)] bg-[var(--accent-soft)] px-3 py-2 text-sm font-medium text-[var(--text-primary)]"
              >
                <Share2 size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>{copiedShare ? '已複製明細' : '複製分帳摘要'}</span>
              </button>
            </div>
          </div>

          <nav aria-label="台灣熱門路線快速切換" className="no-print flex flex-wrap gap-2">
            {PRESET_INPUTS.map((preset) => {
              const isSelected = preset.id === selectedPresetId;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectPreset(preset)}
                  aria-pressed={isSelected}
                  className={`tactile-btn inline-flex items-center gap-2 rounded-[var(--radius-control)] border px-4 py-2 text-sm font-medium ${
                    isSelected
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-canvas)]'
                  }`}
                >
                  <MapPin size={16} strokeWidth={1.5} aria-hidden="true" />
                  <span>{preset.title}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      <main className="mx-auto flex max-w-5xl flex-col gap-6 px-4 pt-6 sm:px-6">
        {/* 互動行程設定表單 */}
        <TripPlannerForm
          input={input}
          seaLevel={seaLevel}
          onChangeInput={handleChangeInput}
          onChangeSeaLevel={handleChangeSeaLevel}
        />

        {/* 總覽指標列（單層平鋪、hairline 分隔） */}
        <section
          aria-label="行程總覽"
          className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
        >
          <div className="grid grid-cols-1 divide-y divide-[var(--border-subtle)] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            <div className="flex items-start gap-3 p-4">
              <Calendar
                size={20}
                strokeWidth={1.5}
                className="mt-0.5 text-[var(--accent-primary)]"
                aria-hidden="true"
              />
              <div>
                <p className="text-xs text-[var(--text-secondary)]">目的地與出發日</p>
                <p className="tabular-nums mt-1 text-base font-semibold">
                  {REGION_LABELS[plan.input.destination]} · {plan.input.days} 天
                </p>
                <p className="tabular-nums text-xs text-[var(--text-secondary)]">
                  {plan.input.startDate} 出發
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3 p-4">
              <Users
                size={20}
                strokeWidth={1.5}
                className="mt-0.5 text-[var(--accent-primary)]"
                aria-hidden="true"
              />
              <div>
                <p className="text-xs text-[var(--text-secondary)]">同行人數與模式</p>
                <p className="tabular-nums mt-1 text-base font-semibold">
                  共 {totalTravelers} 人混搭團
                </p>
                <p className="text-xs text-[var(--text-secondary)]">
                  {plan.modeUsed === 'ai_assisted'
                    ? '主機導讀輔助模式'
                    : '離線確定性規則模式'}
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3 p-4">
              <Wallet
                size={20}
                strokeWidth={1.5}
                className="mt-0.5 text-[var(--accent-primary)]"
                aria-hidden="true"
              />
              <div>
                <p className="text-xs text-[var(--text-secondary)]">優惠後全團總計</p>
                <p className="tabular-nums mt-1 text-base font-semibold">
                  NT$ {plan.budget.discountedTotalTwd.toLocaleString('zh-TW')}
                </p>
                <p className="tabular-nums text-xs text-[var(--accent-primary)]">
                  已省 NT$ {plan.budget.savedTotalTwd.toLocaleString('zh-TW')}
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* 警示與改期省錢建議 */}
        {(plan.reviewWarnings.length > 0 || plan.budget.weekdayShiftSavingHint) && (
          <section
            aria-label="行程提醒與省錢建議"
            className="divide-y divide-[var(--border-subtle)] rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
          >
            {plan.reviewWarnings.map((warning, idx) => (
              <div
                key={`${warning.code}-${idx}`}
                className={`flex items-start gap-3 px-4 py-3 text-sm ${
                  warning.severity === 'red'
                    ? 'bg-red-50 text-red-900'
                    : warning.severity === 'amber'
                    ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-text)]'
                    : 'bg-[var(--status-info-bg)] text-[var(--status-info-text)]'
                }`}
              >
                <AlertTriangle
                  size={18}
                  strokeWidth={1.5}
                  className="mt-0.5 shrink-0"
                  aria-hidden="true"
                />
                <span>{warning.message}</span>
              </div>
            ))}
            {plan.budget.weekdayShiftSavingHint && (
              <div className="flex flex-col gap-3 px-4 py-3 text-sm text-[var(--text-primary)] sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3">
                  <Calendar
                    size={18}
                    strokeWidth={1.5}
                    className="mt-0.5 shrink-0 text-[var(--accent-primary)]"
                    aria-hidden="true"
                  />
                  <span className="tabular-nums">
                    {plan.budget.weekdayShiftSavingHint.reason}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    handleChangeInput({
                      ...input,
                      startDate: plan.budget.weekdayShiftSavingHint!.suggestedStartDate,
                    })
                  }
                  className="no-print tactile-btn shrink-0 rounded-[var(--radius-control)] border border-[var(--accent-primary)] bg-[var(--accent-soft)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)]"
                >
                  套用建議日期
                </button>
              </div>
            )}
          </section>
        )}

        {/* 每日行程節點與地圖 */}
        <section
          aria-label="每日行程與路線地圖"
          className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              {plan.days.map((day) => {
                const active = day.dayIndex === activeDay.dayIndex;
                return (
                  <button
                    key={day.dayIndex}
                    type="button"
                    onClick={() => setSelectedDayIndex(day.dayIndex)}
                    aria-pressed={active}
                    className={`tactile-btn tabular-nums rounded-[var(--radius-control)] border px-4 py-2 text-sm font-medium ${
                      active
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-canvas)]'
                    }`}
                  >
                    第 {day.dayIndex} 天（{day.date.slice(5)}）
                  </button>
                );
              })}
            </div>

            <div className="no-print flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setPlan((prev) =>
                    toggleRainBackup(prev, activeDay.dayIndex, !isDayUsingRainBackup, holidaysData)
                  )
                }
                aria-pressed={isDayUsingRainBackup}
                className={`tactile-btn inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border px-3 py-2 text-xs font-medium ${
                  isDayUsingRainBackup
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-canvas)]'
                }`}
              >
                <Umbrella size={15} strokeWidth={1.5} aria-hidden="true" />
                <span>{isDayUsingRainBackup ? '切回室外原景點' : '一鍵切換當日雨備'}</span>
              </button>

              <a
                href={activeDay.googleMapsRouteUrl}
                target="_blank"
                rel="noreferrer"
                className="tactile-btn inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--accent-primary-hover)] hover:bg-[var(--bg-canvas)]"
              >
                <ExternalLink size={15} strokeWidth={1.5} aria-hidden="true" />
                <span>Google Maps 多點導航</span>
              </a>
            </div>
          </div>

          {/* 運具分段與備援連結 */}
          <div className="divide-y divide-[var(--border-subtle)]">
            {activeDay.legs.map((leg, i) => (
              <div
                key={`${leg.mode}-${i}`}
                className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  <TrainFront
                    size={18}
                    strokeWidth={1.5}
                    className="shrink-0 text-[var(--accent-primary)]"
                    aria-hidden="true"
                  />
                  <span>
                    {leg.from} → {leg.to}
                  </span>
                  {leg.sourceUrl && (
                    <a
                      href={leg.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs font-normal text-[var(--accent-primary-hover)] underline"
                    >
                      官網確認航班／船班
                    </a>
                  )}
                </div>
                <div className="tabular-nums flex flex-wrap items-center gap-3 text-xs text-[var(--text-secondary)]">
                  {leg.departureTime && (
                    <span>
                      {leg.departureTime}–{leg.arrivalTime}
                    </span>
                  )}
                  <span>含緩衝約 {leg.estimatedMinutes} 分</span>
                  {leg.discountNotes.length > 0 && (
                    <span>{leg.discountNotes[0]}</span>
                  )}
                </div>
              </div>
            ))}

            {/* 當日景點與 44px 微調按鈕 */}
            {activeDay.stops.map((stop, idx) => (
              <div
                key={stop.stopId}
                className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="tabular-nums inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent-primary)] text-xs font-bold text-white">
                      {idx + 1}
                    </span>
                    <span className="font-medium">{stop.spot.name}</span>
                    <span className="tabular-nums text-xs text-[var(--text-secondary)]">
                      {stop.startTime}–{stop.endTime}
                    </span>
                    {stop.isUsingBackup && (
                      <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-medium text-[var(--status-amber-text)]">
                        室內雨備中
                      </span>
                    )}
                  </div>
                  {stop.spot.tips && (
                    <p className="text-xs text-[var(--text-secondary)]">{stop.spot.tips}</p>
                  )}
                  {stop.backupSpot && !stop.isUsingBackup && (
                    <p className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                      <Umbrella size={14} strokeWidth={1.5} aria-hidden="true" />
                      <span>備妥雨備：{stop.backupSpot.name}</span>
                    </p>
                  )}
                </div>

                <div className="no-print flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    aria-label="上移順序"
                    disabled={idx === 0}
                    onClick={() =>
                      setPlan((prev) =>
                        reorderDayStops(prev, activeDay.dayIndex, idx, idx - 1, holidaysData)
                      )
                    }
                    className="tactile-btn inline-flex items-center justify-center rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[var(--text-primary)] disabled:opacity-40"
                  >
                    <ArrowUp size={16} strokeWidth={1.5} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label="下移順序"
                    disabled={idx === activeDay.stops.length - 1}
                    onClick={() =>
                      setPlan((prev) =>
                        reorderDayStops(prev, activeDay.dayIndex, idx, idx + 1, holidaysData)
                      )
                    }
                    className="tactile-btn inline-flex items-center justify-center rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[var(--text-primary)] disabled:opacity-40"
                  >
                    <ArrowDown size={16} strokeWidth={1.5} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setPlan((prev) =>
                        replaceStopWithNearbyBackup(
                          prev,
                          activeDay.dayIndex,
                          stop.stopId,
                          CURATED_SPOTS,
                          holidaysData
                        )
                      )
                    }
                    className="tactile-btn inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium hover:bg-[var(--bg-canvas)]"
                  >
                    <RefreshCw size={15} strokeWidth={1.5} aria-hidden="true" />
                    <span>換順路點</span>
                  </button>
                  <a
                    href={stop.googleMapsUrl}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`在地圖中開啟 ${stop.spot.name}`}
                    className="tactile-btn inline-flex items-center justify-center rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[var(--accent-primary-hover)] hover:bg-[var(--bg-canvas)]"
                  >
                    <MapPin size={16} strokeWidth={1.5} aria-hidden="true" />
                  </a>
                </div>
              </div>
            ))}
          </div>

          {/* 國土測繪中心 WMTS + Leaflet 地圖 */}
          <TripMap stops={activeDay.stops} dayIndex={activeDay.dayIndex} />
        </section>

        {/* AA 分帳明細 */}
        <section
          aria-label="身分優惠與 AA 分帳"
          className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
            <h2 className="text-base font-semibold">同團混搭身分 AA 分帳明細</h2>
            <span className="tabular-nums text-xs text-[var(--text-secondary)]">
              交通 NT$ {plan.budget.transportTwd.toLocaleString('zh-TW')} · 住宿 NT${' '}
              {plan.budget.lodgingTwd.toLocaleString('zh-TW')} · 餐飲門票 NT${' '}
              {plan.budget.activityAndFoodTwd.toLocaleString('zh-TW')}
            </span>
          </div>
          <div className="divide-y divide-[var(--border-subtle)]">
            {plan.budget.perIdentitySplit.map((share) => (
              <div
                key={share.identity}
                className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <span className="font-medium">{IDENTITY_LABELS[share.identity]}</span>
                  <span className="tabular-nums ml-2 text-sm text-[var(--text-secondary)]">
                    × {share.count} 人
                  </span>
                  <p className="tabular-nums mt-0.5 text-xs text-[var(--text-secondary)]">
                    交通 NT$ {share.transportPerPersonTwd.toLocaleString('zh-TW')} ＋ 住宿 NT${' '}
                    {share.lodgingPerPersonTwd.toLocaleString('zh-TW')} ＋ 活動飲食 NT${' '}
                    {share.activityPerPersonTwd.toLocaleString('zh-TW')}
                  </p>
                  {share.appliedDiscounts.length > 0 && (
                    <p className="mt-0.5 text-xs text-[var(--accent-primary-hover)]">
                      {share.appliedDiscounts.join(' · ')}
                    </p>
                  )}
                </div>
                <div className="tabular-nums text-sm font-semibold">
                  每人 NT$ {share.totalPerPersonTwd.toLocaleString('zh-TW')}
                </div>
              </div>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}

export default App;
