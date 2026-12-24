import type { CuratedSpot } from '../../schema/trip';

/**
 * 官方介紹寫明整處休館或封閉的景點（2026-12-23 核對），重建分區資料時一併拿掉。
 * 重新開放後把那一行刪掉再重建即可。
 */
export const CLOSED_SPOTS: Record<string, string> = {
  'gov-Attraction_379000000A_000024': '國立國父紀念館：整修到 2026 年底',
  'gov-Attraction_376430000A_000483': '蓮荷園休閒農場：2027-05-01 重新開放',
  'gov-Attraction_376430000A_001011': '小烏來風景特定區：2026-12-11 起暫停開放',
  'gov-Attraction_376430000A_001012': '小烏來天空繩橋：在小烏來風景特定區裡面',
  'gov-Attraction_376430000A_001418': '台灣高鐵探索館：改裝中，開放日期未定',
  'gov-Attraction_A15010900H_000057': '情人谷：吊橋暫停開放',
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
