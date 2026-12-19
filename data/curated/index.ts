import type { CuratedSpot, RegionCode } from '../../schema/trip';
import { PENGHU_SPOTS } from './penghu';
import { XIAOLIUQIU_SPOTS } from './xiaoliuqiu';
import { TAINAN_SPOTS } from './tainan';
import { HUALIEN_TAITUNG_SPOTS } from './hualien_taitung';
import { TAIPEI_SPOTS } from './taipei';
import { OTHER_ISLANDS_SPOTS } from './islands_other';
import { GOV_OPEN_SPOTS } from './gov_open';

export const CURATED_SPOTS: CuratedSpot[] = [
  ...PENGHU_SPOTS,
  ...XIAOLIUQIU_SPOTS,
  ...TAINAN_SPOTS,
  ...HUALIEN_TAITUNG_SPOTS,
  ...TAIPEI_SPOTS,
  ...OTHER_ISLANDS_SPOTS,
  ...GOV_OPEN_SPOTS,
];

export const REGION_LABELS: Record<RegionCode, string> = {
  penghu: '澎湖',
  xiaoliuqiu: '小琉球',
  taipei: '台北',
  tainan: '台南',
  hualien_taitung: '花東',
  kinmen: '金門',
  matsu: '馬祖',
  green_island: '綠島',
  orchid_island: '蘭嶼',
  other_tw: '台灣其他地區',
};

export function getSpotsByRegion(region: RegionCode): CuratedSpot[] {
  return CURATED_SPOTS.filter((spot) => spot.region === region);
}
