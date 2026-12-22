// 逐張確認觀光署資料附的照片打得開、大小適合手機，挑一張存進原始資料快取；接著跑 build-all-regions.ts。
// 用法：node -e "import('vite').then(v=>v.runnerImport('./services/scripts/check-photos.ts')).then(r=>r.module.checkPhotos())"
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

type RawRow = { AttractionID?: string; RestaurantID?: string; Images?: Array<{ URL?: string }> };

const MAX_BYTES = 1_200_000;
const MIN_BYTES = 8_000;
const PER_HOST = 4;
const MAX_TRIES = 3;

async function isUsable(url: string): Promise<boolean> {
  try {
    // 不少縣市網站不接受 HEAD；用 GET 拿到檔頭就停，不下載整張
    const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
    await res.body?.cancel();
    const bytes = Number(res.headers.get('content-length') ?? 0);
    return (
      res.ok &&
      (res.headers.get('content-type') ?? '').startsWith('image/') &&
      (bytes === 0 || (bytes >= MIN_BYTES && bytes <= MAX_BYTES))
    );
  } catch {
    return false;
  }
}

export async function checkPhotos(
  rawDir = path.join(os.tmpdir(), 'tw-gov-open-spots', 'extracted'),
  outPath = path.join(os.tmpdir(), 'tw-spot-tags-raw', 'photos.json'),
): Promise<void> {
  const read = (file: string, key: string) =>
    (JSON.parse(fs.readFileSync(path.join(rawDir, file), 'utf8').replace(/^\uFEFF/, '')) as Record<string, RawRow[]>)[key];
  const byHost = new Map<string, Array<{ id: string; urls: string[] }>>();
  let total = 0;
  for (const row of [...read('AttractionList.json', 'Attractions'), ...read('RestaurantList.json', 'Restaurants')]) {
    const id = (row.AttractionID ?? row.RestaurantID ?? '').trim();
    const urls = (row.Images ?? [])
      .map((i) => i.URL ?? '')
      .filter((u) => u.startsWith('https://') && URL.canParse(u))
      .slice(0, MAX_TRIES);
    if (!id || urls.length === 0) continue;
    const { host } = new URL(urls[0]);
    byHost.set(host, [...(byHost.get(host) ?? []), { id, urls }]);
    total += 1;
  }
  const photos: Record<string, string> = {};
  const failed: Record<string, number> = {};
  await Promise.all(
    [...byHost].map(([host, rows]) => {
      const worker = async () => {
        for (let row = rows.pop(); row; row = rows.pop()) {
          // 整個網站都擋外連時不用一張張試
          if ((failed[host] ?? 0) >= 25 && !Object.values(photos).some((u) => new URL(u).host === host)) continue;
          for (const url of row.urls) {
            if (await isUsable(url)) {
              photos[row.id] = url;
              break;
            }
          }
          if (!photos[row.id]) failed[host] = (failed[host] ?? 0) + 1;
        }
      };
      return Promise.all(Array.from({ length: PER_HOST }, worker));
    }),
  );
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(photos), 'utf8');
  console.log(`${total} 筆有照片，${Object.keys(photos).length} 筆可用`);
  console.log(Object.entries(failed).sort((a, b) => b[1] - a[1]).slice(0, 15));
}
