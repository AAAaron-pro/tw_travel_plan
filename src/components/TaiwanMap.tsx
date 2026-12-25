import 'leaflet/dist/leaflet.css';
import { useEffect, useMemo, useState } from 'react';
import L from 'leaflet';
import {
  MapContainer,
  Marker,
  Polyline,
  TileLayer,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import { WifiOff } from 'lucide-react';
import type { DayPlan } from '../../schema/trip';
import type { MapLodging } from '../lib/mapLodging';
import { spotKind, type SpotKind } from '../lib/spotKind';

const NLSC_WMTS_EMAP_URL =
  'https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}';
const NLSC_ATTRIBUTION =
  '圖資來源：<a href="https://maps.nlsc.gov.tw/" target="_blank" rel="noopener noreferrer">內政部國土測繪中心</a> 臺灣通用電子地圖';

export interface TaiwanMapProps {
  day: DayPlan;
  highlightedStopId?: string | null;
  onSelectStop?: (stopId: string) => void;
  onClearSelection?: () => void;
  lodgings?: MapLodging[];
  focusedLodgingKey?: string | null;
  onSelectLodging?: (key: string) => void;
}

const NO_LODGINGS: MapLodging[] = [];
const LODGING_TITLE = { option: '住宿', tonight: '今晚住', lastNight: '昨晚住' } as const;

/** 字是這站要做什麼，右上角小字是第幾站；住宿沒有站序 */
function createPinIcon(kind: SpotKind | '住', isActive: boolean, order?: number, extraClass = ''): L.DivIcon {
  const activeClass = isActive ? ' tw-map-pin--active' : '';
  return L.divIcon({
    className: 'tw-map-pin-wrapper',
    html: `<span class="tw-map-pin${activeClass}${extraClass}">${kind}${order ? `<b>${order}</b>` : ''}</span>`,
    iconSize: [44, 44],
    iconAnchor: [22, 22],
  });
}

function FitDayBounds({ positions }: { positions: Array<[number, number]> }) {
  const map = useMap();

  useEffect(() => {
    const syncViewport = () => {
      const container = map.getContainer();
      if (container.clientWidth === 0 || container.clientHeight === 0) {
        return;
      }
      map.invalidateSize({ animate: false });
      if (positions.length === 0) return;
      if (positions.length === 1) {
        map.setView(positions[0], 13, { animate: false });
        return;
      }
      const bounds = L.latLngBounds(positions);
      map.fitBounds(bounds, { padding: [44, 44], maxZoom: 14, animate: false });
    };

    syncViewport();

    if (typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(() => {
      syncViewport();
    });
    observer.observe(map.getContainer());
    return () => {
      observer.disconnect();
    };
  }, [map, positions]);

  return null;
}

function MapClickDismiss({
  onClearSelection,
}: {
  onClearSelection?: () => void;
}) {
  useMapEvents({
    click: () => {
      onClearSelection?.();
    },
  });
  return null;
}

interface SafariGestureEvent extends Event {
  scale?: number;
  clientX?: number;
  clientY?: number;
}

// 攔截 Mac 觸控板兩指捏合（ctrlKey wheel 與 Safari gesture 事件），避免瀏覽器整頁縮放
export function attachTrackpadPinchGuard(
  container: HTMLElement,
  onGestureZoom?: (deltaZoom: number, clientX: number, clientY: number) => void
): () => void {
  let baselineScale = 1;

  const handleWheelCapture = (event: WheelEvent) => {
    if (event.ctrlKey) {
      // 僅阻止瀏覽器預設的整頁捏合縮放，保留事件傳遞讓 Leaflet 執行地圖縮放
      event.preventDefault();
    }
  };

  const handleGestureStart = (event: Event) => {
    event.preventDefault();
    const gEvent = event as SafariGestureEvent;
    baselineScale = typeof gEvent.scale === 'number' && gEvent.scale > 0 ? gEvent.scale : 1;
  };

  const handleGestureChange = (event: Event) => {
    event.preventDefault();
    const gEvent = event as SafariGestureEvent;
    if (typeof gEvent.scale !== 'number' || gEvent.scale <= 0 || !onGestureZoom) {
      return;
    }
    const ratio = gEvent.scale / baselineScale;
    const rect = container.getBoundingClientRect();
    const clientX =
      typeof gEvent.clientX === 'number'
        ? gEvent.clientX
        : rect.left + rect.width / 2;
    const clientY =
      typeof gEvent.clientY === 'number'
        ? gEvent.clientY
        : rect.top + rect.height / 2;

    if (ratio >= 1.18) {
      onGestureZoom(1, clientX, clientY);
      baselineScale = gEvent.scale;
    } else if (ratio <= 0.85) {
      onGestureZoom(-1, clientX, clientY);
      baselineScale = gEvent.scale;
    }
  };

  container.addEventListener('wheel', handleWheelCapture, {
    capture: true,
    passive: false,
  });
  container.addEventListener('gesturestart', handleGestureStart, {
    passive: false,
  });
  container.addEventListener('gesturechange', handleGestureChange, {
    passive: false,
  });

  return () => {
    container.removeEventListener('wheel', handleWheelCapture, true);
    container.removeEventListener('gesturestart', handleGestureStart);
    container.removeEventListener('gesturechange', handleGestureChange);
  };
}

function TrackpadPinchGuard() {
  const map = useMap();

  useEffect(() => {
    const container = map.getContainer();
    return attachTrackpadPinchGuard(container, (deltaZoom, clientX, clientY) => {
      const rect = container.getBoundingClientRect();
      const point = L.point(clientX - rect.left, clientY - rect.top);
      const nextZoom = map.getZoom() + deltaZoom;
      map.setZoomAround(point, nextZoom);
    });
  }, [map]);

  return null;
}

function FocusSelectedStop({
  day,
  highlightedStopId,
}: {
  day: DayPlan;
  highlightedStopId?: string | null;
}) {
  const map = useMap();

  useEffect(() => {
    if (!highlightedStopId) return;
    const container = map.getContainer();
    if (container.clientWidth === 0 || container.clientHeight === 0) return;

    const target = day.stops.find((s) => s.stopId === highlightedStopId);
    if (!target) return;

    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const nextZoom = Math.max(map.getZoom(), 13);

    if (reduceMotion) {
      map.setView([target.spot.lat, target.spot.lng], nextZoom, {
        animate: false,
      });
    } else {
      map.flyTo([target.spot.lat, target.spot.lng], nextZoom, {
        animate: true,
        duration: 0.45,
      });
    }
  }, [map, day, highlightedStopId]);

  return null;
}

export default function TaiwanMap({
  day,
  highlightedStopId,
  onSelectStop,
  onClearSelection,
  lodgings = NO_LODGINGS,
  focusedLodgingKey,
  onSelectLodging,
}: TaiwanMapProps) {
  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );

  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // 路線從昨晚的住處走到今晚的住處；還沒選的住宿不影響地圖範圍
  const route = JSON.stringify(
    [lodgings.find((l) => l.isStart), ...day.stops.map((s) => s.spot), lodgings.find((l) => l.state === 'tonight')]
      .filter((p) => p !== undefined)
      .map((p) => [p.lat, p.lng])
  );
  // 內容沒變就用同一個陣列，免得清單多列幾間時地圖跳回原位
  const positions = useMemo<Array<[number, number]>>(() => JSON.parse(route), [route]);

  const defaultCenter: [number, number] = positions[0] ?? [23.6978, 120.9605];

  return (
    <section
      aria-label="台灣通用電子地圖路線預覽"
      className="no-print relative z-0 isolate flex h-full w-full flex-col overflow-hidden bg-[var(--bg-muted)]"
    >
      {isOffline && (
        <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--status-amber-bg)] px-5 py-2.5 text-xs text-[var(--status-amber-text)]">
          <WifiOff size={15} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
          <span>目前裝置處於離線狀態，地圖圖磚暫不載入，行程文字與票價仍可離線瀏覽。</span>
        </div>
      )}

      {day.stops.length === 0 ? (
        <div className="flex flex-1 min-h-[260px] items-center justify-center px-6 text-center text-sm text-[var(--text-secondary)]">
          當天尚未安排定位景點，切回其他天數或換順路點即可預覽路線。
        </div>
      ) : (
        <div className="relative z-0 isolate flex-1 min-h-0 w-full overscroll-contain">
          <MapContainer
            center={defaultCenter}
            zoom={12}
            touchZoom={true}
            dragging={true}
            doubleClickZoom={true}
            zoomControl={true}
            scrollWheelZoom={true}
            wheelDebounceTime={40}
            wheelPxPerZoomLevel={80}
            className="h-full w-full"
          >
            <TileLayer url={NLSC_WMTS_EMAP_URL} attribution={NLSC_ATTRIBUTION} />
            <FitDayBounds positions={positions} />
            <TrackpadPinchGuard />
            <FocusSelectedStop day={day} highlightedStopId={highlightedStopId} />
            <MapClickDismiss onClearSelection={onClearSelection} />

            {positions.length >= 2 && (
              <Polyline
                positions={positions}
                pathOptions={{
                  color: '#c8321a',
                  weight: 3.5,
                  opacity: 0.88,
                  dashArray:
                    day.seaRisk && day.seaRisk.level !== 'green' ? '6 6' : undefined,
                }}
              />
            )}

            {lodgings.map((l) => (
              <Marker
                key={l.key}
                position={[l.lat, l.lng]}
                icon={createPinIcon(
                  '住',
                  focusedLodgingKey === l.key,
                  undefined,
                  l.state === 'option' ? ' tw-map-pin--option' : ' tw-map-pin--stay'
                )}
                title={`${LODGING_TITLE[l.state]}：${l.name}`}
                alt={`${LODGING_TITLE[l.state]}：${l.name}`}
                zIndexOffset={l.state === 'option' ? -500 : 100}
                eventHandlers={{
                  click: (event) => {
                    if (event.originalEvent) L.DomEvent.stopPropagation(event.originalEvent);
                    onSelectLodging?.(l.key);
                  },
                }}
              />
            ))}

            {day.stops.map((stop, idx) => {
              const isActive = highlightedStopId === stop.stopId;
              return (
                <Marker
                  key={stop.stopId}
                  position={[stop.spot.lat, stop.spot.lng]}
                  icon={createPinIcon(spotKind(stop.spot), isActive, idx + 1)}
                  title={`第 ${idx + 1} 站：${stop.spot.name}`}
                  alt={`第 ${idx + 1} 站：${stop.spot.name}`}
                  zIndexOffset={isActive ? 500 : 0}
                  eventHandlers={{
                    click: (event) => {
                      if (event.originalEvent) {
                        L.DomEvent.stopPropagation(event.originalEvent);
                      }
                      onSelectStop?.(stop.stopId);
                    },
                  }}
                />
              );
            })}
          </MapContainer>
        </div>
      )}
    </section>
  );
}
