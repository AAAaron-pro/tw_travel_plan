import { useEffect, useRef } from 'react';
import L from 'leaflet';
import type { DayStop } from '../../schema/trip';

interface TripMapProps {
  stops: DayStop[];
  dayIndex: number;
}

const NLSC_WMTS_URL =
  'https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}';

export function TripMap({ stops, dayIndex }: TripMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [23.6978, 120.9605],
      zoom: 8,
      scrollWheelZoom: false,
    });

    L.tileLayer(NLSC_WMTS_URL, {
      attribution: '圖磚：內政部國土測繪中心',
      maxZoom: 18,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    if (stops.length === 0) return;

    const latLngs: L.LatLngExpression[] = [];

    stops.forEach((stop, index) => {
      const pos: L.LatLngTuple = [stop.spot.lat, stop.spot.lng];
      latLngs.push(pos);

      const icon = L.divIcon({
        className: 'custom-numbered-pin',
        html: `<div style="width:28px;height:28px;border-radius:9999px;background:#d97706;color:#ffffff;font-weight:700;font-size:13px;display:flex;align-items:center;justify-content:center;border:2px solid #ffffff;box-shadow:0 1px 4px rgba(0,0,0,0.3);">${index + 1}</div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });

      const marker = L.marker(pos, { icon });
      marker.bindPopup(
        `<div style="font-size:13px;line-height:1.5;"><strong>${index + 1}. ${stop.spot.name}</strong><br/>${stop.startTime}–${stop.endTime}</div>`
      );
      marker.addTo(group);
    });

    if (latLngs.length >= 2) {
      L.polyline(latLngs, {
        color: '#d97706',
        weight: 3,
        dashArray: '6 4',
      }).addTo(group);
    }

    const bounds = L.latLngBounds(latLngs);
    map.fitBounds(bounds, { padding: [36, 36], maxZoom: 14 });
  }, [stops, dayIndex]);

  return (
    <div
      ref={containerRef}
      aria-label={`第 ${dayIndex} 天路線地圖`}
      className="h-64 w-full border-t border-[var(--border-subtle)] bg-[var(--bg-muted)] sm:h-72"
    />
  );
}
