const plain = (name: string) => name.replaceAll('臺', '台').replace(/[（(][^）)]*[）)]|[^\p{L}\p{N}]/gu, '');

// 到處都有的字，相同也不代表是同一個地方
const COMMON_RE =
  /國立|台灣|台北|台中|台南|台東|高雄|澎湖|金門|馬祖|花蓮|宜蘭|新北|市立|[縣市]|遊客中心|文化館|故事館|美術館|博物館|特產|精品|中心|風景區|休閒|園區|步道|觀光工廠|餐廳/g;

/** 相近景點合併時，名稱真的指同一處才借用照片；店家要同名 */
export function canBorrowPhoto(name: string, photoOwner: string, isFood: boolean): boolean {
  const a = plain(name);
  const b = plain(photoOwner);
  if (a === b) return true;
  if (isFood) return a.length >= 3 && b.length >= 3 && (a.includes(b) || b.includes(a));
  const coreA = a.replace(COMMON_RE, '');
  const coreB = b.replace(COMMON_RE, '');
  return [...coreA].some((_, i) => i + 2 <= coreA.length && coreB.includes(coreA.slice(i, i + 2)));
}

/** 同一張圖給三個以上景點用的，是來源網站的「查無圖片」預設圖 */
export function withoutPlaceholders(photos: Record<string, string>): Record<string, string> {
  const uses = new Map<string, number>();
  for (const url of Object.values(photos)) uses.set(url, (uses.get(url) ?? 0) + 1);
  return Object.fromEntries(Object.entries(photos).filter(([, url]) => uses.get(url)! < 3));
}
