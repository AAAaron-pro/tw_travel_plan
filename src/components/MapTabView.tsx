import { lazy, Suspense } from 'react';
import {
  Clock,
  List,
  Loader2,
  MapPin,
  Navigation,
  X,
} from 'lucide-react';
import type { DayPlan } from '../../schema/trip';
import type { MapLodging } from '../lib/mapLodging';
import { spotKind } from '../lib/spotKind';

// 動態載入國土測繪中心 WMTS + Leaflet 地圖，避免阻塞首屏載入
const LazyTaiwanMap = lazy(() => import('./TaiwanMap'));

interface MapTabViewProps {
  activeDay: DayPlan;
  highlightedStopId?: string | null;
  onSelectStop: (stopId: string) => void;
  onClearSelection: () => void;
  onViewStopInItinerary: (stopId: string) => void;
  lodgings: MapLodging[];
  focusedLodgingKey: string | null;
  onSelectLodging: (key: string) => void;
  /** 唯讀分享時沒有 */
  onChooseLodging?: (lodging: MapLodging) => void;
}

export function MapTabView({
  activeDay,
  highlightedStopId,
  onSelectStop,
  onClearSelection,
  onViewStopInItinerary,
  lodgings,
  focusedLodgingKey,
  onSelectLodging,
  onChooseLodging,
}: MapTabViewProps) {
  const lodging = lodgings.find((l) => l.key === focusedLodgingKey);
  const selectedIndex = highlightedStopId
    ? activeDay.stops.findIndex((s) => s.stopId === highlightedStopId)
    : -1;
  const selectedStop =
    selectedIndex >= 0 ? activeDay.stops[selectedIndex] : undefined;

  return (
    <section
      aria-label="互動路線地圖"
      className="h-[calc(100dvh-133px-env(safe-area-inset-bottom))]"
    >
      {/* isolate 鎖住 Leaflet 圖層，免得蓋到底部日期列 */}
      <div className="relative z-0 isolate h-full">
        <Suspense
          fallback={
            <div className="flex h-full w-full items-center justify-center gap-2 text-sm text-[var(--text-secondary)]">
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
            lodgings={lodgings}
            focusedLodgingKey={focusedLodgingKey}
            onSelectLodging={onSelectLodging}
          />
        </Suspense>

        {/* 手機版未點選任何編號時：顯示半透明膠囊輕提示（桌機旁邊就是日程，不重複顯示） */}
        {!selectedStop && !lodging && activeDay.stops.length > 0 && (
          <div className="pointer-events-none absolute inset-x-0 bottom-7 z-[1005] flex justify-center px-4 lg:hidden">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-white/92 px-3.5 py-1.5 text-xs font-medium text-[#171a18] shadow-md backdrop-blur-md">
              <MapPin
                size={14}
                strokeWidth={1.5}
                className="shrink-0 text-[var(--accent-primary)]"
                aria-hidden="true"
              />
              <span>點標記看介紹，小字是第幾站</span>
            </div>
          </div>
        )}

        {/* 手機版點選編號後：在地圖底部浮出純白圓角景點預覽卡片（桌機改在日程上標示，不重複浮出） */}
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
                  {spotKind(selectedStop.spot)}
                </span>

                <div className="min-w-0 flex-1">
                  <h3 className="truncate text-[15px] font-semibold text-[var(--text-primary)]">
                    第 {selectedIndex + 1} 站 {selectedStop.spot.name}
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
                        ? selectedStop.spot.priceSource === 'estimated_by_category' ? '通常免門票' : '免門票'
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
                className="tactile-btn flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-primary)] hover:bg-[var(--accent-soft)]"
              >
                <X size={18} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </div>

            <div className="mt-3.5 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => onViewStopInItinerary(selectedStop.stopId)}
                className="tactile-btn inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--accent-primary)] bg-[var(--accent-soft)] px-3 py-2 text-xs font-semibold text-[var(--accent-primary-hover)] hover:bg-[var(--accent-soft)] sm:text-sm"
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

        {lodging && !selectedStop && (
          <div
            role="region"
            aria-label="住宿預覽卡片"
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className="map-sheet-enter absolute inset-x-3 bottom-3 z-[1005] rounded-[22px] border border-[var(--border-subtle)] bg-[#FFFFFF] p-4 shadow-[0_14px_34px_rgba(59,66,59,0.18)] sm:inset-x-4 sm:bottom-4 lg:hidden"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-[15px] font-semibold text-[var(--text-primary)]">{lodging.name}</h3>
                <p className="tabular-nums mt-1 text-xs text-[var(--text-secondary)]">
                  {[
                    lodging.isStart && '昨晚住這裡',
                    lodging.state === 'tonight' && '今晚選這間',
                    lodging.pick?.features?.slice(0, 3).join('、'),
                    lodging.pick && `登記價 NT$ ${lodging.pick.lowTwd.toLocaleString('zh-TW')} 起`,
                  ].filter(Boolean).join('，')}
                </p>
              </div>
              <button
                type="button"
                aria-label="關閉住宿預覽卡片"
                onClick={onClearSelection}
                className="tactile-btn flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-primary)]"
              >
                <X size={18} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </div>
            <div className="mt-3.5 flex flex-wrap gap-2.5">
              {onChooseLodging && lodging.pick && lodging.state !== 'tonight' && (
                <button
                  type="button"
                  onClick={() => onChooseLodging(lodging)}
                  className="tactile-btn min-h-[44px] flex-1 rounded-[var(--radius-control)] bg-[var(--accent-primary)] px-3 text-sm font-semibold text-white"
                >
                  {lodging.isStart ? '今晚也住這間' : '先住這間'}
                </button>
              )}
              <a
                href={lodging.pick?.mapsUrl ?? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(lodging.name)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="tactile-btn inline-flex min-h-[44px] flex-1 items-center justify-center rounded-[var(--radius-control)] border border-[var(--accent-primary)] px-3 text-sm font-semibold text-[var(--accent-primary-deep)]"
              >
                看評價與照片
              </a>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
