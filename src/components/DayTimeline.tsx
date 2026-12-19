import {
  Accessibility,
  ArrowDown,
  ArrowUp,
  Bike,
  Bus,
  Car,
  ExternalLink,
  Home,
  MapPin,
  Plane,
  RefreshCw,
  Ship,
  TrainFront,
  Trash2,
  Umbrella,
  Waves,
} from 'lucide-react';
import type { DayPlan, TransportPreference } from '../../schema/trip';
import { TRANSPORT_LABELS, WEEKDAY_NAMES } from '../constants/labels';

interface DayTimelineProps {
  days: DayPlan[];
  activeDay: DayPlan;
  highlightedStopId?: string | null;
  feedbackMessage?: string | null;
  isReadOnlyShare?: boolean;
  onSelectDay: (dayIndex: number) => void;
  onFocusStop?: (stopId: string) => void;
  onReplaceStop: (dayIndex: number, stopId: string) => void;
  onMoveStop: (dayIndex: number, stopId: string, direction: 'up' | 'down') => void;
  onRemoveStop: (dayIndex: number, stopId: string) => void;
  onToggleStopRainBackup: (dayIndex: number, stopId: string) => void;
  onToggleDayRainBackup: (dayIndex: number, enableBackup: boolean) => void;
}

function TransportModeIcon({ mode }: { mode: TransportPreference }) {
  switch (mode) {
    case 'domestic_air':
      return <Plane size={18} strokeWidth={1.5} className="shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />;
    case 'ferry':
      return <Ship size={18} strokeWidth={1.5} className="shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />;
    case 'taiwan_tourist_shuttle':
      return <Bus size={18} strokeWidth={1.5} className="shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />;
    case 'rental_car':
      return <Car size={18} strokeWidth={1.5} className="shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />;
    case 'scooter':
    case 'youbike':
      return <Bike size={18} strokeWidth={1.5} className="shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />;
    case 'hsr':
    case 'tra':
    default:
      return <TrainFront size={18} strokeWidth={1.5} className="shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />;
  }
}

const CATEGORY_LABELS: Record<'sightseeing' | 'food' | 'indoor_backup' | 'lodging', string> = {
  sightseeing: '順路景點',
  food: '在地美食',
  indoor_backup: '室內雨備',
  lodging: '旅宿休息',
};

export function DayTimeline({
  days,
  activeDay,
  highlightedStopId,
  feedbackMessage,
  isReadOnlyShare = false,
  onSelectDay,
  onFocusStop,
  onReplaceStop,
  onMoveStop,
  onRemoveStop,
  onToggleStopRainBackup,
  onToggleDayRainBackup,
}: DayTimelineProps) {
  const hasDaySeaAlert =
    activeDay.seaRisk &&
    (activeDay.seaRisk.level === 'amber' || activeDay.seaRisk.level === 'red');
  const backupCapableStops = activeDay.stops.filter((s) => Boolean(s.backupSpot));
  const allUsingBackup =
    backupCapableStops.length > 0 &&
    backupCapableStops.every((s) => Boolean(s.isUsingBackup));

  return (
    <section
      aria-label="每日時間軸與微調"
      className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
    >
      {/* 天數切換分頁列（44px 觸控高度、8px 間距） */}
      <div
        role="tablist"
        aria-label="切換旅遊天數"
        className="flex flex-wrap items-center gap-2 border-b border-[var(--border-subtle)] px-4 py-3 sm:px-5"
      >
        {days.map((day) => {
          const isSelected = day.dayIndex === activeDay.dayIndex;
          const isSeaAlert =
            day.seaRisk && (day.seaRisk.level === 'amber' || day.seaRisk.level === 'red');
          return (
            <button
              key={day.dayIndex}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => onSelectDay(day.dayIndex)}
              className={`tactile-btn tabular-nums inline-flex items-center gap-2 rounded-[var(--radius-control)] border px-3.5 py-2 text-sm font-medium ${
                isSelected
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <span>
                第 {day.dayIndex} 天 · {day.date.slice(5)}（週{WEEKDAY_NAMES[day.weekday]}）
              </span>
              {isSeaAlert && (
                <Waves
                  size={15}
                  strokeWidth={1.5}
                  className="text-[var(--accent-primary)]"
                  aria-label="海象注意"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* 微調即時回饋橫條（不跳動捲動位置） */}
      {feedbackMessage && (
        <div
          role="status"
          aria-live="polite"
          className="tabular-nums border-b border-[var(--border-subtle)] bg-[var(--status-green-bg)] px-4 py-2.5 text-xs font-medium text-[var(--status-green-text)] sm:px-5"
        >
          {feedbackMessage}
        </div>
      )}

      {/* 海象黃紅燈橫幅 + 一鍵切換今日雨備 */}
      {hasDaySeaAlert && activeDay.seaRisk && (
        <div
          className={`flex flex-col justify-between gap-3 border-b border-[var(--border-subtle)] px-4 py-3.5 sm:flex-row sm:items-center sm:px-5 ${
            activeDay.seaRisk.level === 'red'
              ? 'bg-[var(--status-red-bg)] text-[var(--status-red-text)]'
              : 'bg-[var(--status-amber-bg)] text-[var(--status-amber-text)]'
          }`}
        >
          <div className="flex items-start gap-2.5 text-sm">
            <Waves size={18} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden="true" />
            <div>
              <div className="tabular-nums font-semibold">
                海象{activeDay.seaRisk.level === 'red' ? '紅燈停航警戒' : '黃燈風浪提醒'}
                {activeDay.seaRisk.waveHeightM !== undefined &&
                  `（預估浪高 ${activeDay.seaRisk.waveHeightM} 公尺）`}
              </div>
              {activeDay.seaRisk.warning && (
                <p className="mt-0.5 text-xs leading-relaxed">{activeDay.seaRisk.warning}</p>
              )}
            </div>
          </div>

          {!isReadOnlyShare && backupCapableStops.length > 0 && (
            <button
              type="button"
              aria-pressed={allUsingBackup}
              onClick={() => onToggleDayRainBackup(activeDay.dayIndex, !allUsingBackup)}
              className="tactile-btn inline-flex shrink-0 items-center justify-center gap-2 rounded-[var(--radius-control)] border border-[var(--accent-primary)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-semibold text-[var(--accent-text)] hover:bg-[var(--accent-soft)]"
            >
              <Umbrella size={16} strokeWidth={1.5} aria-hidden="true" />
              <span>{allUsingBackup ? '切回原訂戶外行程' : '一鍵切雨備'}</span>
            </button>
          )}
        </div>
      )}

      {/* 交通段清單 */}
      <div className="divide-y divide-[var(--border-subtle)]">
        {activeDay.legs.map((leg, idx) => (
          <div
            key={`${leg.mode}-${idx}`}
            className="bg-[var(--bg-subtle)] px-4 py-3.5 sm:px-5"
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2.5">
                <TransportModeIcon mode={leg.mode} />
                <div>
                  <div className="text-sm font-semibold text-[var(--text-primary)]">
                    <span className="mr-1.5 text-xs font-medium text-[var(--accent-text)]">
                      [{TRANSPORT_LABELS[leg.mode]}]
                    </span>
                    {leg.from} → {leg.to}
                  </div>
                  {leg.discountNotes.length > 0 && (
                    <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      {leg.discountNotes.map((n) => (n === 'roundtrip_leg' ? '去回程（時間為估計）' : n)).join(' · ')}
                    </p>
                  )}
                  {leg.seaRisk?.warning && (
                    <p className="tabular-nums mt-0.5 text-xs font-medium text-[var(--status-amber-text)]">
                      船班提醒：{leg.seaRisk.warning}
                    </p>
                  )}
                </div>
              </div>

              <div className="tabular-nums flex flex-wrap items-center gap-3 text-xs sm:text-sm">
                {leg.departureTime && leg.arrivalTime ? (
                  <span className="font-medium text-[var(--text-primary)]">
                    {leg.departureTime}–{leg.arrivalTime}（{leg.estimatedMinutes} 分）
                  </span>
                ) : (
                  <span className="text-[var(--text-secondary)]">
                    預估車程 {leg.estimatedMinutes} 分鐘
                  </span>
                )}
                <span className="font-semibold text-[var(--text-primary)]">
                  全團 NT$ {leg.groupTotalFareTwd.toLocaleString('zh-TW')}
                </span>
                {leg.sourceUrl && (
                  <a
                    href={leg.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="tactile-btn inline-flex items-center gap-1 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--accent-text)] hover:bg-[var(--accent-soft)]"
                  >
                    <span>查看船班公告</span>
                    <ExternalLink size={13} strokeWidth={1.5} aria-hidden="true" />
                  </a>
                )}
              </div>
            </div>
          </div>
        ))}

        {/* 每日景點時間軸與 44px 按鈕微調列 */}
        {activeDay.stops.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-[var(--text-secondary)] sm:px-5">
            當天暫無安排固定景點，可保留彈性逛街或回飯店休息。
          </div>
        ) : (
          activeDay.stops.map((stop, index) => {
            const isHighlighted = highlightedStopId === stop.stopId;
            const isFirst = index === 0;
            const isLast = index === activeDay.stops.length - 1;

            return (
              <article
                key={stop.stopId}
                id={`stop-card-${stop.stopId}`}
                className={`px-4 py-4 sm:px-5 ${
                  isHighlighted ? 'bg-[var(--status-amber-bg)]' : 'bg-[var(--bg-surface)]'
                }`}
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      aria-label={`在地圖標亮第 ${index + 1} 站：${stop.spot.name}`}
                      onClick={() => onFocusStop?.(stop.stopId)}
                      className="tactile-btn -m-1.5 inline-flex shrink-0 items-center justify-center rounded-full p-1.5"
                    >
                      <span
                        className={`tabular-nums inline-flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold text-white ${
                          isHighlighted
                            ? 'bg-[var(--accent-primary)]'
                            : 'bg-[var(--text-primary)]'
                        }`}
                      >
                        {index + 1}
                      </span>
                    </button>

                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-[var(--text-primary)]">
                          {stop.spot.name}
                        </h3>
                        <span className="text-xs font-medium text-[var(--accent-text)]">
                          {CATEGORY_LABELS[stop.spot.category]}
                        </span>
                        {stop.isUsingBackup && (
                          <span className="text-xs font-semibold text-[var(--status-green-text)]">
                            · 已啟用室內雨備
                          </span>
                        )}
                      </div>

                      <div className="tabular-nums mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-secondary)]">
                        <span className="font-medium text-[var(--text-primary)]">
                          {stop.startTime}–{stop.endTime}（停留 {stop.spot.stayMinutes} 分）
                        </span>
                        <span>
                          {stop.spot.estimatedCostTwd === 0
                            ? '免門票'
                            : `預估每人 NT$ ${stop.spot.estimatedCostTwd.toLocaleString('zh-TW')}`}
                        </span>
                        {stop.spot.isIndoor && (
                          <span className="inline-flex items-center gap-1">
                            <Home size={13} strokeWidth={1.5} aria-hidden="true" />
                            室內空間
                          </span>
                        )}
                        {stop.spot.wheelchairAndStrollerFriendly && (
                          <span className="inline-flex items-center gap-1">
                            <Accessibility size={13} strokeWidth={1.5} aria-hidden="true" />
                            無障礙／推車友善
                          </span>
                        )}
                      </div>

                      {stop.spot.tips && (
                        <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                          貼心提醒：{stop.spot.tips}
                        </p>
                      )}

                      {stop.backupSpot && (
                        <p className="mt-1.5 flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                          <Umbrella
                            size={14}
                            strokeWidth={1.5}
                            className="shrink-0 text-[var(--accent-primary)]"
                            aria-hidden="true"
                          />
                          <span>
                            {stop.isUsingBackup
                              ? `原訂戶外行程：${stop.backupSpot.name}`
                              : `配對室內雨備：${stop.backupSpot.name}`}
                          </span>
                        </p>
                      )}
                    </div>
                  </div>

                  <a
                    href={stop.googleMapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="tactile-btn inline-flex shrink-0 items-center gap-1.5 self-start rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                  >
                    <MapPin size={14} strokeWidth={1.5} aria-hidden="true" />
                    <span>單點地圖</span>
                  </a>
                </div>

                {/* 44px 按鈕微調列（相鄰間距 >= 8px，絕不依賴 hover，無跨天拖拉） */}
                {!isReadOnlyShare && (
                  <div
                    role="group"
                    aria-label={`${stop.spot.name}行程微調操作`}
                    className="no-print mt-3 flex flex-wrap items-center gap-2 pt-1"
                  >
                    <button
                      type="button"
                      aria-label={`換順路點：${stop.spot.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onReplaceStop(activeDay.dayIndex, stop.stopId);
                      }}
                      className="tactile-btn inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                    >
                      <RefreshCw size={15} strokeWidth={1.5} aria-hidden="true" />
                      <span>換順路點</span>
                    </button>

                    <button
                      type="button"
                      disabled={isFirst}
                      aria-label={`上移：${stop.spot.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onMoveStop(activeDay.dayIndex, stop.stopId, 'up');
                      }}
                      className="tactile-btn inline-flex items-center gap-1 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                    >
                      <ArrowUp size={15} strokeWidth={1.5} aria-hidden="true" />
                      <span>上移</span>
                    </button>

                    <button
                      type="button"
                      disabled={isLast}
                      aria-label={`下移：${stop.spot.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onMoveStop(activeDay.dayIndex, stop.stopId, 'down');
                      }}
                      className="tactile-btn inline-flex items-center gap-1 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                    >
                      <ArrowDown size={15} strokeWidth={1.5} aria-hidden="true" />
                      <span>下移</span>
                    </button>

                    {stop.backupSpot && (
                      <button
                        type="button"
                        aria-pressed={Boolean(stop.isUsingBackup)}
                        aria-label={`切雨備：${stop.spot.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleStopRainBackup(activeDay.dayIndex, stop.stopId);
                        }}
                        className={`tactile-btn inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border px-3.5 py-2 text-xs font-medium ${
                          stop.isUsingBackup
                            ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                        }`}
                      >
                        <Umbrella size={15} strokeWidth={1.5} aria-hidden="true" />
                        <span>{stop.isUsingBackup ? '切回原點' : '切雨備'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      aria-label={`刪除：${stop.spot.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveStop(activeDay.dayIndex, stop.stopId);
                      }}
                      className="tactile-btn inline-flex items-center gap-1 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--status-red-text)] hover:bg-[var(--status-red-bg)]"
                    >
                      <Trash2 size={15} strokeWidth={1.5} aria-hidden="true" />
                      <span>刪除</span>
                    </button>
                  </div>
                )}
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
