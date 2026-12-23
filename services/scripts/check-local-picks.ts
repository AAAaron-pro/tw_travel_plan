/**
 * 在地店家交件檢查。Node 24 可以直接跑，不用裝東西：
 *   node services/scripts/check-local-picks.ts 交件.json          只查格式、位置、重複、配額（幾秒）
 *   node services/scripts/check-local-picks.ts 交件.json --pages  再把每個證據網頁打開，核對店名、日期、歇業字樣
 * 規則說明在 data/curated/LOCAL_PICKS_RULES.md。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** 細分類：一種 kind 底下有幾種樣子，配額照這個算，才不會整個縣市都是同一種咖啡店 */
export const STYLES: Record<string, readonly string[]> = {
  restaurant: ['私廚預約', '家常台菜', '部落料理', '海鮮現撈', '居酒屋串燒', '異國料理', '鍋物', '蔬食', '早午餐'],
  snack: ['早餐老店', '麵飯老攤', '炸物滷味', '銅板點心'],
  cafe: ['老屋咖啡', '看景咖啡', '自家烘豆', '個性咖啡'],
  dessert: ['冰品豆花', '麵包甜點'],
  bar: ['小酒吧'],
  shop: ['古著老件', '選物店', '職人伴手禮', '書店唱片'],
  bookstore: ['書店唱片'],
  experience: ['手作教室', '運動遊戲', '農事部落', '文化體驗'],
  hidden_spot: ['海邊看台', '山林水邊', '田野老樹', '老街巷建築', '神社日式遺構'],
  market: ['市集活動'],
  local_event: ['市集活動'],
};
const GROUPS = {
  吃: ['restaurant', 'snack'],
  喝咖啡甜點: ['cafe', 'dessert', 'bar'],
  買: ['shop', 'bookstore', 'market', 'local_event'],
  玩: ['experience'],
  看: ['hidden_spot'],
} as const;
/** 每個縣市的配額（占比上限或下限）；離島店少，只提醒不擋 */
const SHARE = { 吃: [0, 0.42], 喝咖啡甜點: [0, 0.28], 買: [0.08, 1], 玩: [0.06, 1], 看: [0.18, 1] } as const;
const MAX_STYLE_SHARE = 0.12;
const MAX_AREA_SHARE = 0.35;
const ISLANDS = new Set(['penghu', 'kinmen', 'matsu', 'xiaoliuqiu', 'green_island', 'orchid_island']);

const TAGS = new Set(
  'meal street_food afternoon_tea night_market seafood shopping souvenir old_street scenic photo_spot night_view ocean_view relax nature_walk beach family diy_experience water_sports adventure exhibition culture_history temple hot_spring indoor_ac easy_walk free_spot paid_experience'.split(' '),
);
const EMPTY_PRAISE = /氣氛(很|超)?好|值得一訪|必吃|必訪|必去|CP值|網美|療癒|不容錯過|首選|絕佳|應有盡有|一應俱全|人氣爆棚/;
const CLOSED = /(已|永久|宣布|正式)(歇業|停業|關閉|結束營業)|permanently closed|結束營業|熄燈/i;
const OLDEST_EVIDENCE = '2025-01';
const DUPLICATE_METERS = 300;

export interface Evidence {
  url: string;
  /** 店名在那一頁上的寫法，檢查時會真的去找這幾個字 */
  nameOnPage: string;
  /** 那一頁能證明「那時候還開著」的日期，YYYY-MM */
  date: string;
}
export interface Candidate {
  name: string;
  region: string;
  area: string;
  address?: string;
  lat: number;
  lng: number;
  kind: string;
  style: string;
  tags: string[];
  why: string;
  stayMinutes: number;
  costTwd: number;
  closedDays: number[];
  openHours?: { days?: number[]; open: string; close: string }[];
  isIndoor: boolean;
  evidence: Evidence[];
}
interface Known {
  id: string;
  name: string;
  region: string;
  area?: string;
  lat: number;
  lng: number;
}

export const plain = (s: string) =>
  s.normalize('NFKC').toLowerCase().replaceAll('臺', '台').replaceAll('菓', '果').replace(/[^\p{L}\p{N}]+/gu, '');
const meters = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) =>
  Math.hypot((a.lat - b.lat) * 111_200, (a.lng - b.lng) * 111_200 * Math.cos((a.lat * Math.PI) / 180));
const bigrams = (s: string) => new Set(Array.from({ length: Math.max(0, s.length - 1) }, (_, i) => s.slice(i, i + 2)));

/** 店名像不像：一個包含另一個（至少 3 字），或二字組重疊六成 */
export function isSameName(a: string, b: string): boolean {
  const [x, y] = [plain(a), plain(b)];
  if (x === y) return true;
  if (Math.min(x.length, y.length) >= 3 && (x.includes(y) || y.includes(x))) return true;
  const [p, q] = [bigrams(x), bigrams(y)];
  const shared = [...p].filter((g) => q.has(g)).length;
  return p.size + q.size > 0 && (2 * shared) / (p.size + q.size) >= 0.6;
}

/** 一筆資料的問題；空陣列就是過關 */
export function findProblems(p: Candidate, known: Known[]): string[] {
  const out: string[] = [];
  const missing = ['name', 'region', 'area', 'lat', 'lng', 'kind', 'style', 'tags', 'why', 'stayMinutes', 'costTwd', 'closedDays', 'isIndoor', 'evidence']
    .filter((k) => p[k as keyof Candidate] === undefined);
  if (missing.length > 0) return [`缺欄位 ${missing.join('、')}`];

  if (!STYLES[p.kind]) out.push(`kind 不對：${p.kind}`);
  else if (!STYLES[p.kind].includes(p.style)) out.push(`style「${p.style}」不屬於 ${p.kind}`);
  const badTags = p.tags.filter((t) => !TAGS.has(t));
  if (badTags.length > 0) out.push(`tags 不對：${badTags.join('、')}`);
  if (['restaurant', 'snack'].includes(p.kind) && !p.tags.some((t) => ['meal', 'street_food'].includes(t))) out.push('吃的要有 meal 或 street_food');
  for (const h of p.openHours ?? []) {
    if (![h.open, h.close].every((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t))) out.push(`openHours 格式：${h.open}-${h.close}`);
  }

  if (p.why.length < 12 || p.why.length > 70) out.push(`why ${p.why.length} 字，要 12～70`);
  if (EMPTY_PRAISE.test(p.why)) out.push(`why 有空話：${EMPTY_PRAISE.exec(p.why)?.[0]}`);
  if (/[該此]|\p{Extended_Pictographic}/u.test(p.why)) out.push('why 有不用的字或表情符號');

  const near = known.map((k) => ({ k, m: meters(p, k) })).sort((a, b) => a.m - b.m);
  if (near[0] && near[0].k.region !== p.region) {
    const own = near.find((n) => n.k.region === p.region);
    if (!own || own.m > 5_000) out.push(`座標在 ${near[0].k.region}，不在 ${p.region}`);
  }
  const sameArea = near.find((n) => n.k.region === p.region && n.k.area === p.area);
  if (sameArea && sameArea.m > 12_000) out.push(`座標離「${p.area}」${Math.round(sameArea.m / 1000)} 公里`);
  const twin = near.find((n) => n.m <= DUPLICATE_METERS && isSameName(n.k.name, p.name));
  if (twin) out.push(`App 已有「${twin.k.name}」`);

  const recent = p.evidence.filter((e) => /^20\d\d-(0[1-9]|1[0-2])$/.test(e.date) && e.date >= OLDEST_EVIDENCE);
  if (recent.length === 0) out.push('沒有 2025 年以後還開著的證據');
  if (p.evidence.some((e) => !/^https?:\/\//.test(e.url) || !e.nameOnPage)) out.push('證據要有網址和頁面上的店名');
  if (p.evidence.some((e) => /(google\.[a-z.]+\/maps|maps\.app\.goo\.gl|goo\.gl\/maps)/.test(e.url))) out.push('證據不能用 Google 地圖');
  return out;
}

/** 一個縣市夠不夠多元 */
export function findImbalance(region: string, places: Pick<Candidate, 'kind' | 'style' | 'area'>[]): string[] {
  const n = places.length;
  if (n < 15) return [];
  const out: string[] = [];
  for (const [group, kinds] of Object.entries(GROUPS)) {
    const share = places.filter((p) => (kinds as readonly string[]).includes(p.kind)).length / n;
    const [min, max] = SHARE[group as keyof typeof SHARE];
    if (share < min) out.push(`${region}「${group}」只有 ${Math.round(share * 100)}%，至少 ${min * 100}%`);
    if (share > max) out.push(`${region}「${group}」占 ${Math.round(share * 100)}%，最多 ${max * 100}%`);
  }
  const over = (key: 'style' | 'area', max: number) => {
    const count = new Map<string, number>();
    for (const p of places) count.set(p[key], (count.get(p[key]) ?? 0) + 1);
    for (const [name, c] of count) if (c > Math.max(4, n * max)) out.push(`${region}「${name}」有 ${c} 筆，太集中`);
  };
  over('style', MAX_STYLE_SHARE);
  if (!ISLANDS.has(region)) over('area', MAX_AREA_SHARE);
  return out;
}

type Page = { text?: string; error?: string };
async function readPages(urls: string[], cachePath: string): Promise<Map<string, Page>> {
  const cache = new Map<string, Page>(fs.existsSync(cachePath) ? Object.entries(JSON.parse(fs.readFileSync(cachePath, 'utf8'))) : []);
  const queues = new Map<string, string[]>();
  for (const u of urls) if (cache.get(u)?.text === undefined) queues.set(new URL(u).host, [...(queues.get(new URL(u).host) ?? []), u]);
  // 同一個網站一頁一頁來，不同網站同時抓
  await Promise.all(
    [...queues.values()].map(async (list) => {
      for (const u of list) {
        try {
          const res = await fetch(u, { headers: { 'User-Agent': 'local-picks-check/1.0', 'Accept-Language': 'zh-TW' }, signal: AbortSignal.timeout(12_000) });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const html = await res.text();
          const text = html.replace(/<(script|style)(?![^>]*ld\+json)[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ');
          cache.set(u, { text: text.replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d))).slice(0, 400_000) });
        } catch (e) {
          cache.set(u, { error: e instanceof Error ? e.message : String(e) });
        }
        await new Promise((r) => setTimeout(r, 400));
      }
    }),
  );
  fs.writeFileSync(cachePath, JSON.stringify(Object.fromEntries(cache)));
  return cache;
}

/**
 * 證據等級。A：兩個不同網站都看得到店名；B：一個網站看得到；C：都打不開或找不到店名，不收。
 * 店名附近出現歇業字樣的一律退回人工看。
 */
export function gradeEvidence(evidence: Evidence[], pages: Map<string, Page>): { grade: 'A' | 'B' | 'C'; notes: string[] } {
  const notes: string[] = [];
  const hosts = new Set<string>();
  for (const e of evidence) {
    const page = pages.get(e.url);
    if (page?.text === undefined) {
      notes.push(`打不開 ${e.url}（${page?.error ?? '沒抓'}）`);
      continue;
    }
    const at = plain(page.text).indexOf(plain(e.nameOnPage));
    if (at < 0) {
      notes.push(`找不到「${e.nameOnPage}」 ${e.url}`);
      continue;
    }
    if (CLOSED.test(plain(page.text).slice(Math.max(0, at - 40), at + 80))) notes.push(`店名旁邊有歇業字樣 ${e.url}`);
    hosts.add(new URL(e.url).host.replace(/^www\./, ''));
  }
  return { grade: hosts.size >= 2 ? 'A' : hosts.size === 1 ? 'B' : 'C', notes };
}

const DIGITS = '零一二三四五六七八九';
const toNumber = (s: string): number => {
  if (/^\d+$/.test(s)) return Number(s);
  // 一九三四這種逐字念的年份
  if (/^[零一二三四五六七八九]{4}$/.test(s)) return Number([...s].map((c) => DIGITS.indexOf(c)).join(''));
  if (s.includes('百')) {
    const [hundreds, rest] = s.split('百');
    return (hundreds ? toNumber(hundreds) : 1) * 100 + (rest ? toNumber(rest) : 0);
  }
  if (s.includes('十')) {
    const [tens, ones] = s.split('十');
    return (tens ? toNumber(tens) : 1) * 10 + (ones ? toNumber(ones) : 0);
  }
  return s === '兩' ? 2 : DIGITS.indexOf(s);
};
const toChinese = (n: number): string => {
  if (n < 10) return DIGITS[n];
  if (n < 100) return `${n < 20 ? '' : DIGITS[Math.floor(n / 10)]}十${n % 10 ? DIGITS[n % 10] : ''}`;
  return n % 100 === 0 && n < 1000 ? `${n === 100 ? '' : DIGITS[n / 100]}百` : String(n);
};

/** 介紹裡的年數、代數、價錢、鐘點，在證據網頁上找不到的；多半是憑印象補的 */
export function findUnsupported(why: string, pageText: string): string[] {
  const text = pageText.normalize('NFKC').replace(/\s+/g, '');
  // 前面還有數字的不算，60 年不能拿 160 年當依據
  const has = (s: string) => new RegExp(`(?<![\\d${DIGITS}十百])${s}`).test(text);
  const claims = why
    .normalize('NFKC')
    .matchAll(/(?<![下幾])([零一二三四五六七八九十百兩\d]+)(?:多|幾|餘)?(年(?!代)|代|元|塊(?!塊)|點(?=[開半就前後多才到,。])|個小時|小時)/g);
  return [...claims]
    .filter(([claim, digits, unit]) => {
      // 「坐久一點」「切一塊蛋糕」不是時間和價錢
      if (claim === '一點' || claim === '一塊') return false;
      const n = toNumber(digits);
      const words = [String(n), toChinese(n), ...(n === 2 ? ['兩'] : [])];
      if (unit === '點' && [`0?${n}:`, `${n + 12}:`].some(has)) return false;
      const isMoney = unit === '元' || unit === '塊';
      if (isMoney && has(`\\$${n}`)) return false;
      // 西元年份常寫成「2025 必比登」，後面沒有「年」字；六十年也常寫成一甲子
      if (unit === '年' && (n >= 1000 ? has(String(n)) : n === 60 && text.includes('甲子'))) return false;
      // 「五十多年」對得上網頁的 52 年
      if (unit === '年' && n >= 10 && [...text.matchAll(/(\d+)(?:年|歲)/g)].some((m) => Number(m[1]) >= n && Number(m[1]) <= n * 1.1)) return false;
      const units = unit === '年' ? ['年', '餘年', '多年', '歲', '餘歲', '多歲'] : isMoney ? ['元', '塊'] : [unit];
      return !words.some((w) => units.some((u) => has(w + u)));
    })
    .map(([claim]) => claim);
}

async function main() {
  const [file, ...flags] = process.argv.slice(2);
  const { places } = JSON.parse(fs.readFileSync(file, 'utf8')) as { places: Candidate[] };
  const dir = process.env.REGIONS_DIR ?? path.resolve('data/regions');
  const known = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).flatMap((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as Known[]);
  let bad = 0;
  const report = (name: string, notes: string[]) => {
    if (notes.length === 0) return;
    bad += 1;
    console.log(`X ${name}：${notes.join('；')}`);
  };
  places.forEach((p, i) => {
    const twin = places.slice(0, i).find((o) => o.lat !== undefined && meters(o, p) <= DUPLICATE_METERS && isSameName(o.name, p.name));
    report(p.name, [...findProblems(p, known), ...(twin ? [`和「${twin.name}」重複`] : [])]);
  });
  for (const region of new Set(places.map((p) => p.region))) {
    for (const note of findImbalance(region, places.filter((p) => p.region === region))) console.log(`${ISLANDS.has(region) ? '－' : '!'} ${note}`);
  }
  if (flags.includes('--pages')) {
    const pages = await readPages([...new Set(places.flatMap((p) => (p.evidence ?? []).map((e) => e.url)))], file.replace(/\.json$/, '.pages.json'));
    const grades = { A: 0, B: 0, C: 0 };
    for (const p of places) {
      const { grade, notes } = gradeEvidence(p.evidence ?? [], pages);
      grades[grade] += 1;
      if (grade === 'C' || notes.some((n) => n.includes('歇業'))) report(`[${grade}] ${p.name}`, notes);
      const unsupported = findUnsupported(p.why, (p.evidence ?? []).map((e) => pages.get(e.url)?.text ?? '').join(' '));
      if (grade !== 'C' && unsupported.length > 0) console.log(`? ${p.name}：網頁上找不到「${unsupported.join('、')}」`);
    }
    console.log('證據等級', grades);
  }
  console.log(`${places.length} 筆，${bad} 筆有問題`);
  // 沒抓完的連線不用等
  process.exit(0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
