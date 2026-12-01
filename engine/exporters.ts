import type { TripPlanResult } from '../schema/trip';

/**
 * 1. 生成單點 Google Maps 連結
 */
export function generateGoogleMapsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}

/**
 * 2. 生成 Google Maps 多點路線導航連結（保證為有效 https:// URL）
 */
export function generateGoogleMapsRouteUrl(
  coordinates: ReadonlyArray<{ lat: number; lng: number }>
): string {
  if (coordinates.length === 0) {
    return 'https://www.google.com/maps';
  }
  if (coordinates.length === 1) {
    return generateGoogleMapsUrl(coordinates[0].lat, coordinates[0].lng);
  }
  const first = coordinates[0];
  const last = coordinates[coordinates.length - 1];
  const middle = coordinates.slice(1, -1);
  const base = `https://www.google.com/maps/dir/?api=1&origin=${first.lat},${first.lng}&destination=${last.lat},${last.lng}`;
  if (middle.length === 0) {
    return base;
  }
  const waypoints = middle.map((c) => `${c.lat},${c.lng}`).join('|');
  return `${base}&waypoints=${encodeURIComponent(waypoints)}`;
}

function escapeIcsText(raw: string): string {
  return raw
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

/**
 * 3. 生成標準 RFC 5545 .ics 行事曆純文字（零瀏覽器依賴）
 */
export function generateIcsCalendar(plan: TripPlanResult): string {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Taiwan Trip Planner//TW//ZH',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];

  plan.days.forEach((day) => {
    const datePart = day.date.replace(/-/g, '');

    day.legs.forEach((leg, lIdx) => {
      const startTime = leg.departureTime ? leg.departureTime.replace(':', '') + '00' : '083000';
      const endTime = leg.arrivalTime ? leg.arrivalTime.replace(':', '') + '00' : '093000';

      lines.push(
        'BEGIN:VEVENT',
        `UID:leg-${day.dayIndex}-${lIdx}-${datePart}@tw-travel-plan`,
        `DTSTAMP:${datePart}T000000Z`,
        `DTSTART:${datePart}T${startTime}`,
        `DTEND:${datePart}T${endTime}`,
        `SUMMARY:${escapeIcsText(`[交通] ${leg.from} -> ${leg.to} (${leg.mode})`)}`,
        `DESCRIPTION:${escapeIcsText(`全團預估 NT$ ${leg.groupTotalFareTwd}；${leg.discountNotes.join('、') || '一般票價'}`)}`,
        'END:VEVENT'
      );
    });

    day.stops.forEach((stop, sIdx) => {
      const startTime = stop.startTime.replace(':', '') + '00';
      const endTime = stop.endTime.replace(':', '') + '00';

      lines.push(
        'BEGIN:VEVENT',
        `UID:stop-${day.dayIndex}-${sIdx}-${datePart}@tw-travel-plan`,
        `DTSTAMP:${datePart}T000000Z`,
        `DTSTART:${datePart}T${startTime}`,
        `DTEND:${datePart}T${endTime}`,
        `SUMMARY:${escapeIcsText(`${stop.spot.name}${stop.isUsingBackup ? '（雨備方案）' : ''}`)}`,
        `LOCATION:${stop.spot.lat},${stop.spot.lng}`,
        `DESCRIPTION:${escapeIcsText(`停留 ${stop.spot.stayMinutes} 分鐘；${stop.spot.tips ?? '無特殊提醒'}；導航：${stop.googleMapsUrl}`)}`,
        'END:VEVENT'
      );
    });
  });

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}
