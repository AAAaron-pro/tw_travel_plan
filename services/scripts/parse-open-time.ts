// 把觀光景點開放時間文字（TDX／觀光署 OpenTime）轉成每週固定公休日，0=週日 … 6=週六。
// shortcut: 只認「週X」這類有前綴的寫法與常見公休詞，「週末」「例假日」不解析；遇到新寫法再補規則。

const P = '(?:週|周|星期|禮拜|礼拜)';
const D = '[一二三四五六日天]';
const RANGE_SEP = '[至到~～\\-－—]';
const LIST_SEP = '[、,，及和]';
const ITEM = `${P}?${D}(?:${RANGE_SEP}${P}?${D})?`;
// 一段星期描述：第一個必須有「週」等前綴，後面可接區間或列舉（例：週一至週五、週六日、週一、週二）
const DAY_EXPR = new RegExp(`${P}${D}(?:${RANGE_SEP}${P}?${D})?(?:${LIST_SEP}?${ITEM})*`, 'g');
const CLOSED_AFTER = /^[:：]?(?:固定)?(?:公休|休館|休息|休園|閉館|休|不開放)/;
const CLOSED_BEFORE = /(?:公休|休館|休息|休園|閉館)日?[:：]$/;
const ALWAYS_OPEN = /全年無休|全天開放|全日開放|24小時|24小时/;
const IRREGULAR_CLAUSE = new RegExp(`每個?月[^，,。；;()（）]*?${P}${D}[^，,。；;()（）]*`, 'g');
const IRREGULAR_WORD = /除夕|春節|農曆新年|颱風|不定期|視情況|另行公告/;
const DAY_NUM: Record<string, number> = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };

function expandDays(expr: string): number[] {
  const days: number[] = [];
  for (const item of expr.split(new RegExp(LIST_SEP))) {
    const chars = item.match(new RegExp(D, 'g')) ?? [];
    const isRange = new RegExp(RANGE_SEP).test(item) && chars.length === 2;
    if (isRange) {
      // 區間可能跨週，例如週三～週一
      let cur = DAY_NUM[chars[0]];
      const end = DAY_NUM[chars[1]];
      days.push(cur);
      while (cur !== end) {
        cur = (cur + 1) % 7;
        days.push(cur);
      }
    } else {
      // 「週六日」這種連寫：每個星期字都算
      for (const c of chars) days.push(DAY_NUM[c]);
    }
  }
  return days;
}

export function parseClosedDays(openTime: string | null | undefined): { closedDays: number[]; confident: boolean } {
  const raw = (openTime ?? '').replace(/\s+/g, '');
  if (!raw) return { closedDays: [], confident: false };
  if (ALWAYS_OPEN.test(raw)) return { closedDays: [], confident: true };

  // 每月特定週的公休不算每週固定，整段拿掉
  const text = raw.replace(IRREGULAR_CLAUSE, '');
  const irregular = text !== raw || IRREGULAR_WORD.test(raw);

  const closed = new Set<number>();
  const open = new Set<number>();
  for (const m of text.matchAll(DAY_EXPR)) {
    const start = m.index ?? 0;
    const after = text.slice(start + m[0].length);
    const before = text.slice(0, start);
    const target = CLOSED_AFTER.test(after) || CLOSED_BEFORE.test(before) ? closed : open;
    for (const d of expandDays(m[0])) target.add(d);
  }

  const sorted = (s: Iterable<number>) => [...new Set(s)].sort((a, b) => a - b);
  if (closed.size > 0) return { closedDays: sorted(closed), confident: true };
  if (open.size > 0) {
    return { closedDays: sorted([0, 1, 2, 3, 4, 5, 6].filter((d) => !open.has(d))), confident: !irregular };
  }
  return { closedDays: [], confident: false };
}

export function isFreeTicket(ticketInfo: string | null | undefined): boolean | null {
  const text = (ticketInfo ?? '').trim();
  if (!text) return null;
  const hasAmount =
    /\d+\s*(?:美元|元|塊|圓|TWD)|(?:NT\$|\$|新台幣|台幣|TWD)\s*\d+|[一二三四五六七八九十百千]+元/.test(text);
  if (hasAmount) return false;
  return /免費|免門票|免收費|不收費/.test(text) ? true : null;
}
