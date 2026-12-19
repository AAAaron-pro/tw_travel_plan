// 把觀光景點開放時間文字（TDX／觀光署 OpenTime）轉成每週固定公休日，0=週日 … 6=週六。
// shortcut: 只認常見星期與「週末／例假日／假日」寫法；國定假日等不定期變動不推算，遇到新寫法再補規則。

const P = '(?:週|周|星期|禮拜|礼拜)';
const D = '[一二三四五六日天]';
const RANGE_SEP = '[至到~～\\-－—]';
const LIST_SEP = '[、,，及和／/]';
const ITEM = `${P}?${D}(?:${RANGE_SEP}${P}?${D})?`;
// 一段星期描述：第一個必須有「週」等前綴，後面可接區間或列舉（例：週一至週五、週六日、週一／週二）
const DAY_EXPR = new RegExp(`${P}${D}(?:${RANGE_SEP}${P}?${D})?(?:${LIST_SEP}?${ITEM})*`, 'g');
const WEEKEND_EXPR = /例假日|週末|周末|假日/g;
const PUBLIC_HOLIDAY_PHRASE = /國定假日|特定假日|連續假日|法定假日/g;
const CLOSED_AFTER = /^[:：]?(?:固定)?(?:公休|休館|休息|休園|閉館|休|不開放)/;
const CLOSED_BEFORE = /(?<![不無])(?:固定)?(?:公休|休館|休息|休園|閉館|不開放|休)日?[:：]?$/;
const ALWAYS_OPEN = /全年無休|全天開放|全日開放|24小時|24小时/;
const IRREGULAR_CLAUSE = new RegExp(`每個?月[^，,。；;()（）【】\\[\\]]*?${P}${D}[^，,。；;()（）【】\\[\\]]*`, 'g');
const IRREGULAR_WORD = /除夕|春節|農曆新年|颱風|不定期|視情況|另行公告/;
const TIME_RE = /\d{1,2}[:：]\d{2}/;
const PAREN_RE = /[（(【\[]([^）)】\]]*)[）)】\]]/g;
const RESTRICT_WORD_RE = /公休|休館|休息|休園|閉館|不開放|休|僅|只/;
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

function stripSingleDaySpecialTimeParens(input: string): string {
  const outside = input.replace(PAREN_RE, '');
  if (!TIME_RE.test(outside)) return input;
  return input.replace(PAREN_RE, (full, inner: string) => {
    if (RESTRICT_WORD_RE.test(inner) || !TIME_RE.test(inner)) return full;
    const matches = [...inner.matchAll(DAY_EXPR)];
    if (matches.length !== 1) return full;
    return expandDays(matches[0][0]).length === 1 ? '' : full;
  });
}

export function parseClosedDays(openTime: string | null | undefined): { closedDays: number[]; confident: boolean } {
  const raw = (openTime ?? '').replace(/\s+/g, '');
  if (!raw) return { closedDays: [], confident: false };
  if (ALWAYS_OPEN.test(raw)) return { closedDays: [], confident: true };

  // 每月特定週的公休不算每週固定，整段拿掉；括號內單日特別時段也不算開放日限制
  const withoutIrregular = raw.replace(IRREGULAR_CLAUSE, '');
  const irregular = withoutIrregular !== raw || IRREGULAR_WORD.test(raw);
  const text = stripSingleDaySpecialTimeParens(withoutIrregular).replace(PUBLIC_HOLIDAY_PHRASE, '__PH__');

  type Token = { kind: 'day' | 'weekend'; index: number; raw: string };
  const tokens: Token[] = [
    ...[...text.matchAll(DAY_EXPR)].map((m) => ({ kind: 'day' as const, index: m.index ?? 0, raw: m[0] })),
    ...[...text.matchAll(WEEKEND_EXPR)].map((m) => ({ kind: 'weekend' as const, index: m.index ?? 0, raw: m[0] })),
  ].sort((a, b) => a.index - b.index);

  const closed = new Set<number>();
  const open = new Set<number>();
  let weekendOpen = false;
  let weekendAlwaysFine = false;
  let consumedUntil = 0;

  for (const tok of tokens) {
    const start = tok.index;
    const end = start + tok.raw.length;
    const after = text.slice(end);
    const beforeSlice = text.slice(Math.max(0, consumedUntil), start);
    const closedAfterMatch = CLOSED_AFTER.exec(after);
    const isClosedBefore = CLOSED_BEFORE.test(beforeSlice) && !/^[:：]?\d{1,2}[:：]\d{2}/.test(after);
    const isClosed = Boolean(closedAfterMatch) || isClosedBefore;

    if (tok.kind === 'day') {
      const target = isClosed ? closed : open;
      for (const d of expandDays(tok.raw)) target.add(d);
    } else if (isClosed) {
      closed.add(0);
      closed.add(6);
    } else {
      const clauseAfter = after.split(/[，,。；;()（）【】\[\]]/, 1)[0] ?? '';
      if (/^(?:及|和|與|、|\/|／|__PH__)*?(?:照常|正常|不休)/.test(clauseAfter)) {
        weekendAlwaysFine = true;
      } else if (/^(?:及|和|與|、|\/|／|__PH__)*?(?:\d{1,2}[:：]\d{2}|營業|開放)/.test(clauseAfter)) {
        weekendOpen = true;
      }
    }

    consumedUntil = closedAfterMatch ? end + closedAfterMatch[0].length : end;
  }

  const sorted = (s: Iterable<number>) => [...new Set(s)].sort((a, b) => a - b);
  if (closed.size > 0) return { closedDays: sorted(closed), confident: true };
  if (open.size > 0) {
    if (weekendOpen || weekendAlwaysFine) {
      open.add(0);
      open.add(6);
    }
    return { closedDays: sorted([0, 1, 2, 3, 4, 5, 6].filter((d) => !open.has(d))), confident: !irregular };
  }
  if (weekendOpen) return { closedDays: [1, 2, 3, 4, 5], confident: !irregular };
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
