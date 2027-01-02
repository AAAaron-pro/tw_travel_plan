import { isFreeTicket } from './parse-open-time';

const AMOUNT = String.raw`(?:NT ?\$?|TWD|\$)? ?(\d{1,3}(?:,\d{3})+|\d{2,4})(?!\d| ?(?:歲|公分|cm|人))`;
const FULL_PRICE_RES = [
  new RegExp(String.raw`(?:全票|成人票?|普通票|一般票|均一票價)[^\d免半優含]{0,8}${AMOUNT}`, 'i'),
  new RegExp(String.raw`(?:門票|入園費用?|入場費|入場券|參觀券|入廠券|清潔費|維護費)[^\d免半優含]{0,8}${AMOUNT}`, 'i'),
  new RegExp(String.raw`^[\s*◆■]*(?:收費方式:)?每人(?:收取)?${AMOUNT}`, 'i'),
  new RegExp(String.raw`^[\s*◆■]*${AMOUNT}元?/人`, 'i'),
];
/** 導覽、體驗或場租的錢，不是進去要付的 */
const NOT_ADMISSION_RE = /免費參觀|無收費|無需收費|開放場域為免費|租賃|場地租借|依用途|無入園費|歡迎自由參觀/;

/** 門票說明寫的一般成人票價；0 是免費，undefined 是沒寫或看不出來 */
export function adultTicketTwd(feeInfo: string | null | undefined): number | undefined {
  const raw = (feeInfo ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (/^無(?:門票)?。?$/.test(raw) || /一律不收取費用/.test(raw) || isFreeTicket(raw)) return 0;
  if (NOT_ADMISSION_RE.test(raw)) return undefined;
  // 括號裡多半是年齡、身高和折抵說明
  const text = raw.replace(/\([^()]*\)|〈[^〉]*〉/g, '');
  for (const re of FULL_PRICE_RES) {
    const price = Number(re.exec(text)?.[1]?.replace(',', ''));
    if (price > 0) return price;
  }
  return undefined;
}

/**
 * 名稱看不出來、差很多的收費景點，2027-01-02 查的一般成人票（平假日不同時取假日價）。
 * 沒附網址的是舊票價或來源不明，只當估計值；票價會變，重建資料時要重查
 */
export const KNOWN_PRICES: Record<string, { twd: number; url?: string }> = {
  野柳地質公園: { twd: 120, url: 'https://www.funtime.com.tw/localtour/yehliu-park?ftfrom=blog-133191-6' },
  九族文化村: { twd: 1100, url: 'https://supertaste.tvbs.com.tw/amp/esg/360640' },
  劍湖山世界主題樂園: { twd: 1199, url: 'https://uptogo.com.tw/?p=2011022' },
  遠雄海洋公園: { twd: 990, url: 'https://travel.yam.com/post/2485' },
  'Xpark 八景島水族館': { twd: 600, url: 'https://www.funtime.com.tw/localtour/taiwan-xpark' },
  小叮噹科學主題樂園: { twd: 399, url: 'https://travel.yam.com/post/2491' },
  小人國: { twd: 1050, url: 'https://supertaste.tvbs.com.tw/amp/pack/357959' },
  頑皮世界野生動物園: { twd: 550, url: 'https://travel.yam.com/post/2486' },
  台北市立兒童新樂園: { twd: 30, url: 'https://laws.gov.taipei/Law/File/0000132778' },
  新竹市立動物園: { twd: 50, url: 'https://uptogo.com.tw/旅遊/新竹市立動物園收費？/' },
  赤崁樓: { twd: 70, url: 'https://wantrich.chinatimes.com/news/20230401900420-420501' },
  '台灣城殘蹟(安平古堡內牆)': { twd: 70, url: 'https://wantrich.chinatimes.com/news/20230401900420-420501' },
  溪頭自然教育園區: { twd: 250, url: 'https://udn.com/news/story/7266/9177512' },
  日月潭纜車站: { twd: 420, url: 'https://gofunit.com/日月潭纜車-交通路線票價/' },
  武陵農場: { twd: 160, url: 'https://travel.yam.com/post/2501' },
  六福水樂園: { twd: 799 },
  麗寶樂園渡假區: { twd: 899 },
  阿里山國家森林遊樂區: { twd: 300 },
  太平山國家森林遊樂區: { twd: 200 },
  東眼山國家森林遊樂區: { twd: 100 },
  '紅毛城園區(新北市立淡水古蹟博物館)': { twd: 80 },
  '滬尾礮台(新北市立淡水古蹟博物館)': { twd: 80 },
  林本源園邸: { twd: 80 },
  '竹山天梯風景區(梯子吊橋)': { twd: 200 },
  // 登島費 100，主要是船票
  龜山島: { twd: 1200 },
};

// 由上往下，先符合的先用；已知票價的同類景點（2027-01-02）幾乎都免費的才寫 0
const RULES: [RegExp, number][] = [
  [/遊客中心|遊客服務/, 0],
  [/觀光工廠|農場|牧場|農業區|酒莊|渡假|度假|文化村|薰衣草森林/, 100],
  [/^(?!.*(公園|保護區|沙灘|步道)).*(樂園|遊樂世界|水族館|海生館)/, 400],
  [/動物園/, 100],
  [/國家森林遊樂區|^.{2,4}森林遊樂區/, 150],
  [/夜市|市場|魚市|市集/, 200],
  [/老街|商圈/, 100],
  [/植物園|地質公園|海洋公園|溫泉|冷泉|海洋世界|天空之橋|纜車|台車|蹦蹦車|小火車|花園|花果園|生態園|生態館|園邸/, 100],
  // 多半要另外搭船
  [/(嶼|島)$/, 100],
  [
    /步道|棧道|古道|登山|林道|自行車|鐵馬|瀑布|燈塔|觀景|瞭望|眺望|夕照|橋$|大橋|吊橋|車站|驛$|漁港|碼頭|港$|海灘|沙灘|海濱|濱海|海岸|公園|廣場|綠地|[濕溼]地/,
    0,
  ],
  [/(宮|廟|寺|殿|祠|教堂|教會|湖|潭|埤|池|水庫|山|岳|峰|嶺|溪|谷|灣|澳|鼻|岬|岩|洞|道|路|街|墓|碑|井|牌坊)([（(].*)?$/, 0],
  [/砲[台臺]|遺址|遺跡|古厝|古宅|部落|隧道|老樹|百貨|購物中心|藝文中心|文化中心|書店|休[憩息]區/, 0],
];

/** 沒有公布票價時，照名稱看得出的類型估每人花費；看不出來用 fallback */
export const estimateSpotCost = (name: string, fallback: number): number =>
  RULES.find(([pattern]) => pattern.test(name))?.[1] ?? fallback;
