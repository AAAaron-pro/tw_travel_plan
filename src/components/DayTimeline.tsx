import { useState } from 'react';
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
  SlidersHorizontal,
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
      return <Plane size={18} strokeWidth={1.5} className="shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />;
    case 'ferry':
      return <Ship size={18} strokeWidth={1.5} className="shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />;
    case 'taiwan_tourist_shuttle':
      return <Bus size={18} strokeWidth={1.5} className="shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />;
    case 'rental_car':
      return <Car size={18} strokeWidth={1.5} className="shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />;
    case 'scooter':
    case 'youbike':
      return <Bike size={18} strokeWidth={1.5} className="shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />;
    case 'hsr':
    case 'tra':
    default:
      return <TrainFront size={18} strokeWidth={1.5} className="shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />;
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
  const [isEditAll, setIsEditAll] = useState(false);
  const [expandedStopId, setExpandedStopId] = useState<string | null>(null);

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
      className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
    >
      {/* 單行不換行底線日期頁籤 ＋ 右側無框「編輯行程」開關 */}
      <div className="border-b border-[var(--border-subtle)] px-5 pt-4 sm:px-7">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[18px] font-semibold tracking-tight text-[var(--text-primary)]">
            每日動線與時刻
          </h2>
          {!isReadOnlyShare && (
            <button
              type="button"
              aria-pressed={isEditAll}
              onClick={() => setIsEditAll((prev) => !prev)}
              className="tactile-btn inline-flex items-center gap-1.5 px-2 text-xs font-semibold text-[var(--text-primary)] underline decoration-[var(--border-strong)] underline-offset-4 hover:text-[var(--text-secondary)]"
            >
              <SlidersHorizontal size={15} strokeWidth={1.5} aria-hidden="true" />
              <span>{isEditAll ? '完成調整' : '編輯行程'}</span>
            </button>
          )}
        </div>

        <div
          role="tablist"
          aria-label="切換旅遊天數"
          className="mt-2 flex gap-6 overflow-x-auto"
        >
          {days.map((day) => {
            const isSelected = day.dayIndex === activeDay.dayIndex;
            const isSeaAlert =
              day.seaRisk &&
              (day.seaRisk.level === 'amber' || day.seaRisk.level === 'red');
            return (
              <button
                key={day.dayIndex}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => {
                  setExpandedStopId(null);
                  onSelectDay(day.dayIndex);
                }}
                className="editorial-tab tabular-nums inline-flex shrink-0 items-center gap-1.5 pb-3 text-sm"
              >
                <span>
                  第 {day.dayIndex} 天 · {day.date.slice(5).replace('-', '/')} (
                  {WEEKDAY_NAMES[day.weekday]})
                </span>
                {isSeaAlert && (
                  <Waves
                    size={14}
                    strokeWidth={1.5}
                    className="shrink-0 text-[var(--status-amber-text)]"
                    aria-label="海象注意"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* 微調即時回饋橫條 */}
      {feedbackMessage && (
        <div
          role="status"
          aria-live="polite"
          className="tabular-nums border-b border-[var(--border-subtle)] bg-[var(--status-green-bg)] px-5 py-3 text-xs font-medium text-[var(--status-green-text)] sm:px-7"
        >
          {feedbackMessage}
        </div>
      )}

      {/* 海象黃紅燈橫幅 + 常駐一鍵切換雨備（6px 俐落按鈕） */}
      {hasDaySeaAlert && activeDay.seaRisk && (
        <div
          className={`flex flex-col justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4 sm:flex-row sm:items-center sm:px-7 ${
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
              className="tactile-btn inline-flex shrink-0 items-center justify-center gap-2 rounded-[var(--radius-control)] border border-[var(--status-amber-text)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-semibold text-[var(--status-amber-text)] hover:bg-[var(--bg-subtle)]"
            >
              <Umbrella size={16} strokeWidth={1.5} aria-hidden="true" />
              <span>{allUsingBackup ? '切回原訂戶外行程' : '一鍵切雨備'}</span>
            </button>
          )}
        </div>
      )}

      {/* 交通段與每日景點時間軸（充裕留白 py-6、行內中點分隔文字，零多餘小膠囊） */}
      <div className="divide-y divide-[var(--border-subtle)]">
        {activeDay.legs.map((leg, idx) => (
          <div
            key={`${leg.mode}-${idx}`}
            className="bg-[var(--bg-subtle)] px-5 py-4 sm:px-7"
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2.5">
                <TransportModeIcon mode={leg.mode} />
                <div>
                  <div className="text-sm font-semibold text-[var(--text-primary)]">
                    <span className="mr-1.5 text-xs font-medium text-[var(--text-secondary)]">
                      [{TRANSPORT_LABELS[leg.mode]}]
                    </span>
                    {leg.from} → {leg.to}
                  </div>
                  {leg.discountNotes.length > 0 && (
                    <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      {leg.discountNotes.join(' · ')}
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
                {leg.groupTotalFareTwd > 0 && (
                  <span className="font-semibold text-[var(--text-primary)]">
                    全團 NT$ {leg.groupTotalFareTwd.toLocaleString('zh-TW')}
                  </span>
                )}
                {leg.sourceUrl && (
                  <a
                    href={leg.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="tactile-btn inline-flex items-center gap-1 px-1 text-xs font-semibold text-[var(--text-primary)] underline decoration-[var(--border-strong)] underline-offset-4 hover:text-[var(--text-secondary)]"
                  >
                    <span>查看船班公告</span>
                    <ExternalLink size={13} strokeWidth={1.5} aria-hidden="true" />
                  </a>
                )}
              </div>
            </div>
          </div>
        ))}

        {activeDay.stops.length === 0 ? (
          <div className="px-5 py-12 text-center text-sm text-[var(--text-secondary)] sm:px-7">
            當天暫無安排固定景點，可保留彈性逛街或回飯店休息。
          </div>
        ) : (
          activeDay.stops.map((stop, index) => {
            const isHighlighted = highlightedStopId === stop.stopId;
            const isFirst = index === 0;
            const isLast = index === activeDay.stops.length - 1;
            const showActions = isEditAll || expandedStopId === stop.stopId;

            return (
              <article
                key={stop.stopId}
                id={`stop-card-${stop.stopId}`}
                className={`px-5 py-6 sm:px-7 ${
                  isHighlighted ? 'bg-[var(--status-amber-bg)]' : 'bg-[var(--bg-surface)]'
                }`}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex items-start gap-3.5">
                    <button
                      type="button"
                      aria-label={`在地圖標亮第 ${index + 1} 站：${stop.spot.name}`}
                      onClick={() => onFocusStop?.(stop.stopId)}
                      className="tactile-btn -m-1.5 inline-flex shrink-0 items-center justify-center rounded-full p-1.5"
                    >
                      <span
                        className={`tabular-nums inline-flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold text-white ${
                          isHighlighted
                            ? 'bg-[var(--status-amber-text)]'
                            : 'bg-[var(--text-primary)]'
                        }`}
                      >
                        {index + 1}
                      </span>
                    </button>

                    <div>
                      <div className="flex flex-wrap items-baseline gap-2">
                        <h3 className="text-[17px] font-semibold tracking-tight text-[var(--text-primary)]">
                          {stop.spot.name}
                        </h3>
                        {stop.isUsingBackup && (
                          <span className="text-xs font-semibold text-[var(--status-green-text)]">
                            · 已啟用室內雨備
                          </span>
                        )}
                      </div>

                      {/* 行內中點分隔文字（不堆小膠囊） */}
                      <div className="tabular-nums mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-[var(--text-secondary)]">
                        <span className="font-medium text-[var(--text-primary)]">
                          {stop.startTime}–{stop.endTime}（停留 {stop.spot.stayMinutes} 分）
                        </span>
                        <span>·</span>
                        <span>{CATEGORY_LABELS[stop.spot.category]}</span>
                        <span>·</span>
                        <span>
                          {stop.spot.estimatedCostTwd === 0
                            ? '免門票'
                            : `預估每人 NT$ ${stop.spot.estimatedCostTwd.toLocaleString('zh-TW')}`}
                        </span>
                        {stop.spot.isIndoor && (
                          <>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1">
                              <Home size={13} strokeWidth={1.5} aria-hidden="true" />
                              室內空間
                            </span>
                          </>
                        )}
                        {stop.spot.wheelchairAndStrollerFriendly && (
                          <>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1">
                              <Accessibility size={13} strokeWidth={1.5} aria-hidden="true" />
                              無障礙／推車友善
                            </span>
                          </>
                        )}
                      </div>

                      {stop.spot.tips && (
                        <p className="mt-2 max-w-prose text-[13px] leading-relaxed text-[var(--text-secondary)]">
                          {stop.spot.tips}
                        </p>
                      )}

                      {stop.backupSpot && (
                        <p className="mt-2 flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                          <Umbrella
                            size={14}
                            strokeWidth={1.5}
                            className="shrink-0"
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

                  {/* 安靜無外框純文字右側動作（維持 44px 熱區） */}
                  <div className="no-print flex shrink-0 items-center gap-3 self-start">
                    <a
                      href={stop.googleMapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="tactile-btn inline-flex items-center gap-1 px-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      <MapPin size={14} strokeWidth={1.5} aria-hidden="true" />
                      <span>單點地圖</span>
                    </a>

                    {!isReadOnlyShare && !isEditAll && (
                      <button
                        type="button"
                        aria-expanded={expandedStopId === stop.stopId}
                        aria-label={`調整：${stop.spot.name}`}
                        onClick={() =>
                          setExpandedStopId((prev) =>
                            prev === stop.stopId ? null : stop.stopId
                          )
                        }
                        className="tactile-btn inline-flex items-center gap-1.5 px-2 text-xs font-semibold text-[var(--text-primary)] underline decoration-[var(--border-strong)] underline-offset-4 hover:text-[var(--text-secondary)]"
                      >
                        <SlidersHorizontal size={14} strokeWidth={1.5} aria-hidden="true" />
                        <span>{expandedStopId === stop.stopId ? '收合' : '調整'}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* 展開後的 6px 直角矩形 44px 微調列 */}
                {!isReadOnlyShare && showActions && (
                  <div
                    role="group"
                    aria-label={`${stop.spot.name}行程微調操作`}
                    className="no-print mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-4"
                  >
                    <button
                      type="button"
                      aria-label={`換順路點：${stop.spot.name}`}
                      onClick={() => onReplaceStop(activeDay.dayIndex, stop.stopId)}
                      className="tactile-btn inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                    >
                      <RefreshCw size={15} strokeWidth={1.5} aria-hidden="true" />
                      <span>換順路點</span>
                    </button>

                    <button
                      type="button"
                      disabled={isFirst}
                      aria-label={`上移：${stop.spot.name}`}
                      onClick={() => onMoveStop(activeDay.dayIndex, stop.stopId, 'up')}
                      className="tactile-btn inline-flex items-center gap-1 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                    >
                      <ArrowUp size={15} strokeWidth={1.5} aria-hidden="true" />
                      <span>上移</span>
                    </button>

                    <button
                      type="button"
                      disabled={isLast}
                      aria-label={`下移：${stop.spot.name}`}
                      onClick={() => onMoveStop(activeDay.dayIndex, stop.stopId, 'down')}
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
                        onClick={() =>
                          onToggleStopRainBackup(activeDay.dayIndex, stop.stopId)
                        }
                        className={`tactile-btn inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border px-3.5 py-2 text-xs font-medium ${
                          stop.isUsingBackup
                            ? 'border-[var(--accent-primary)] bg-[var(--bg-subtle)] font-semibold text-[var(--text-primary)]'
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
                      onClick={() => onRemoveStop(activeDay.dayIndex, stop.stopId)}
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
