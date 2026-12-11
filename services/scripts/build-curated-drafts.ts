import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CuratedSpotSchema, type CuratedSpot, type RegionCode } from '../../schema/trip';
import {
  normalizeTdxTourismSpot,
  type StaticTourismSpotsFile,
  type TdxTourismItem,
} from './sync-tdx-static';

export const LAUNCH_REGIONS = [
  'penghu',
  'xiaoliuqiu',
  'taipei',
  'tainan',
  'hualien_taitung',
] as const satisfies readonly RegionCode[];

export type LaunchRegionCode = (typeof LAUNCH_REGIONS)[number];

export interface CuratedDraftFile {
  region: LaunchRegionCode;
  generatedAt: string;
  reviewChecklist: string[];
  spots: CuratedSpot[];
}

const DRAFT_REVIEW_CHECKLIST = [
  '確認 closedDays（0=週日 .. 6=週六）是否正確',
  '確認 isIndoor（純室內雨備改為 true）與無障礙友善度 wheelchairAndStrollerFriendly',
  '將 tips 改為自然台灣繁體中文避雷提醒（例如停車、潮汐或排隊建議）',
];

function isLaunchRegion(region: RegionCode): region is LaunchRegionCode {
  return (LAUNCH_REGIONS as readonly string[]).includes(region);
}

/**
 * Converts TDX Tourism V2.1 items (or pre-normalized spots) into 5 launch region
 * draft files with blank/placeholder closedDays, isIndoor, and tips fields
 * validated against CuratedSpotSchema for 4-person team proofreading.
 */
export function buildDraftSpotsByRegion(
  input: Array<TdxTourismItem | CuratedSpot>,
  generatedAt = new Date().toISOString()
): Record<LaunchRegionCode, CuratedDraftFile> {
  const buckets: Record<LaunchRegionCode, CuratedSpot[]> = {
    penghu: [],
    xiaoliuqiu: [],
    taipei: [],
    tainan: [],
    hualien_taitung: [],
  };

  for (const item of input) {
    let spot: CuratedSpot | null = null;
    const preParsed = CuratedSpotSchema.safeParse(item);
    if (preParsed.success) {
      spot = CuratedSpotSchema.parse({
        ...preParsed.data,
        closedDays: [],
        isIndoor: false,
        tips: '待團隊校對補充',
        source: 'tdx_v2',
      });
    } else {
      spot = normalizeTdxTourismSpot(item as TdxTourismItem, 'scenic', {
        blankReviewFields: true,
      });
    }

    if (spot && isLaunchRegion(spot.region)) {
      buckets[spot.region].push(spot);
    }
  }

  return {
    penghu: {
      region: 'penghu',
      generatedAt,
      reviewChecklist: [...DRAFT_REVIEW_CHECKLIST],
      spots: buckets.penghu,
    },
    xiaoliuqiu: {
      region: 'xiaoliuqiu',
      generatedAt,
      reviewChecklist: [...DRAFT_REVIEW_CHECKLIST],
      spots: buckets.xiaoliuqiu,
    },
    taipei: {
      region: 'taipei',
      generatedAt,
      reviewChecklist: [...DRAFT_REVIEW_CHECKLIST],
      spots: buckets.taipei,
    },
    tainan: {
      region: 'tainan',
      generatedAt,
      reviewChecklist: [...DRAFT_REVIEW_CHECKLIST],
      spots: buckets.tainan,
    },
    hualien_taitung: {
      region: 'hualien_taitung',
      generatedAt,
      reviewChecklist: [...DRAFT_REVIEW_CHECKLIST],
      spots: buckets.hualien_taitung,
    },
  };
}

export async function generateCuratedDraftFiles(options?: {
  inputPath?: string;
  outputDir?: string;
  generatedAt?: string;
}): Promise<Record<LaunchRegionCode, CuratedDraftFile>> {
  const inputPath =
    options?.inputPath ??
    resolve(process.cwd(), 'data/static/tourism-v2-spots.json');
  const outputDir =
    options?.outputDir ?? resolve(process.cwd(), 'data/curated/drafts');
  const generatedAt = options?.generatedAt ?? new Date().toISOString();

  const rawText = await readFile(inputPath, 'utf-8');
  const parsed = JSON.parse(rawText) as
    | StaticTourismSpotsFile
    | Array<TdxTourismItem | CuratedSpot>;
  const items = Array.isArray(parsed) ? parsed : parsed.spots ?? [];

  const drafts = buildDraftSpotsByRegion(items, generatedAt);
  await mkdir(outputDir, { recursive: true });

  const summary: Record<string, number> = {};
  for (const region of LAUNCH_REGIONS) {
    const filePayload = drafts[region];
    summary[region] = filePayload.spots.length;
    await writeFile(
      resolve(outputDir, `${region}.draft.json`),
      `${JSON.stringify(filePayload, null, 2)}\n`,
      'utf-8'
    );
  }

  await writeFile(
    resolve(outputDir, 'index.json'),
    `${JSON.stringify({ generatedAt, counts: summary }, null, 2)}\n`,
    'utf-8'
  );

  return drafts;
}

const isCliEntry =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCliEntry) {
  generateCuratedDraftFiles()
    .then((drafts) => {
      const counts = LAUNCH_REGIONS.map(
        (r) => `${r}:${drafts[r].spots.length}`
      ).join(', ');
      console.log(`已產出 5 區校對初稿 (${counts}) 至 data/curated/drafts/`);
    })
    .catch((err) => {
      console.error('產出初稿 JSON 失敗：', err);
      process.exitCode = 1;
    });
}
