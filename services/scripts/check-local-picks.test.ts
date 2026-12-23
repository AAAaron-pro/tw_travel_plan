import { describe, expect, it } from 'vitest';
import { STYLES, findImbalance, findProblems, findUnsupported, gradeEvidence, isSameName, type Candidate } from './check-local-picks';
import { loadLocalPicks } from './local-picks';

const shop: Candidate = {
  name: '阿明麵店',
  region: 'tainan',
  area: '中西區',
  lat: 22.99,
  lng: 120.2,
  kind: 'snack',
  style: '麵飯老攤',
  tags: ['meal'],
  why: '乾麵拌自己熬的豬油，切一盤嘴邊肉，中午前就賣完。',
  stayMinutes: 40,
  costTwd: 80,
  closedDays: [1],
  isIndoor: true,
  evidence: [{ url: 'https://a.example/1', nameOnPage: '阿明麵店', date: '2026-05' }],
};
const known = [
  { id: 'tn-1', name: '赤崁樓', region: 'tainan', area: '中西區', lat: 22.9975, lng: 120.2025 },
  { id: 'ks-1', name: '駁二', region: 'kaohsiung', area: '鹽埕區', lat: 22.62, lng: 120.28 },
];

describe('在地店家交件檢查', () => {
  it('合格的過關；分類、座標、重複、證據、空話各自擋得下來', () => {
    expect(findProblems(shop, known)).toEqual([]);
    const problem = (over: Partial<Candidate>) => findProblems({ ...shop, ...over }, known).join();
    expect(problem({ style: '老屋咖啡' })).toContain('不屬於');
    expect(problem({ lat: 22.62, lng: 120.281 })).toContain('座標在 kaohsiung');
    expect(problem({ name: '赤崁樓', lat: 22.9976 })).toContain('App 已有');
    expect(problem({ why: '氣氛很好的一家店，值得一訪，大家都說讚。' })).toContain('空話');
    expect(problem({ evidence: [{ ...shop.evidence[0], date: '2023-01' }] })).toContain('2025');
    expect(problem({ evidence: [{ ...shop.evidence[0], url: 'https://maps.app.goo.gl/x' }] })).toContain('Google');
    expect(problem({ evidence: undefined })).toContain('缺欄位');
  });

  it('證據分級：兩個網站 A、一個 B、都沒有 C；店名旁邊寫歇業要提醒', () => {
    const at = (url: string) => ({ url, nameOnPage: '阿明麵店', date: '2026-05' });
    const pages = new Map([
      ['https://a.example/1', { text: '台南 阿明 麵店 乾麵' }],
      ['https://www.b.example/2', { text: '推薦阿明麵店' }],
      ['https://a.example/3', { text: '阿明麵店（已歇業）' }],
      ['https://c.example/4', { error: 'HTTP 403' }],
    ]);
    expect(gradeEvidence([at('https://a.example/1'), at('https://www.b.example/2')], pages).grade).toBe('A');
    expect(gradeEvidence([at('https://a.example/1'), at('https://c.example/4')], pages).grade).toBe('B');
    expect(gradeEvidence([at('https://c.example/4')], pages).grade).toBe('C');
    expect(gradeEvidence([at('https://a.example/3')], pages).notes.join()).toContain('歇業');
  });

  it('介紹裡的年數、鐘點、價錢，網頁上沒有就抓出來，中文和數字寫法都認得', () => {
    const page = '創立60年 由第3代經營 營業時間 05:00-13:00 乾麵 80元';
    expect(findUnsupported('傳到第三代，賣了六十多年，五點就開，一碗八十元。', page)).toEqual([]);
    expect(findUnsupported('下午三點半後才賣，兩個小時賣完。', '15:30 開賣，大約 2 個小時賣完')).toEqual([]);
    expect(findUnsupported('一九三四年的街屋，開了六十年，2025年入選必比登，石頭一塊塊疊，坐久一點。', '1934年街屋 傳承一甲子 必比登推介2025')).toEqual([]);
    expect(findUnsupported('開了六十年。', '160年的古厝，一百六十年歷史')).toEqual(['六十年']);
    expect(findUnsupported('做了八十年的肉粽，清早六點就開。', '廟口的肉粽老攤')).toEqual(['八十年', '六點']);
  });

  it('同一種店太多、買的看的太少會提醒', () => {
    const many = Array.from({ length: 20 }, () => shop);
    const notes = findImbalance('tainan', many).join();
    for (const word of ['吃', '買', '看', '麵飯老攤', '中西區']) expect(notes).toContain(word);
  });

  it('店名比對認得分店寫法，不會把不同店當同一家', () => {
    expect(isSameName('阿明麵店 永康店', '阿明麵店')).toBe(true);
    expect(isSameName('阿明麵店', '阿華豆花')).toBe(false);
  });

  it('資料庫裡每一筆的細分類都在清單上', () => {
    const wrong = loadLocalPicks().places.filter((p) => !STYLES[p.kind].includes(p.style)).map((p) => `${p.name} ${p.style}`);
    expect(wrong).toEqual([]);
  });
});
