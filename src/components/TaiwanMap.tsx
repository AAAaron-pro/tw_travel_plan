import 'leaflet/dist/leaflet.css';
import { useEffect, useMemo, useState } from 'react';
import L from 'leaflet';
import { MapContainer, Marker, Polyline, Popup, TileLayer, useMap } from 'react-leaflet';
import { MapPin, WifiOff } from 'lucide-react';
import type { DayPlan } from '../../schema/trip';

const NLSC_WMTS_EMAP_URL =
  'https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}';
const NLSC_ATTRIBUTION =
  '圖資來源：<a href="https://maps.nlsc.gov.tw/" target="_blank" rel="noopener noreferrer">內政部國土測繪中心</a> 臺灣通用電子地圖';

export interface TaiwanMapProps {
  day: DayPlan;
  highlightedStopId?: string | null;
  onSelectStop?: (stopId: string) => void;
}

function createNumberedIcon(orderNumber: number, isActive: boolean): L.DivIcon {
  const activeClass = isActive ? ' tw-map-pin--active' : '';
  return L.divIcon({
    className: 'tw-map-pin-wrapper',
    html: `<span class="tw-map-pin${activeClass}">${orderNumber}</span>`,
    iconSize: [32, 32],
    iconAnchor: [16, 16],
    popupAnchor: [0, -16],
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
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 14, animate: false });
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

export default function TaiwanMap({
  day,
  highlightedStopId,
  onSelectStop,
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

  const positions = useMemo<Array<[number, number]>>(
    () => day.stops.map((s) => [s.spot.lat, s.spot.lng]),
    [day.stops]
  );

  const defaultCenter: [number, number] = positions[0] ?? [23.6978, 120.9605];

  return (
    <section
      aria-label="台灣通用電子地圖路線預覽"
      className="no-print overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-5 py-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
          <MapPin
            size={17}
            strokeWidth={1.5}
            className="text-[var(--text-secondary)]"
            aria-hidden="true"
          />
          <span className="tabular-nums">
            第 {day.dayIndex} 天路線圖（共 {day.stops.length} 站）
          </span>
        </div>
        <span className="text-xs text-[var(--text-secondary)]">
          點編號跳至行程
        </span>
      </div>

      {isOffline && (
        <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--status-amber-bg)] px-5 py-2.5 text-xs text-[var(--status-amber-text)]">
          <WifiOff size={15} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
          <span>目前裝置處於離線狀態，地圖圖磚暫不載入，行程文字與票價仍可離線瀏覽。</span>
        </div>
      )}

      {day.stops.length === 0 ? (
        <div className="flex h-[320px] items-center justify-center px-6 text-center text-sm text-[var(--text-secondary)]">
          當天尚未安排定位景點，切回其他天數或換順路點即可預覽路線。
        </div>
      ) : (
        <div className="h-[calc(100dvh-196px)] min-h-[420px] w-full lg:h-[calc(100dvh-148px)] lg:min-h-[480px] lg:max-h-[680px]">
          <MapContainer
            center={defaultCenter}
            zoom={12}
            scrollWheelZoom={false}
            className="h-full w-full"
          >
            <TileLayer url={NLSC_WMTS_EMAP_URL} attribution={NLSC_ATTRIBUTION} />
            <FitDayBounds positions={positions} />

            {positions.length >= 2 && (
              <Polyline
                positions={positions}
                pathOptions={{
                  color: '#1a1918',
                  weight: 3,
                  opacity: 0.85,
                  dashArray:
                    day.seaRisk && day.seaRisk.level !== 'green' ? '6 6' : undefined,
                }}
              />
            )}

            {day.stops.map((stop, idx) => {
              const isActive = highlightedStopId === stop.stopId;
              return (
                <Marker
                  key={stop.stopId}
                  position={[stop.spot.lat, stop.spot.lng]}
                  icon={createNumberedIcon(idx + 1, isActive)}
                  eventHandlers={{
                    click: () => {
                      onSelectStop?.(stop.stopId);
                      const card = document.getElementById(`stop-card-${stop.stopId}`);
                      card?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    },
                  }}
                >
                  <Popup>
                    <div className="tabular-nums text-xs">
                      <strong className="font-semibold">
                        {idx + 1}. {stop.spot.name}
                      </strong>
                      <div className="mt-0.5 text-[#5c5852]">
                        {stop.startTime}–{stop.endTime}
                      </div>
                    </div>
                  </Popup>
                </Marker>
              );
            })}
          </MapContainer>
        </div>
      )}
    </section>
  );
}
