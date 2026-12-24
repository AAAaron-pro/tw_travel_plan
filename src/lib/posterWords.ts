import type { RegionCode } from '../../schema/trip';
import type { PosterTrip } from './tripPosterData';
import { stopsOf } from './tripPosterData';

/** 官方英文地名；離島和花東用兩個字，排成上下兩行剛好 */
const ENGLISH_NAMES: Record<RegionCode, string> = {
  penghu: 'PENGHU',
  xiaoliuqiu: 'LIUQIU',
  taipei: 'TAIPEI',
  new_taipei: 'NEW TAIPEI',
  keelung: 'KEELUNG',
  taoyuan: 'TAOYUAN',
  hsinchu: 'HSINCHU',
  miaoli: 'MIAOLI',
  taichung: 'TAICHUNG',
  changhua: 'CHANGHUA',
  nantou: 'NANTOU',
  yunlin: 'YUNLIN',
  chiayi: 'CHIAYI',
  tainan: 'TAINAN',
  kaohsiung: 'KAOHSIUNG',
  pingtung: 'PINGTUNG',
  yilan: 'YILAN',
  hualien_taitung: 'HUALIEN TAITUNG',
  kinmen: 'KINMEN',
  matsu: 'MATSU',
  green_island: 'GREEN ISLAND',
  orchid_island: 'LANYU ISLAND',
  other_tw: 'TAIWAN',
};

interface Theme {
  /** 比對景點名稱和標籤 */
  match: RegExp;
  /** 上下兩行的大字 */
  pair: string;
  /** 一個字，配兩行短詩（自己寫的，不引用別人的作品） */
  word: string;
  poem: [string, string];
}

const THEMES: Theme[] = [
  { match: /燈塔/, pair: 'LIGHT HOUSE', word: 'LIGHT', poem: ['The land runs out of words here,', 'and the light goes on speaking.'] },
  { match: /beach|ocean_view|water_sports/, pair: 'BREAK WATER', word: 'TIDE', poem: ['The sea keeps no calendar.', 'Come when the light is low.'] },
  { match: /瀑布/, pair: 'WATER FALL', word: 'FALLS', poem: ['You hear it before you see it.', 'Then you hear nothing else.'] },
  { match: /湖|潭|埤/, pair: 'LAKE SIDE', word: 'STILL', poem: ['The water holds the whole sky', 'and never spills a drop.'] },
  { match: /森林|林場|nature_walk/, pair: 'FOREST TRAIL', word: 'GREEN', poem: ['Nothing here is in a hurry.', 'Even the light takes its time.'] },
  { match: /山|步道|古道/, pair: 'HIGH LAND', word: 'RIDGE', poem: ['The path keeps climbing', 'long after the talk has stopped.'] },
  { match: /hot_spring/, pair: 'SPRING WATER', word: 'STEAM', poem: ['The cold stays at the door.', 'Stones remember the fire below.'] },
  { match: /night_market|night_view/, pair: 'NIGHT MARKET', word: 'NIGHT', poem: ['A stool by the road, a bowl of steam.', 'Nobody is going home yet.'] },
  { match: /temple/, pair: 'TEMPLE TOWN', word: 'SMOKE', poem: ['One stick, one quiet wish,', 'and the smoke finds its own way up.'] },
  { match: /old_street|culture_history/, pair: 'BACK STREET', word: 'BRICK', poem: ['These walls have kept every summer.', 'Walk slowly. They are still talking.'] },
  { match: /afternoon_tea|咖啡/, pair: 'COFFEE HOUSE', word: 'SLOW', poem: ['The cup is warm, the street is wide.', 'There is no next thing.'] },
];
const ANY_POEM: [string, string] = ['No reason to hurry.', 'The road already knows the way.'];

/** 兩個縣市就上下各一行；一個縣市配 TAIWAN；三個以上寫環島 */
function placeWord(route: RegionCode[]): string {
  const regions = [...new Set(route)];
  if (regions.length > 2) return 'AROUND TAIWAN';
  const name = regions.map((r) => ENGLISH_NAMES[r]).join(' ');
  if (regions.length === 1 && !name.includes(' ')) return name === 'TAIWAN' ? 'AROUND TAIWAN' : `${name} TAIWAN`;
  return name;
}

/** 大字的建議，最貼近這趟的排前面。pair 是上下兩行，single 是一個字 */
export function suggestWords(trip: Pick<PosterTrip, 'regions' | 'days'>, layout: 'pair' | 'single'): string[] {
  const stops = trip.days.flatMap(stopsOf).map((s) => `${s.name} ${s.tags.join(' ')}`);
  const count = (t: Theme) => stops.filter((s) => t.match.test(s)).length;
  const themes = [...THEMES].sort((a, b) => count(b) - count(a));
  if (layout === 'pair') return [placeWord(trip.regions), ...themes.map((t) => t.pair)];
  return themes.map((t) => t.word);
}

export const poemFor = (word: string) => THEMES.find((t) => t.word === word)?.poem ?? ANY_POEM;

/** 使用者自己打的字：海報字體只有英文和數字，其他的拿掉 */
export const cleanWord = (typed: string) =>
  typed
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 20)
    .trim();

/** 排成上下兩行，兩行盡量一樣長；短的字一行就好 */
export function splitWord(word: string): string[] {
  const parts = word.split(' ');
  if (parts.length === 1) {
    if (word.length < 8) return [word];
    const half = Math.ceil(word.length / 2);
    return [word.slice(0, half), word.slice(half)];
  }
  let best = [word];
  for (let i = 1; i < parts.length; i++) {
    const lines = [parts.slice(0, i).join(' '), parts.slice(i).join(' ')];
    const longest = (l: string[]) => Math.max(...l.map((x) => x.length));
    if (longest(lines) < longest(best)) best = lines;
  }
  return best;
}

const NUMBERS = ['ZERO', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE', 'TEN'];
export const dayWord = (n: number) => `DAY ${NUMBERS[n] ?? n}`;
