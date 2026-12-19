import { lazy, Suspense, useEffect } from 'react';
import {
  Clock,
  List,
  Loader2,
  MapPin,
  Navigation,
  Waves,
  X,
} from 'lucide-react';
import type { DayPlan } from '../../schema/trip';
import { WEEKDAY_NAMES } from '../constants/labels';

// 動態載入國土測繪中心 WMTS + Leaflet 地圖，避免阻塞首屏載入
const LazyTaiwanMap = lazy(() => import('./TaiwanMap'));

interface MapTabViewProps {
  days: DayPlan[];
  activeDay: DayPlan;
  highlightedStopId?: string | null;
  isDedicatedMapView?: boolean;
  onSelectDay: (dayIndex: number) => void;
  onSelectStop: (stopId: string) => void;
  onClearSelection: () => void;
  onViewStopInItinerary: (stopId: string) => void;
}

export function MapTabView({
  days,
  activeDay,
  highlightedStopId,
  isDedicatedMapView = false,
  onSelectDay,
  onSelectStop,
  onClearSelection,
  onViewStopInItinerary,
}: MapTabViewProps) {
  const selectedIndex = highlightedStopId
    ? activeDay.stops.findIndex((s) => s.stopId === highlightedStopId)
    : -1;
  const selectedStop =
    selectedIndex >= 0 ? activeDay.stops[selectedIndex] : undefined;

  // 點選右側地圖編號時，桌機左側清單自動捲動到對應站點
  useEffect(() => {
    if (!highlightedStopId || typeof document === 'undefined') return;
    const targetEl = document.getElementById(`map-list-stop-${highlightedStopId}`);
    if (targetEl && typeof targetEl.scrollIntoView === 'function') {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [highlightedStopId]);

  return (
    <section
      aria-label="互動路線地圖"
      className={`flex h-[calc(100dvh-152px-env(safe-area-inset-bottom))] min-h-[440px] flex-col gap-2.5 lg:grid lg:grid-cols-12 lg:gap-5 ${
        isDedicatedMapView
          ? 'lg:h-[calc(100dvh-136px)] lg:min-h-[540px]'
          : 'lg:h-[580px] lg:min-h-[520px]'
      }`}
    >
      {/* 上方：行動版可切換的天數膠囊按鈕（桌機改於左側邊欄頂部切換） */}
      <div
        role="tablist"
        aria-label="地圖分頁切換天數"
        className="flex shrink-0 gap-2 overflow-x-auto pb-0.5 lg:hidden"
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
              onClick={() => onSelectDay(day.dayIndex)}
              className={`tactile-btn tabular-nums inline-flex shrink-0 items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-semibold sm:text-sm ${
                isSelected
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white shadow-sm'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--accent-primary)] hover:bg-[#EDF2EE]'
              }`}
            >
              <span>
                第 {day.dayIndex} 天 · {day.date.slice(5).replace('-', '/')} (
                {WEEKDAY_NAMES[day.weekday]})
              </span>
              {isSeaAlert && (
                <Waves
                  size={14}
                  strokeWidth={1.5}
                  className={
                    isSelected
                      ? 'shrink-0 text-white'
                      : 'shrink-0 text-[var(--status-amber-text)]'
                  }
                  aria-label="海象注意"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* 桌機版左側（約 1/3 寬度）：常駐可獨立捲動的當日站點順序清單 */}
      <aside
        aria-label="桌機版當日站點順序清單"
        className="morandi-card hidden overflow-hidden lg:col-span-4 lg:flex lg:min-h-0 lg:flex-col"
      >
        <div className="shrink-0 border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="tabular-nums text-[15px] font-semibold tracking-wide text-[var(--text-primary)]">
              第 {activeDay.dayIndex} 天站點順序
            </h3>
            <span className="tabular-nums rounded-full bg-[#EDF2EE] px-2.5 py-0.5 text-xs font-semibold text-[#3E5944]">
              共 {activeDay.stops.length} 站
            </span>
          </div>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            點景點可連動右側地圖高亮與定位
          </p>

          <div
            role="tablist"
            aria-label="桌機地圖切換天數"
            className="mt-3 flex gap-1.5 overflow-x-auto pb-0.5"
          >
            {days.map((day) => {
              const isSelected = day.dayIndex === activeDay.dayIndex;
              return (
                <button
                  key={day.dayIndex}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => onSelectDay(day.dayIndex)}
                  className={`tactile-btn tabular-nums inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold ${
                    isSelected
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white shadow-2xs'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--accent-primary)] hover:bg-[#EDF2EE]'
                  }`}
                >
                  <span>第 {day.dayIndex} 天</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          {activeDay.stops.length === 0 ? (
            <p className="rounded-2xl bg-[var(--bg-subtle)] px-4 py-6 text-center text-xs text-[var(--text-secondary)]">
              當天尚未安排固定定位景點，可切回行程分頁新增或換順路點。
            </p>
          ) : (
            <ol className="space-y-1.5">
              {activeDay.stops.map((stop, idx) => {
                const isHighlighted = highlightedStopId === stop.stopId;
                return (
                  <li key={stop.stopId}>
                    <button
                      id={`map-list-stop-${stop.stopId}`}
                      type="button"
                      aria-pressed={isHighlighted}
                      onClick={() => onSelectStop(stop.stopId)}
                      className={`tactile-btn flex w-full items-start gap-3 rounded-2xl border px-3.5 py-3 text-left transition-colors ${
                        isHighlighted
                          ? 'border-[var(--accent-primary)] bg-[#EDF2EE] shadow-2xs'
                          : 'border-transparent bg-transparent hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <span
                        className={`tabular-nums mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white transition-transform ${
                          isHighlighted
                            ? 'bg-[#2E4634] ring-4 ring-[#4F6F56]/25'
                            : 'bg-[var(--accent-primary)]'
                        }`}
                      >
                        {idx + 1}
                      </span>

                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold text-[var(--text-primary)]">
                          {stop.spot.name}
                        </div>
                        <div className="tabular-nums mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-secondary)]">
                          <span className="inline-flex items-center gap-1">
                            <Clock size={12} strokeWidth={1.5} aria-hidden="true" />
                            {stop.startTime}–{stop.endTime} · 停留 {stop.spot.stayMinutes} 分
                          </span>
                          <span>·</span>
                          <span>
                            {stop.spot.estimatedCostTwd === 0
                              ? '免門票'
                              : `預估每人 NT$ ${stop.spot.estimatedCostTwd.toLocaleString(
                                  'zh-TW'
                                )}`}
                          </span>
                        </div>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
        </div>

        <div className="shrink-0 space-y-2 border-t border-[var(--border-subtle)] p-4">
          <a
            href={activeDay.googleMapsRouteUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="tactile-btn flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[var(--radius-control)] bg-[var(--accent-primary)] px-4 py-2 text-sm font-semibold text-white shadow-2xs hover:bg-[var(--accent-primary-hover)]"
          >
            <Navigation size={15} strokeWidth={1.5} aria-hidden="true" />
            <span>開啟 Google Maps 路線</span>
          </a>

          {selectedStop && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onViewStopInItinerary(selectedStop.stopId)}
                className="tactile-btn inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--accent-primary)] bg-[#EDF2EE] px-2.5 py-2 text-xs font-semibold text-[#3E5944] hover:bg-[#E3ECE4]"
              >
                <List size={14} strokeWidth={1.5} aria-hidden="true" />
                <span>查看完整行程</span>
              </button>

              <a
                href={`https://www.google.com/maps/dir/?api=1&destination=${selectedStop.spot.lat},${selectedStop.spot.lng}`}
                target="_blank"
                rel="noopener noreferrer"
                className="tactile-btn inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-primary)] hover:bg-[#EDF2EE]"
              >
                <MapPin size={14} strokeWidth={1.5} aria-hidden="true" />
                <span>導航到這站</span>
              </a>
            </div>
          )}
        </div>
      </aside>

      {/* 地圖畫布（手機滿版、桌機約 2/3 寬度；內部 relative z-0 isolate 鎖定 Leaflet 圖層不外溢） */}
      <div className="relative z-0 isolate min-h-0 flex-1 lg:col-span-8 lg:h-full">
        <Suspense
          fallback={
            <div className="morandi-card flex h-full w-full items-center justify-center gap-2 text-sm text-[var(--text-secondary)]">
              <Loader2
                size={18}
                strokeWidth={1.5}
                className="animate-spin text-[var(--accent-primary-deep)]"
                aria-hidden="true"
              />
              <span>載入內政部國土測繪中心電子地圖中…</span>
            </div>
          }
        >
          <LazyTaiwanMap
            day={activeDay}
            highlightedStopId={highlightedStopId}
            onSelectStop={onSelectStop}
            onClearSelection={onClearSelection}
          />
        </Suspense>

        {/* 手機版未點選任何編號時：顯示半透明膠囊輕提示（桌機已有左側常駐清單，不重複顯示） */}
        {!selectedStop && activeDay.stops.length > 0 && (
          <div className="pointer-events-none absolute inset-x-0 bottom-7 z-[1005] flex justify-center px-4 lg:hidden">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[#EAE4D9] bg-white/92 px-3.5 py-1.5 text-xs font-medium text-[#3B423B] shadow-md backdrop-blur-md">
              <MapPin
                size={14}
                strokeWidth={1.5}
                className="shrink-0 text-[var(--accent-primary)]"
                aria-hidden="true"
              />
              <span>點選編號查看景點資訊</span>
            </div>
          </div>
        )}

        {/* 手機版點選編號後：在地圖底部浮出純白圓角景點預覽卡片（桌機改由左側清單同步高亮，不重複浮出） */}
        {selectedStop && (
          <div
            role="region"
            aria-label="景點預覽卡片"
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className="map-sheet-enter absolute inset-x-3 bottom-3 z-[1005] rounded-[22px] border border-[var(--border-subtle)] bg-[#FFFFFF] p-4 shadow-[0_14px_34px_rgba(59,66,59,0.18)] sm:inset-x-4 sm:bottom-4 lg:hidden"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <span className="tabular-nums mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent-primary)] text-xs font-bold text-white shadow-2xs">
                  {selectedIndex + 1}
                </span>

                <div className="min-w-0 flex-1">
                  <h3 className="truncate text-[15px] font-semibold text-[var(--text-primary)]">
                    {selectedStop.spot.name}
                  </h3>
                  <div className="tabular-nums mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-secondary)]">
                    <span className="inline-flex items-center gap-1">
                      <Clock size={12} strokeWidth={1.5} aria-hidden="true" />
                      {selectedStop.startTime}–{selectedStop.endTime} · 停留{' '}
                      {selectedStop.spot.stayMinutes} 分
                    </span>
                    <span>·</span>
                    <span>
                      {selectedStop.spot.estimatedCostTwd === 0
                        ? '免門票'
                        : `預估每人 NT$ ${selectedStop.spot.estimatedCostTwd.toLocaleString(
                            'zh-TW'
                          )}`}
                    </span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                aria-label="關閉景點預覽卡片"
                onClick={onClearSelection}
                className="tactile-btn flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-primary)] hover:bg-[#EDF2EE]"
              >
                <X size={18} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </div>

            <div className="mt-3.5 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => onViewStopInItinerary(selectedStop.stopId)}
                className="tactile-btn inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--accent-primary)] bg-[#EDF2EE] px-3 py-2 text-xs font-semibold text-[#3E5944] hover:bg-[#E3ECE4] sm:text-sm"
              >
                <List size={15} strokeWidth={1.5} aria-hidden="true" />
                <span>查看完整行程</span>
              </button>

              <a
                href={`https://www.google.com/maps/dir/?api=1&destination=${selectedStop.spot.lat},${selectedStop.spot.lng}`}
                target="_blank"
                rel="noopener noreferrer"
                className="tactile-btn inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[var(--radius-control)] bg-[var(--accent-primary)] px-3 py-2 text-xs font-semibold text-white shadow-2xs hover:bg-[var(--accent-primary-hover)] sm:text-sm"
              >
                <Navigation size={15} strokeWidth={1.5} aria-hidden="true" />
                <span>Google 路線</span>
              </a>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
