import { loadSpotsByRegion } from '../../data/curated';
import { TripPlanResultSchema, type CuratedSpot, type RegionCode, type TripPlanResult } from '../../schema/trip';
import { tripLabel } from '../constants/labels';
import { legLabel } from './legDirections';
import type { ShareClient, ShareResult } from '../types/mutations';

const SAVED_PLANS_STORAGE_KEY = 'tw_trip_saved_plans_v1';
const ACTIVE_PLAN_STORAGE_KEY = 'tw_trip_active_plan_v1';
const SHARED_CACHE_PREFIX = 'tw_trip_shared_doc_';
const MAX_SAVED_PLANS = 30;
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
  const destLabel = tripLabel(plan.input);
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
      const summary = `[${legLabel(leg)}] ${leg.from} → ${leg.to}`;
      const descParts = [
        ...(leg.groupTotalFareTwd > 0
          ? [`全團車資／票價：NT$ ${leg.groupTotalFareTwd.toLocaleString('zh-TW')}`]
          : []),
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

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

const downloadTextFile = (content: string, type: string, filename: string) =>
  downloadBlob(new Blob([content], { type: `${type};charset=utf-8` }), filename);

const tripFileName = (plan: TripPlanResult, ext: string) =>
  `tw-trip-${plan.input.destination}-${plan.input.startDate}.${ext}`;

export function triggerIcsDownload(plan: TripPlanResult): void {
  downloadTextFile(buildTripIcsContent(plan), 'text/calendar', tripFileName(plan, 'ics'));
}

/** 下載行程檔，之後可從「收藏」匯入再調整 */
export function triggerTripFileDownload(plan: TripPlanResult): void {
  downloadTextFile(JSON.stringify(plan), 'application/json', tripFileName(plan, 'json'));
}

/** 解析使用者選的行程檔內容；不是本網站的行程檔就回傳 null */
export function parseTripFile(text: string): TripPlanResult | null {
  try {
    const checked = TripPlanResultSchema.safeParse(JSON.parse(text));
    return checked.success ? checked.data : null;
  } catch {
    return null;
  }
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

/** 空間滿了存不進去時回傳 null，畫面要講清楚沒存到 */
export function savePlanToOfflineList(
  plan: TripPlanResult,
  customLabel?: string
): SavedTripEntry[] | null {
  const existing = loadSavedPlans();
  const destLabel = tripLabel(plan.input);
  const label =
    customLabel ?? `${destLabel} ${plan.input.days} 天（${plan.input.startDate} 出發）`;
  // generatedAt 在微調景點時不會變：同一份行程再按收藏就更新原本那筆，不重複新增
  const same = existing.find((e) => e.plan.generatedAt === plan.generatedAt);
  const nextEntry: SavedTripEntry = {
    id: same?.id ?? `saved-${Date.now().toString(36)}`,
    label,
    savedAt: new Date().toISOString(),
    plan,
  };
  const updated = [nextEntry, ...existing.filter((e) => e !== same)].slice(0, MAX_SAVED_PLANS);
  try {
    localStorage.setItem(SAVED_PLANS_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    return null;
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

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeBase64Url(encoded: string): Uint8Array<ArrayBuffer> {
  const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function pipeBytes(
  bytes: Uint8Array<ArrayBuffer>,
  transform: CompressionStream | DecompressionStream
): Promise<Uint8Array<ArrayBuffer>> {
  const writer = transform.writable.getWriter();
  // 壓縮內容損毀時錯誤會從讀取端拋出，這裡不用重複處理
  writer.write(bytes).catch(() => undefined);
  writer.close().catch(() => undefined);
  return new Uint8Array(await new Response(transform.readable).arrayBuffer());
}

// 景點資料庫裡就有的長內容不放進連結，打開時再補；整份放進去 3 天的行程就超過一萬字，聊天軟體貼不下
const LIBRARY_FIELDS = ['tips', 'highlights', 'photoUrl', 'sourceUrl', 'openHours', 'planHours', 'style'] as const;

async function mapSpots(
  plan: TripPlanResult,
  change: (spot: CuratedSpot, library: CuratedSpot) => CuratedSpot
): Promise<TripPlanResult> {
  const spots = plan.days.flatMap((d) => d.stops.flatMap((s) => (s.backupSpot ? [s.spot, s.backupSpot] : [s.spot])));
  const regions = [...new Set<RegionCode>(spots.map((s) => s.region))];
  // 讀不到資料庫（離線）時照原樣，少了介紹也看得到行程
  const pools = await Promise.all(regions.map((r) => loadSpotsByRegion(r).catch(() => [])));
  const library = new Map(pools.flat().map((s) => [s.id, s]));
  const apply = (spot: CuratedSpot) => {
    const known = library.get(spot.id);
    return known ? change(spot, known) : spot;
  };
  return {
    ...plan,
    days: plan.days.map((d) => ({
      ...d,
      stops: d.stops.map((s) => ({
        ...s,
        spot: apply(s.spot),
        ...(s.backupSpot ? { backupSpot: apply(s.backupSpot) } : {}),
      })),
    })),
  };
}

const withoutLibraryFields = (plan: TripPlanResult) =>
  mapSpots(plan, (spot, known) => {
    const slim = { ...spot };
    for (const key of LIBRARY_FIELDS) {
      if (JSON.stringify(spot[key]) === JSON.stringify(known[key])) delete slim[key];
    }
    return slim;
  });

const withLibraryFields = (plan: TripPlanResult) =>
  mapSpots(plan, (spot, known) => ({
    ...Object.fromEntries(LIBRARY_FIELDS.flatMap((key) => (known[key] === undefined ? [] : [[key, known[key]]]))),
    ...spot,
  }));

// 開頭 z 是壓縮過、j 是沒壓縮（舊瀏覽器沒有 CompressionStream）
async function encodeSnapshot(json: string): Promise<string> {
  const bytes = new TextEncoder().encode(json);
  if (typeof CompressionStream === 'undefined') return `j${encodeBase64Url(bytes)}`;
  return `z${encodeBase64Url(await pipeBytes(bytes, new CompressionStream('deflate-raw')))}`;
}

async function decodeSnapshot(encoded: string): Promise<string> {
  const bytes = decodeBase64Url(encoded.slice(1));
  const raw =
    encoded[0] === 'z' ? await pipeBytes(bytes, new DecompressionStream('deflate-raw')) : bytes;
  return new TextDecoder().decode(raw);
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

      const baseOrigin =
        typeof window !== 'undefined'
          ? `${window.location.origin}${window.location.pathname}`
          : 'https://taiwan-trip-plans.pages.dev/';

      if (projectId && apiKey && byteSize < MAX_FIRESTORE_BYTES) {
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

      // 放在 # 後面：不會送到伺服器，避免網址太長被 GitHub Pages 擋掉（414）
      return {
        shareUrl: `${baseOrigin}#trip=${await encodeSnapshot(JSON.stringify(await withoutLibraryFields(plan)))}`,
        storageMode: 'url_snapshot',
      };
    },

    async loadSharedPlan(locationSearch: string): Promise<TripPlanResult | null> {
      const [search, hash = ''] = locationSearch.split('#');
      const trip = new URLSearchParams(hash).get('trip');
      if (trip) {
        try {
          const plan = parseTripFile(await decodeSnapshot(trip));
          return plan && (await withLibraryFields(plan));
        } catch {
          return null;
        }
      }
      const params = new URLSearchParams(search);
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
          return parseTripFile(new TextDecoder().decode(decodeBase64Url(snapshot)));
        } catch {
          return null;
        }
      }

      return null;
    },
  };
}

export const defaultShareClient: ShareClient = createDefaultShareClient();
