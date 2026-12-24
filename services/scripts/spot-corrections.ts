import type { CuratedSpot } from '../../schema/trip';

/**
 * 官方介紹寫明整處休館或封閉的景點（2026-12-23 核對），重建分區資料時一併拿掉。
 * 重新開放後把那一行刪掉再重建即可。
 */
export const CLOSED_SPOTS: Record<string, string> = {
  'gov-Attraction_379000000A_000024': '國立國父紀念館：整修到 2026 年底',
  'gov-Attraction_376430000A_000483': '蓮荷園休閒農場：2027-05-01 重新開放',
  'gov-Restaurant_A55000000A_003217': '蓮荷園休閒農場（餐飲名單裡的同一處）：2027-05-01 重新開放',
  'gov-Attraction_376430000A_001011': '小烏來風景特定區：2026-12-11 起暫停開放',
  'gov-Attraction_376430000A_001012': '小烏來天空繩橋：在小烏來風景特定區裡面',
  'gov-Attraction_376430000A_000583': '小烏來天空步道：在小烏來風景特定區裡面',
  'gov-Attraction_376430000A_001418': '台灣高鐵探索館：改裝中，開放日期未定',
  'gov-Attraction_A15010900H_000057': '情人谷：吊橋暫停開放',
  'gov-Attraction_376540000A_000300': '加路蘭遊憩區：全區施工到 2026-12-31，重開日期還沒公布',
  'gov-Attraction_A15010100H_000028': '加路蘭（東管處名單裡的同一處）：全區施工到 2026-12-31',
  'gov-Attraction_376540000A_000313': '台東美術館：室內休館到 2027-04-09',
  'gov-Attraction_376540000A_000472': '知本林道瀑布：林道崩塌，部分封閉',
  'gov-Attraction_376550000A_001205': '四八高地瞭望台：暫停開放',
  'osm-node-7211976172': 'Sinasera 24：已歇業',
};

// 只看名稱和公告句型；單獨的「整修」「封閉」多半是歷史介紹，不能當成休館
export const CLOSED_TEXT_RE =
  /整修中\)|整修中）|館內整修中|暫時封閉\)|暫時封閉）|封閉公告|起暫時休園/;

/** 政府資料把這兩處標成莒光鄉，座標其實在北竿島 */
const AREA_FIXES: Record<string, string> = {
  'gov-Attraction_A15010500H_002715': '北竿鄉',
  'osm-node-2463960484': '北竿鄉',
};

export function applySpotCorrections(spots: CuratedSpot[]): CuratedSpot[] {
  return spots
    .filter((s) => !(s.id in CLOSED_SPOTS) && !CLOSED_TEXT_RE.test(`${s.name} ${s.tips ?? ''}`))
    .map((s) => (AREA_FIXES[s.id] ? { ...s, area: AREA_FIXES[s.id] } : s));
}
