import type { CuratedSpot, SpotTag } from '../../schema/trip';
import { REGION_LABELS, SPOT_TAG_LABELS } from '../constants/labels';

const ACTIVITY_TAGS: SpotTag[] = ['diy_experience', 'water_sports', 'adventure'];

// 店名或說明裡寫明的活動，比大類好找
const ACTIVITY_WORDS =
  /衝浪|SUP|獨木舟|浮潛|潛水|泛舟|賞鯨|飛行傘|攀岩|密室逃脫|卡丁車|陶藝|金工|藍染|皮革|皮件|烘焙|玻璃|蠟燭/;

/** 店家自己的網頁、體驗活動與展覽的介紹頁；體驗再加訂購平台的搜尋頁（只給連結，不搬對方的內容） */
export function bookingLinks(spot: CuratedSpot): Array<{ label: string; url: string }> {
  const isExhibition = spot.id.startsWith('moc-exhibition-');
  if (!spot.isActivity && !spot.isLocalPick && !isExhibition) return [];
  const official = spot.sourceUrl ? [{ label: spot.isLocalPick ? '店家網頁' : '活動介紹', url: spot.sourceUrl }] : [];
  const activity = ACTIVITY_TAGS.find((t) => spot.tags?.includes(t));
  if (!spot.isActivity || !activity) return official;
  const word = `${spot.name} ${spot.tips ?? ''}`.match(ACTIVITY_WORDS)?.[0] ?? SPOT_TAG_LABELS[activity];
  const query = encodeURIComponent(`${REGION_LABELS[spot.region]} ${word}`);
  return [
    ...official,
    { label: 'Klook 找同類活動', url: `https://www.klook.com/zh-TW/search/result/?query=${query}` },
    { label: 'KKday 找同類活動', url: `https://www.kkday.com/zh-tw/product/productlist?keyword=${query}` },
  ];
}
