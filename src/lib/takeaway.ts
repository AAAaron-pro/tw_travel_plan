import { TripPlanResultSchema, type TripPlanResult } from '../../schema/trip';
import { REGION_LABELS, TRANSPORT_LABELS } from '../constants/labels';
import type { ShareClient, ShareResult } from '../types/mutations';

const SAVED_PLANS_STORAGE_KEY = 'tw_trip_saved_plans_v1';
const ACTIVE_PLAN_STORAGE_KEY = 'tw_trip_active_plan_v1';
const SHARED_CACHE_PREFIX = 'tw_trip_shared_doc_';
const MAX_SAVED_PLANS = 6;
const MAX_FIRESTORE_BYTES = 50_000;

export interface SavedTripEntry {
  id: string;
  label: string;
  savedAt: string;
  plan: TripPlanResult;
}

function escapeIcsText(raw: string): string {
  return raw
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function toLocalIcsDateTime(dateIso: string, hhmm: string): string {
  const cleanDate = dateIso.replace(/-/g, '');
  const cleanTime = hhmm.replace(':', '');
  return `${cleanDate}T${cleanTime}00`;
}

/**
 * 產生符合 RFC 5545 標準的台灣旅遊 .ics 行事曆內容（Asia/Taipei 本地時間）
 */
export function buildTripIcsContent(plan: TripPlanResult): string {
  const destLabel = REGION_LABELS[plan.input.destination];
  const stamp = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z');

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Taiwan Trip Planner//Warm Tactile TW//ZH',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(`${destLabel} ${plan.input.days} 天旅遊行程`)}`,
    'X-WR-TIMEZONE:Asia/Taipei',
  ];

  for (const day of plan.days) {
    day.legs.forEach((leg, idx) => {
      if (!leg.departureTime || !leg.arrivalTime) return;
      const uid = `leg-${day.dayIndex}-${idx}-${day.date}@tw-trip-planner`;
      const summary = `[${TRANSPORT_LABELS[leg.mode]}] ${leg.from} → ${leg.to}`;
      const descParts = [
        `全團車資／票價：NT$ ${leg.groupTotalFareTwd.toLocaleString('zh-TW')}`,
        ...leg.discountNotes,
      ];
      if (leg.sourceUrl) {
        descParts.push(`班表查驗：${leg.sourceUrl}`);
      }
      lines.push(
        'BEGIN:VEVENT',
        `UID:${uid}`,
        `DTSTAMP:${stamp}`,
        `DTSTART;TZID=Asia/Taipei:${toLocalIcsDateTime(day.date, leg.departureTime)}`,
        `DTEND;TZID=Asia/Taipei:${toLocalIcsDateTime(day.date, leg.arrivalTime)}`,
        `SUMMARY:${escapeIcsText(summary)}`,
        `LOCATION:${escapeIcsText(leg.from)}`,
        `DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`,
        'END:VEVENT'
      );
    });

    day.stops.forEach((stop) => {
      const uid = `stop-${stop.stopId}-${day.date}@tw-trip-planner`;
      const backupTag = stop.isUsingBackup ? '（室內雨備）' : '';
      const summary = `${stop.spot.name}${backupTag}`;
      const descParts: string[] = [];
      if (stop.spot.tips) descParts.push(stop.spot.tips);
      if (stop.backupSpot && !stop.isUsingBackup) {
        descParts.push(`備用雨備：${stop.backupSpot.name}`);
      }
      descParts.push(`Google 地圖：${stop.googleMapsUrl}`);

      lines.push(
        'BEGIN:VEVENT',
        `UID:${uid}`,
        `DTSTAMP:${stamp}`,
        `DTSTART;TZID=Asia/Taipei:${toLocalIcsDateTime(day.date, stop.startTime)}`,
        `DTEND;TZID=Asia/Taipei:${toLocalIcsDateTime(day.date, stop.endTime)}`,
        `SUMMARY:${escapeIcsText(summary)}`,
        `LOCATION:${escapeIcsText(`${stop.spot.lat},${stop.spot.lng}`)}`,
        `URL:${stop.googleMapsUrl}`,
        `DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`,
        'END:VEVENT'
      );
    });
  }

  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

export function triggerIcsDownload(plan: TripPlanResult): void {
  const ics = buildTripIcsContent(plan);
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `tw-trip-${plan.input.destination}-${plan.input.startDate}.ics`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

// ============================================================================
// PWA localStorage 離線儲存管理
// ============================================================================

export function saveActivePlanCache(plan: TripPlanResult): void {
  try {
    localStorage.setItem(ACTIVE_PLAN_STORAGE_KEY, JSON.stringify(plan));
  } catch {
    // 無痕或儲存滿時靜默略過
  }
}

export function loadActivePlanCache(): TripPlanResult | null {
  try {
    const raw = localStorage.getItem(ACTIVE_PLAN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = TripPlanResultSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function loadSavedPlans(): SavedTripEntry[] {
  try {
    const raw = localStorage.getItem(SAVED_PLANS_STORAGE_KEY);
    if (!raw) return [];
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    const valid: SavedTripEntry[] = [];
    for (const item of list) {
      if (item && typeof item === 'object' && 'plan' in item) {
        const entry = item as Record<string, unknown>;
        const checked = TripPlanResultSchema.safeParse(entry.plan);
        if (
          checked.success &&
          typeof entry.id === 'string' &&
          typeof entry.label === 'string' &&
          typeof entry.savedAt === 'string'
        ) {
          valid.push({
            id: entry.id,
            label: entry.label,
            savedAt: entry.savedAt,
            plan: checked.data,
          });
        }
      }
    }
    return valid;
  } catch {
    return [];
  }
}

export function savePlanToOfflineList(
  plan: TripPlanResult,
  customLabel?: string
): SavedTripEntry[] {
  const existing = loadSavedPlans();
  const destLabel = REGION_LABELS[plan.input.destination];
  const label =
    customLabel ?? `${destLabel} ${plan.input.days} 天（${plan.input.startDate} 出發）`;
  const nextEntry: SavedTripEntry = {
    id: `saved-${Date.now().toString(36)}`,
    label,
    savedAt: new Date().toISOString(),
    plan,
  };
  const updated = [nextEntry, ...existing].slice(0, MAX_SAVED_PLANS);
  try {
    localStorage.setItem(SAVED_PLANS_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // ignore quota errors
  }
  return updated;
}

export function deleteSavedPlan(id: string): SavedTripEntry[] {
  const updated = loadSavedPlans().filter((item) => item.id !== id);
  try {
    localStorage.setItem(SAVED_PLANS_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // ignore
  }
  return updated;
}

// ============================================================================
// 免登入唯讀分享（支援 Firebase Firestore Spark REST API + 網址快照雙層備援）
// ============================================================================

function encodeBase64UrlUtf8(json: string): string {
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeBase64UrlUtf8(encoded: string): string {
  const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

async function fetchAnonymousIdToken(apiKey: string): Promise<string | null> {
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ returnSecureToken: true }),
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { idToken?: string };
    return typeof data.idToken === 'string' ? data.idToken : null;
  } catch {
    return null;
  }
}

export function createDefaultShareClient(): ShareClient {
  const projectId =
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_PROJECT_ID
      ? String(import.meta.env.VITE_FIREBASE_PROJECT_ID).trim()
      : '';
  const apiKey =
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_API_KEY
      ? String(import.meta.env.VITE_FIREBASE_API_KEY).trim()
      : '';
  const collection =
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_COLLECTION
      ? String(import.meta.env.VITE_FIREBASE_COLLECTION).trim()
      : 'sharedTrips';

  return {
    async createReadOnlyShare(plan: TripPlanResult): Promise<ShareResult> {
      const serialized = JSON.stringify(plan);
      const byteSize = new TextEncoder().encode(serialized).byteLength;
      if (byteSize >= MAX_FIRESTORE_BYTES) {
        throw new Error('行程資料超過 50KB 分享上限，請精簡部分備註後再試。');
      }

      const baseOrigin =
        typeof window !== 'undefined'
          ? `${window.location.origin}${window.location.pathname}`
          : 'https://taiwan-trip-plans.pages.dev/';

      if (projectId && apiKey) {
        try {
          const token = await fetchAnonymousIdToken(apiKey);
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (token) {
            headers.Authorization = `Bearer ${token}`;
          }
          const endpoint = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
            projectId
          )}/databases/(default)/documents/${encodeURIComponent(collection)}?key=${encodeURIComponent(
            apiKey
          )}`;
          const res = await fetch(endpoint, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              fields: {
                payloadJson: { stringValue: serialized },
                createdAt: { timestampValue: new Date().toISOString() },
              },
            }),
          });
          if (res.ok) {
            const doc = (await res.json()) as { name?: string };
            const docId = doc.name?.split('/').pop();
            if (docId) {
              try {
                localStorage.setItem(`${SHARED_CACHE_PREFIX}${docId}`, serialized);
              } catch {
                // ignore
              }
              return {
                shareUrl: `${baseOrigin}?share=${encodeURIComponent(docId)}`,
                storageMode: 'firestore',
              };
            }
          }
        } catch {
          // Firestore 未啟用或網路不穩時自動退回網址快照模式
        }
      }

      const shortId = `local-${Date.now().toString(36)}`;
      try {
        localStorage.setItem(`${SHARED_CACHE_PREFIX}${shortId}`, serialized);
      } catch {
        // ignore
      }
      const encoded = encodeBase64UrlUtf8(serialized);
      return {
        shareUrl: `${baseOrigin}?share=${encodeURIComponent(shortId)}&snapshot=${encoded}`,
        storageMode: 'url_snapshot',
      };
    },

    async loadSharedPlan(locationSearch: string): Promise<TripPlanResult | null> {
      const params = new URLSearchParams(locationSearch);
      const shareId = params.get('share');
      const snapshot = params.get('snapshot');
      if (!shareId && !snapshot) return null;

      if (shareId && projectId && apiKey && !shareId.startsWith('local-')) {
        try {
          const endpoint = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
            projectId
          )}/databases/(default)/documents/${encodeURIComponent(
            collection
          )}/${encodeURIComponent(shareId)}?key=${encodeURIComponent(apiKey)}`;
          const res = await fetch(endpoint);
          if (res.ok) {
            const doc = (await res.json()) as {
              fields?: { payloadJson?: { stringValue?: string } };
            };
            const rawJson = doc.fields?.payloadJson?.stringValue;
            if (rawJson) {
              const checked = TripPlanResultSchema.safeParse(JSON.parse(rawJson));
              if (checked.success) return checked.data;
            }
          }
        } catch {
          // 退回本機快取或網址快照
        }
      }

      if (shareId) {
        try {
          const cached = localStorage.getItem(`${SHARED_CACHE_PREFIX}${shareId}`);
          if (cached) {
            const checked = TripPlanResultSchema.safeParse(JSON.parse(cached));
            if (checked.success) return checked.data;
          }
        } catch {
          // ignore
        }
      }

      if (snapshot) {
        try {
          const decoded = decodeBase64UrlUtf8(snapshot);
          const checked = TripPlanResultSchema.safeParse(JSON.parse(decoded));
          if (checked.success) return checked.data;
        } catch {
          return null;
        }
      }

      return null;
    },
  };
}

export const defaultShareClient: ShareClient = createDefaultShareClient();
