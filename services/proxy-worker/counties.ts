import type { RegionCode } from '../../schema/trip';

// Worker 與前端的一週預報共用
export const REGION_TO_CWA_COUNTY: Record<RegionCode, string> = {
  penghu: '澎湖縣',
  xiaoliuqiu: '屏東縣',
  taipei: '臺北市',
  new_taipei: '新北市',
  keelung: '基隆市',
  taoyuan: '桃園市',
  hsinchu: '新竹縣',
  miaoli: '苗栗縣',
  taichung: '臺中市',
  changhua: '彰化縣',
  nantou: '南投縣',
  yunlin: '雲林縣',
  chiayi: '嘉義縣',
  tainan: '臺南市',
  kaohsiung: '高雄市',
  pingtung: '屏東縣',
  yilan: '宜蘭縣',
  hualien_taitung: '花蓮縣',
  kinmen: '金門縣',
  matsu: '連江縣',
  green_island: '臺東縣',
  orchid_island: '臺東縣',
  other_tw: '臺北市',
};
