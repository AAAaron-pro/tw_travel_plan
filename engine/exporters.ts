import { type TripPlanResult } from '../schema/trip';

function escapeIcsText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function formatUtcDtstamp(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  return `${y}${m}${d}T${hh}${mm}${ss}Z`;
}

function toIcsLocalStamp(dateStr: string, hhMm: string): string {
  const cleanDate = dateStr.replace(/-/g, '');
  const cleanTime = hhMm.replace(/:/g, '');
  return `${cleanDate}T${cleanTime}00`;
}

export function generateIcsCalendar(plan: TripPlanResult): string {
  const dtstamp = formatUtcDtstamp(new Date());
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//TW Trip Planner//Fare Engine//ZH',
    'CALSCALE:GREGORIAN',
    'BEGIN:VTIMEZONE',
    'TZID:Asia/Taipei',
    'BEGIN:STANDARD',
    'DTSTART:19700101T000000',
    'TZOFFSETFROM:+0800',
    'TZOFFSETTO:+0800',
    'TZNAME:CST',
    'END:STANDARD',
    'END:VTIMEZONE',
  ];

  for (const day of plan.days) {
    for (const stop of day.stops) {
      const uid = `${stop.stopId}@tw-trip-planner`;
      const dtStart = toIcsLocalStamp(day.date, stop.startTime);
      const dtEnd = toIcsLocalStamp(day.date, stop.endTime);

      lines.push('BEGIN:VEVENT');
      lines.push(`UID:${escapeIcsText(uid)}`);
      lines.push(`DTSTAMP:${dtstamp}`);
      lines.push(`DTSTART;TZID=Asia/Taipei:${dtStart}`);
      lines.push(`DTEND;TZID=Asia/Taipei:${dtEnd}`);
      lines.push(`SUMMARY:${escapeIcsText(stop.spot.name)}`);
      lines.push('END:VEVENT');
    }
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}
