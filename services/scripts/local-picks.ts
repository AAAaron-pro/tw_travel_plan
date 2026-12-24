import fs from 'node:fs';
import path from 'node:path';
import { CuratedSpotSchema, type CuratedSpot, type OpenPeriod, type RegionCode, type SpotTag } from '../../schema/trip';

const LOCAL_PICKS_PATH = path.resolve(process.cwd(), 'data/curated/local_picks.json');

type Kind =
  | 'restaurant' | 'snack' | 'cafe' | 'dessert' | 'bar'
  | 'shop' | 'bookstore' | 'experience' | 'hidden_spot' | 'local_event' | 'market';

export type LocalPlace = {
  id: string;
  name: string;
  region: RegionCode;
  area: string;
  address?: string;
  lat: number;
  lng: number;
  kind: Kind;
  // 細分類，清單在 check-local-picks.ts 的 STYLES
  style: string;
  tags: SpotTag[];
  why: string;
  // 網頁上查得到的名單，例如「500碗 2026」
  awards?: string[];
  stayMinutes: number;
  costTwd: number;
  costEstimated?: boolean;
  closedDays: number[];
  closedDaysUnknown?: boolean;
  openHours?: OpenPeriod[];
  openMonths?: number[];
  seasonNote?: string;
  isIndoor: boolean;
  needsBooking?: boolean;
  goodFor?: string[];
  website?: string;
  sources: string[];
  checked: string;
  // 團隊的人自己收藏過的，比代理查到的優先
  handPicked?: boolean;
};

export type AreaGuide = {
  // 已經在資料庫裡的景點填 spotId，只補裡面逛什麼；沒有的填 spot 新增一筆
  spotId?: string;
  spot?: CuratedSpot;
  name: string;
  region: RegionCode;
  bestTime?: string;
  // 店家多半有開的時段，給排程抓順序用；景點本身有營業時間的以它為準
  planHours?: OpenPeriod[];
  picks: Array<{ name: string; note: string }>;
  sources: string[];
};

const FOOD_KINDS: readonly Kind[] = ['restaurant', 'snack', 'cafe', 'dessert', 'bar'];

/** 查不到營業時間的吃喝店家，從自己寫的介紹判斷大概什麼時候開，寧可抓窄一點 */
export function planHoursFor(p: Pick<LocalPlace, 'kind' | 'name' | 'why'>): OpenPeriod[] | undefined {
  if (!FOOD_KINDS.includes(p.kind) || p.kind === 'bar') return undefined;
  const text = `${p.name} ${p.why}`;
  if (/宵夜|居酒屋|(晚上|傍晚|夜裡)[^，。]{0,4}才開/.test(text)) return [{ open: '18:00', close: '23:00' }];
  if (/早午餐|早午食|brunch/i.test(text)) return [{ open: '09:00', close: '14:00' }];
  if (/早餐|早點(?!到)|清晨|半夜兩點/.test(text)) return [{ open: '06:00', close: '11:00' }];
  if (p.kind === 'restaurant') return [{ open: '11:30', close: '14:00' }, { open: '17:30', close: '20:30' }];
  return [{ open: '11:00', close: '18:00' }];
}

export function toSpot(p: LocalPlace): CuratedSpot {
  const isFood = FOOD_KINDS.includes(p.kind);
  const tags = new Set(p.tags);
  if (p.goodFor?.includes('帶小孩')) tags.add('family');
  if (p.goodFor?.includes('聊天')) tags.add('relax');
  // 咖啡甜點兼賣輕食的不算一頓正餐，正餐店附甜點的也不算咖啡點心
  if (p.kind === 'cafe' || p.kind === 'dessert') tags.add('afternoon_tea');
  if (p.kind === 'restaurant' || p.kind === 'snack') tags.delete('afternoon_tea');
  // 選物店、體驗附的茶點不算一站吃的
  if (!isFood) for (const t of ['meal', 'street_food', 'afternoon_tea'] as const) tags.delete(t);
  const tips = [
    p.why,
    p.awards?.length && !p.awards.every((a) => p.why.includes(a.split(' ')[0])) && `入選 ${p.awards.join('、')}。`,
    p.seasonNote,
    p.needsBooking && '要先預約。',
    // 戶外的巷子、老樹、步道沒有店家可以問
    p.closedDaysUnknown &&
      (p.kind !== 'hidden_spot' ? '公休日沒查到，去之前先問店家。' : p.isIndoor && '開放時間沒查到，出發前先確認。'),
    p.address && `地址：${p.address}`,
  ];
  return CuratedSpotSchema.parse({
    id: p.id,
    region: p.region,
    name: p.name,
    category: isFood ? 'food' : p.isIndoor ? 'indoor_backup' : 'sightseeing',
    lat: p.lat,
    lng: p.lng,
    stayMinutes: p.stayMinutes,
    closedDays: p.closedDays,
    ...(p.openHours?.length ? { openHours: p.openHours } : { planHours: planHoursFor(p) }),
    isIndoor: p.isIndoor,
    wheelchairAndStrollerFriendly: false,
    estimatedCostTwd: p.costTwd,
    source: 'curated',
    tips: tips.filter(Boolean).join('\n'),
    area: p.area,
    tags: [...tags],
    ...(p.website?.startsWith('http') ? { sourceUrl: p.website } : {}),
    // 只比「有幾個來源、有沒有自己的網頁」，不是好不好的評分；比知名景點低，免得擠掉每天的第一站
    popularity: 60 + (new Set(p.sources).size > 1 ? 8 : 0) + (p.website ? 4 : 0) + (p.handPicked ? 6 : 0),
    priceSource: p.costEstimated ? 'estimated_by_category' : 'curated',
    hoursVerified: false,
    isLocalPick: true,
    style: p.style,
    ...(p.kind === 'experience' || p.kind === 'bar' ? { isActivity: true } : {}),
    ...(p.openMonths?.length ? { openMonths: p.openMonths } : {}),
  });
}

export function loadLocalPicks(): { places: LocalPlace[]; guides: AreaGuide[] } {
  return JSON.parse(fs.readFileSync(LOCAL_PICKS_PATH, 'utf8'));
}

/** 把「裡面逛什麼」掛到對應的景點上 */
export function withHighlights(spots: CuratedSpot[], guides: AreaGuide[]): CuratedSpot[] {
  return spots.map((s) => {
    const guide = guides.find((g) => (g.spotId ?? g.spot?.id) === s.id);
    if (!guide) return s;
    return { ...s, highlights: guide.picks, ...(guide.planHours && !s.openHours ? { planHours: guide.planHours } : {}) };
  });
}
