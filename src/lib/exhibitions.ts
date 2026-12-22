import { z } from 'zod';
import type { CuratedSpot, RegionCode } from '../../schema/trip';

// 文化部「展覽資訊」公開資料：不需要金鑰、允許跨網域讀取
export const EXHIBITIONS_URL =
  'https://cloud.culture.tw/frontsite/trans/SearchShowAction.do?method=doFindTypeJ&category=6';
const TIMEOUT_MS = 15_000;
const DEFAULT_STAY_MIN = 75;
const DEFAULT_TICKET_TWD = 100;

const ExhibitionSchema = z.object({
  UID: z.string().min(1),
  title: z.string().min(1),
  startDate: z.string(),
  endDate: z.string(),
  webSales: z.string().nullish(),
  sourceWebPromote: z.string().nullish(),
  showInfo: z.array(
    z.object({
      location: z.string().nullish(),
      locationName: z.string().nullish(),
      price: z.string().nullish(),
      latitude: z.string().nullish(),
      longitude: z.string().nullish(),
    })
  ),
});

// 花東、離島各自有兩個以上的縣市或同縣市的多個島，靠地址分不出來的不收
const COUNTY_REGIONS: Array<[RegExp, RegionCode]> = [
  [/^台北市/, 'taipei'], [/^新北市/, 'new_taipei'], [/^基隆市/, 'keelung'], [/^桃園市/, 'taoyuan'],
  [/^新竹[縣市]/, 'hsinchu'], [/^苗栗縣/, 'miaoli'], [/^台中市/, 'taichung'], [/^彰化縣/, 'changhua'],
  [/^南投縣/, 'nantou'], [/^雲林縣/, 'yunlin'], [/^嘉義[縣市]/, 'chiayi'], [/^台南市/, 'tainan'],
  [/^高雄市/, 'kaohsiung'], [/^屏東縣琉球/, 'xiaoliuqiu'], [/^屏東縣/, 'pingtung'], [/^宜蘭縣/, 'yilan'],
  [/^台東縣綠島/, 'green_island'], [/^台東縣蘭嶼/, 'orchid_island'], [/^(?:花蓮|台東)縣/, 'hualien_taitung'],
  [/^澎湖縣/, 'penghu'], [/^金門縣/, 'kinmen'], [/^連江縣/, 'matsu'],
];

const plain = (text: string) => text.replace(/\s+/g, '').replaceAll('臺', '台');
const toIsoDate = (text: string) => text.slice(0, 10).replaceAll('/', '-');
const httpUrl = (...candidates: Array<string | null | undefined>) =>
  candidates.map((u) => u?.trim()).find((u) => u && /^https?:\/\/\S+$/.test(u) && URL.canParse(u));

/** 票價欄是自由文字：寫免費就是 0，有數字取第一個（多半是全票），都沒有就估 */
function readPrice(text: string): { estimatedCostTwd: number; note: string } {
  if (/免費|免票/.test(text)) return { estimatedCostTwd: 0, note: '免費參觀。' };
  const first = text.replaceAll(',', '').match(/\d+/)?.[0];
  return first && Number(first) <= 3000
    ? { estimatedCostTwd: Number(first), note: '' }
    : { estimatedCostTwd: DEFAULT_TICKET_TWD, note: '票價沒公布，先用估的。' };
}

export interface Exhibition {
  spot: CuratedSpot;
  startDate: string;
  endDate: string;
}

/**
 * 挑出某地區的展覽。座標要落在當地既有景點的範圍內才採用；
 * 沒座標或標錯的，用同名館場的座標，還是沒有就不收。
 */
export function parseExhibitions(
  payload: unknown,
  region: RegionCode,
  librarySpots: CuratedSpot[]
): Exhibition[] {
  if (!Array.isArray(payload)) return [];
  const local = librarySpots.filter((s) => s.region === region);
  if (local.length === 0) return [];
  const range = (values: number[]) => [Math.min(...values) - 0.05, Math.max(...values) + 0.05];
  const [south, north] = range(local.map((s) => s.lat));
  const [west, east] = range(local.map((s) => s.lng));
  const venues = local
    .filter((s) => s.category !== 'food' && s.category !== 'lodging' && plain(s.name).length >= 4)
    .sort((a, b) => b.name.length - a.name.length);

  return payload.flatMap((raw): Exhibition[] => {
    const parsed = ExhibitionSchema.safeParse(raw);
    const show = parsed.data?.showInfo[0];
    if (!parsed.data || !show) return [];
    const { UID, title, startDate, endDate, sourceWebPromote, webSales } = parsed.data;
    const address = plain(show.location ?? '').replace(/^\d+/, '').replace(/^(..[縣市])\d+\1/, '$1');
    if (COUNTY_REGIONS.find(([pattern]) => pattern.test(address))?.[1] !== region) return [];
    const venueName = plain(show.locationName ?? '');
    const lat = Number(show.latitude);
    const lng = Number(show.longitude);
    const venue = venues.find((s) => venueName.includes(plain(s.name)));
    // 常設展不收：館場本身已經是景點，收了只會洗版
    const at =
      venue ?? (lat > south && lat < north && lng > west && lng < east ? { lat, lng } : undefined);
    if (!at || /線上|巡迴|常設/.test(title)) return [];
    const { estimatedCostTwd, note } = readPrice(show.price ?? '');
    const sourceUrl = httpUrl(sourceWebPromote, webSales);
    const area = address.match(/^..[縣市](.{1,3}?[鄉鎮市區])/)?.[1] ?? venue?.area;
    const start = toIsoDate(startDate);
    const end = toIsoDate(endDate);
    return [
      {
        startDate: start,
        endDate: end,
        spot: {
          id: `moc-exhibition-${UID}`,
          region,
          name: title.replace(/<[^>]*>/g, '').trim().slice(0, 60),
          category: 'indoor_backup',
          lat: at.lat,
          lng: at.lng,
          stayMinutes: DEFAULT_STAY_MIN,
          closedDays: venue?.closedDays ?? [],
          isIndoor: true,
          wheelchairAndStrollerFriendly: false,
          estimatedCostTwd,
          source: 'gov_open',
          ...(area ? { area } : {}),
          tags: ['exhibition', 'indoor_ac'],
          priceSource: 'estimated_by_category',
          hoursVerified: false,
          ...(sourceUrl ? { sourceUrl } : {}),
          tips: `在${show.locationName?.trim() || '展場'}，展到 ${end}。${note}休館日與票價請看官網（資料：文化部）。`,
        },
      },
    ];
  });
}

let feed: Promise<unknown> | undefined;

/** 當天有展的展覽；離線、逾時或格式不對時回傳空陣列，下次再試。 */
export async function exhibitionsOn(
  date: string,
  region: RegionCode,
  librarySpots: CuratedSpot[]
): Promise<CuratedSpot[]> {
  feed ??= fetch(EXHIBITIONS_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) }).then((r) =>
    r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))
  );
  try {
    return parseExhibitions(await feed, region, librarySpots)
      .filter((e) => e.startDate <= date && date <= e.endDate)
      .map((e) => e.spot);
  } catch {
    feed = undefined;
    return [];
  }
}
