import type { CuratedSpot } from '../../schema/trip';

export type SpotKind = '吃' | '喝' | '逛' | '買' | '玩' | '泡' | '拜' | '走' | '看';

const DRINK_STYLES = new Set(['個性咖啡', '老屋咖啡', '看景咖啡', '自家烘豆', '小酒吧']);
const DRINK_RE = /咖啡|coffee|caf[eé]|茶|酒吧|\bbar\b|果汁|檸檬汁|飲料/i;
const NIGHT_MARKET_RE = /夜市/;
const STROLL_RE = /老街|商圈|市場|市集|花市|百貨|街$/;
const BUY_STYLES = new Set(['職人伴手禮', '選物店', '古著老件']);
const PLAY_STYLES = new Set(['手作教室', '運動遊戲', '文化體驗']);
const PLAY_RE = /樂園|遊樂|休閒農場|觀光農場|動物園|觀光工廠/;
const TEMPLE_RE = /[宮廟寺祠庵巖]|教會|教堂/;
const WALK_RE = /步道|古道|登山|健行|自行車道|森林|林道|瀑布/;
const SEE_RE = /博物館|美術館|文物館|文學|燈塔|古厝|書院|家廟/;

/** 地圖標記上的一個字：到這站主要做什麼。景點常有好幾個標籤，先看店型和名稱，再看標籤 */
export function spotKind({ category, name, style = '', tags = [] }: Pick<CuratedSpot, 'category' | 'name' | 'style' | 'tags'>): SpotKind {
  const has = (...wanted: NonNullable<CuratedSpot['tags']>) => wanted.some((t) => tags.includes(t));
  if (NIGHT_MARKET_RE.test(name)) return '逛';
  if (category === 'food') {
    const isDrink = DRINK_STYLES.has(style) || (!style && !has('meal', 'street_food') && DRINK_RE.test(name));
    return isDrink ? '喝' : '吃';
  }
  if (SEE_RE.test(name)) return '看';
  if (WALK_RE.test(name)) return '走';
  if (has('temple') && TEMPLE_RE.test(name)) return '拜';
  if (has('hot_spring')) return '泡';
  if (PLAY_STYLES.has(style) || has('diy_experience', 'water_sports', 'adventure', 'beach')) return '玩';
  if (BUY_STYLES.has(style)) return '買';
  if (STROLL_RE.test(name) || has('old_street', 'night_market')) return '逛';
  if (has('souvenir')) return '買';
  if (has('exhibition')) return '看';
  if (has('shopping') && (category === 'indoor_backup' || !has('culture_history'))) return '逛';
  if (PLAY_RE.test(name)) return '玩';
  return '看';
}
