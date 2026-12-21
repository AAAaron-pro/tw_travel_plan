import type { CuratedSpot, RegionCode } from '../../schema/trip';
import { PENGHU_SPOTS } from './penghu';
import { XIAOLIUQIU_SPOTS } from './xiaoliuqiu';
import { TAINAN_SPOTS } from './tainan';
import { HUALIEN_TAITUNG_SPOTS } from './hualien_taitung';
import { TAIPEI_SPOTS } from './taipei';
import { OTHER_ISLANDS_SPOTS } from './islands_other';
import { MAINLAND_EXTRA_SPOTS } from './mainland_extra';
import { GOV_OPEN_SPOTS } from './gov_open';

export const CURATED_SPOTS: CuratedSpot[] = [
  ...PENGHU_SPOTS,
  ...XIAOLIUQIU_SPOTS,
  ...TAINAN_SPOTS,
  ...HUALIEN_TAITUNG_SPOTS,
  ...TAIPEI_SPOTS,
  ...OTHER_ISLANDS_SPOTS,
  ...MAINLAND_EXTRA_SPOTS,
  ...GOV_OPEN_SPOTS,
];

export const REGION_LABELS: Record<RegionCode, string> = {
  penghu: '澎湖',
  xiaoliuqiu: '小琉球',
  taipei: '台北',
  new_taipei: '新北',
  keelung: '基隆',
  taoyuan: '桃園',
  hsinchu: '新竹',
  miaoli: '苗栗',
  taichung: '台中',
  changhua: '彰化',
  nantou: '南投',
  yunlin: '雲林',
  chiayi: '嘉義',
  tainan: '台南',
  kaohsiung: '高雄',
  pingtung: '屏東',
  yilan: '宜蘭',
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

export { loadSpotsByRegion, REGION_SPOT_COUNTS } from '../regions';
