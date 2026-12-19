import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

export interface HolidayEntry {
  date: string;
  weekday: number;
  isHoliday: boolean;
  isMakeUpWorkday: boolean;
  description: string;
}

export interface HolidaysDataset {
  generatedAt: string;
  sourceUrl: string;
  years: number[];
  holidays: HolidayEntry[];
  holidayDateMap: Record<string, HolidayEntry>;
}

const RawGovTwRowSchema = z.object({
  西元日期: z.string().regex(/^\d{8}$/),
  星期: z.string().optional(),
  是否放假: z.union([z.string(), z.number(), z.boolean()]),
  備註: z.string().optional().nullable(),
});

const RawNormalizedRowSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  isHoliday: z.boolean(),
  description: z.string().optional().default(''),
});

const RawTaiwanCalendarRowSchema = z.object({
  date: z.string().regex(/^\d{8}$/),
  week: z.string().optional(),
  isHoliday: z.boolean(),
  description: z.string().optional().default(''),
});

export const HolidayEntrySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  weekday: z.number().int().min(0).max(6),
  isHoliday: z.boolean(),
  isMakeUpWorkday: z.boolean(),
  description: z.string(),
});

export const HolidaysDatasetSchema = z.object({
  generatedAt: z.string(),
  sourceUrl: z.string().url(),
  years: z.array(z.number().int()),
  holidays: z.array(HolidayEntrySchema),
  holidayDateMap: z.record(z.string(), HolidayEntrySchema),
});

export const DEFAULT_HOLIDAY_SOURCE_URL =
  'https://data.gov.tw/api/v2/rest/datastore/301000000A-000082-061';

function toIsoDateFromCompact(compact: string): string {
  return `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`;
}

function getWeekdayFromIso(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function parseBoolFlag(value: string | number | boolean): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value === 2 || value === 1;
  const trimmed = value.trim();
  return trimmed === '2' || trimmed === 'true' || trimmed === '1' || trimmed === '是';
}

/**
 * Normalizes Taiwan Directorate-General of Personnel Administration calendar rows
 * from either data.gov.tw Chinese columns or TaiwanCalendar JSON format.
 */
export function normalizeHolidayRows(rawPayload: unknown): HolidayEntry[] {
  const rows: unknown[] = Array.isArray(rawPayload)
    ? rawPayload
    : typeof rawPayload === 'object' &&
        rawPayload !== null &&
        'result' in rawPayload &&
        typeof (rawPayload as { result?: { records?: unknown } }).result?.records !==
          'undefined' &&
        Array.isArray((rawPayload as { result: { records: unknown[] } }).result.records)
      ? (rawPayload as { result: { records: unknown[] } }).result.records
      : [];

  const entries = new Map<string, HolidayEntry>();

  for (const row of rows) {
    const govParsed = RawGovTwRowSchema.safeParse(row);
    if (govParsed.success) {
      const isoDate = toIsoDateFromCompact(govParsed.data.西元日期);
      const weekday = getWeekdayFromIso(isoDate);
      const isHoliday = parseBoolFlag(govParsed.data.是否放假);
      const description = (govParsed.data.備註 ?? '').trim();
      const isMakeUpWorkday =
        !isHoliday &&
        (weekday === 0 || weekday === 6) &&
        (description.includes('補行上班') || description.includes('補班'));

      if (isHoliday || isMakeUpWorkday || description.length > 0) {
        entries.set(isoDate, {
          date: isoDate,
          weekday,
          isHoliday,
          isMakeUpWorkday,
          description,
        });
      }
      continue;
    }

    const twCalParsed = RawTaiwanCalendarRowSchema.safeParse(row);
    if (twCalParsed.success) {
      const isoDate = toIsoDateFromCompact(twCalParsed.data.date);
      const weekday = getWeekdayFromIso(isoDate);
      const isHoliday = twCalParsed.data.isHoliday;
      const description = twCalParsed.data.description.trim();
      const isMakeUpWorkday =
        !isHoliday &&
        (weekday === 0 || weekday === 6) &&
        (description.includes('補行上班') || description.includes('補班'));

      if (isHoliday || isMakeUpWorkday || description.length > 0) {
        entries.set(isoDate, {
          date: isoDate,
          weekday,
          isHoliday,
          isMakeUpWorkday,
          description,
        });
      }
      continue;
    }

    const normParsed = RawNormalizedRowSchema.safeParse(row);
    if (normParsed.success) {
      const isoDate = normParsed.data.date;
      const weekday = getWeekdayFromIso(isoDate);
      const isHoliday = normParsed.data.isHoliday;
      const description = normParsed.data.description.trim();
      const isMakeUpWorkday =
        !isHoliday &&
        (weekday === 0 || weekday === 6) &&
        (description.includes('補行上班') || description.includes('補班'));

      if (isHoliday || isMakeUpWorkday || description.length > 0) {
        entries.set(isoDate, {
          date: isoDate,
          weekday,
          isHoliday,
          isMakeUpWorkday,
          description,
        });
      }
    }
  }

  return Array.from(entries.values()).sort((a, b) => a.date.localeCompare(b.date));
}

export function buildHolidaysDataset(
  entries: HolidayEntry[],
  sourceUrl: string,
  generatedAt = new Date().toISOString()
): HolidaysDataset {
  const years = Array.from(
    new Set(entries.map((entry) => Number(entry.date.slice(0, 4))))
  ).sort((a, b) => a - b);

  const holidayDateMap: Record<string, HolidayEntry> = {};
  for (const entry of entries) {
    holidayDateMap[entry.date] = entry;
  }

  const dataset: HolidaysDataset = {
    generatedAt,
    sourceUrl,
    years,
    holidays: entries,
    holidayDateMap,
  };

  return HolidaysDatasetSchema.parse(dataset);
}

export async function syncHolidays(options?: {
  sourceUrl?: string;
  outputPath?: string;
  fetchFn?: typeof fetch;
}): Promise<HolidaysDataset> {
  const sourceUrl =
    options?.sourceUrl ??
    process.env.HOLIDAY_SOURCE_URL ??
    DEFAULT_HOLIDAY_SOURCE_URL;
  const fetchFn = options?.fetchFn ?? fetch;

  const response = await fetchFn(sourceUrl, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`無法取得政府行政機關辦公日曆表 (HTTP ${response.status})`);
  }

  const rawPayload = (await response.json()) as unknown;
  const entries = normalizeHolidayRows(rawPayload);
  if (entries.length === 0) {
    throw new Error('政府行政機關辦公日曆表解析後筆數為 0，中止寫入以保護既有資料');
  }

  const dataset = buildHolidaysDataset(entries, sourceUrl);
  const outputPath =
    options?.outputPath ?? resolve(process.cwd(), 'data/holidays.json');

  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(dataset, null, 2)}\n`, 'utf-8');
  return dataset;
}

const isCliEntry =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCliEntry) {
  syncHolidays()
    .then((dataset) => {
      console.log(
        `已同步 ${dataset.holidays.length} 筆政府辦公日曆資料至 data/holidays.json`
      );
    })
    .catch((err) => {
      console.error('同步政府辦公日曆失敗：', err);
      process.exitCode = 1;
    });
}
