// 把觀光景點開放時間文字（TDX／觀光署 OpenTime）轉成每週固定公休日，0=週日 … 6=週六。
// shortcut: 只認常見星期與「週末／例假日／假日」寫法；國定假日等不定期變動不推算，遇到新寫法再補規則。
import { toOpenHours } from '../../engine/openHours';
import type { OpenPeriod } from '../../schema/trip';

const P = '(?:週|周|星期|禮拜|礼拜)';
const D = '[一二三四五六日天]';
const RANGE_SEP = '[至到~～\\-－—▶]';
const LIST_SEP = '[、,，及和／/]';
const ITEM = `${P}?${D}(?:${RANGE_SEP}${P}?${D})?`;
// 一段星期描述：第一個必須有「週」等前綴，後面可接區間或列舉（例：週一至週五、週六日、週一／週二）
const DAY_EXPR = new RegExp(`${P}${D}(?:${RANGE_SEP}${P}?${D})?(?:${LIST_SEP}?${ITEM})*`, 'g');
const WEEKEND_EXPR = /例假日|週末|周末|(?<![非平休])假日/g;
const WEEKDAY_EXPR = /非假日|平常日|平日/g;
const PUBLIC_HOLIDAY_PHRASE = /國定假日|特定假日|連續假日|法定假日/g;
const CLOSED_WORD = '(?:公休|休館|休息|休園|閉館|店休|不開放|休)';
const CLOSED_EXTRA_HOLIDAY = '(?:__PH__|除夕|春節|農曆新年|民俗節日|過年期間?|國定連假|連假|選舉日)';
const CLOSED_AFTER = new RegExp(
  `^(?:(?:${LIST_SEP}|與)${CLOSED_EXTRA_HOLIDAY})*(?:[:：]|為|是|[（(【\\[])?(?:固定)?${CLOSED_WORD}`
);
const CLOSED_BEFORE = new RegExp(
  `(?<![不無])(?:固定)?${CLOSED_WORD}(?:日|時間)?[:：]?(?:固定)?每?$`
);
const CLOSED_HINT_RE = /休館|公休|休息|休園|閉館|店休|不開放/;
const DAILY_OPEN_RE = /(?:不分平假日|每日|每天|天天)[:：]?(?:\d{1,2}[:：]\d{2}|營業|開放)/;
const NO_FIXED_CLOSED_RE = /無固定公休|無公休日/;
// 「10:00-18:00 一二公休」省略了「週」
const BARE_CLOSED_RE = /(?<=\d[:：]\d{2}|[()（）])([一二三四五六日](?:[、,，]?[一二三四五六日])*)(?=(?:公休|店休|休息|休館|休(?:$|[)）])))/g;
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
  const raw = (openTime ?? '').replace(/\s+/g, '').replace(BARE_CLOSED_RE, '週$1');
  if (!raw) return { closedDays: [], confident: false };
  if (ALWAYS_OPEN.test(raw)) return { closedDays: [], confident: true };

  // 每月特定週的公休不算每週固定，整段拿掉；括號內單日特別時段也不算開放日限制
  const withoutIrregular = raw.replace(IRREGULAR_CLAUSE, '');
  const irregular = withoutIrregular !== raw || IRREGULAR_WORD.test(raw);
  const text = stripSingleDaySpecialTimeParens(withoutIrregular).replace(PUBLIC_HOLIDAY_PHRASE, '__PH__');

  type Token = { kind: 'day' | 'weekend' | 'weekday'; index: number; raw: string };
  const tokens: Token[] = [
    ...[...text.matchAll(DAY_EXPR)].map((m) => ({ kind: 'day' as const, index: m.index ?? 0, raw: m[0] })),
    ...[...text.matchAll(WEEKEND_EXPR)].map((m) => ({ kind: 'weekend' as const, index: m.index ?? 0, raw: m[0] })),
    ...[...text.matchAll(WEEKDAY_EXPR)].map((m) => ({ kind: 'weekday' as const, index: m.index ?? 0, raw: m[0] })),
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
    } else if (tok.kind === 'weekday') {
      if (isClosed) {
        for (let d = 1; d <= 5; d += 1) closed.add(d);
      } else if (/^[:：]?(?:\d{1,2}[:：]\d{2}|營業|開放)/.test(after)) {
        for (let d = 1; d <= 5; d += 1) open.add(d);
      }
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

  // 明確寫「不分平假日／每日／每天」或「無公休日」且無固定公休時，不可誤判成只開 1～2 天
  if (DAILY_OPEN_RE.test(text) || (NO_FIXED_CLOSED_RE.test(text) && TIME_RE.test(text))) {
    const uncertain = irregular || /無固定公休/.test(text);
    return { closedDays: [], confident: !uncertain };
  }

  if (open.size > 0) {
    // 「周六、日需來電預約」是說那兩天要預約，不是其他天公休
    if (!TIME_RE.test(text) && new RegExp(`${D}[需須]\\S{0,4}預約`).test(text)) {
      return { closedDays: [], confident: false };
    }
    if (weekendOpen || weekendAlwaysFine) {
      open.add(0);
      open.add(6);
    }
    // 單日特別時段／僅開放部分區域／「亦有」附加說明，不可反解成只有一天營業
    if (open.size === 1 && !weekendOpen) {
      const firstDayTok = tokens.find((t) => t.kind === 'day');
      if (firstDayTok) {
        const beforeTok = text.slice(0, firstDayTok.index);
        const afterTok = text.slice(firstDayTok.index + firstDayTok.raw.length);
        if (
          /^亦/.test(afterTok) ||
          (TIME_RE.test(beforeTok) && (TIME_RE.test(afterTok) || /^僅開放/.test(afterTok)))
        ) {
          return { closedDays: [], confident: false };
        }
      }
    }
    // 保險：有公休字眼但只解析出 ≤ 2 天開放日時不猜測
    if (open.size <= 2 && CLOSED_HINT_RE.test(raw)) {
      return { closedDays: [], confident: false };
    }
    return { closedDays: sorted([0, 1, 2, 3, 4, 5, 6].filter((d) => !open.has(d))), confident: !irregular };
  }
  if (weekendOpen) {
    if (CLOSED_HINT_RE.test(raw)) return { closedDays: [], confident: false };
    const firstWeekendTok = tokens.find((t) => t.kind === 'weekend');
    if (firstWeekendTok) {
      const beforeTok = text.slice(0, firstWeekendTok.index);
      const afterTok = text.slice(firstWeekendTok.index + firstWeekendTok.raw.length);
      if (TIME_RE.test(beforeTok) && TIME_RE.test(afterTok)) {
        return { closedDays: [], confident: false };
      }
    }
    return { closedDays: [1, 2, 3, 4, 5], confident: !irregular };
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

type Range = readonly [string, string];
const RANGE_RE = /(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})/;
// 分季節、場次、入場或點燈時間的寫法，看錯會排到關門後，整筆不收
const UNSURE_HOURS_RE = /夏[季令日天]|冬[季令日天]|\d月|暑假|寒假|旺季|淡季|售票|入[園館場]|點燈|場次|梯次|船班|航班|發車|班次|集合|報到|預約時段|外帶|外送|內用|早餐|午餐|晚餐|下午茶|廚房|點餐|電話|客服/;
const BREAK_RE = /^[)）]?(?:午休|休息|中午休|空班)/;

const pad = (h: number, m: string) => `${String(h).padStart(2, '0')}:${m}`;

function normalizeHours(raw: string): string {
  return raw
    .replace(/\s+/g, '')
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[：∶]/g, ':')
    .replace(/[~～∼〜–—－−‐-]+|(?<=\d)[至到](?=\D{0,3}\d)/g, '-')
    // 「上午9點至下午5點半」
    .replace(/(上午|早上|中午|下午|晚上)?(\d{1,2})[點时時](半|(\d{1,2})分)?/g, (_, half: string, h: string, tail: string, min: string) => {
      const hour = Number(h) + (/下午|晚上/.test(half ?? '') && Number(h) < 12 ? 12 : 0);
      return `${hour}:${tail === '半' ? '30' : (min ?? '00').padStart(2, '0')}`;
    })
    .replace(/(AM|A\.M\.|上午|早上|中午)(?=\d)/gi, '')
    .replace(/(?:PM|P\.M\.|下午|晚上)(\d{1,2}):/gi, (_, h: string) => `${Number(h) < 12 ? Number(h) + 12 : h}:`)
    .replace(/(\d{1,2}:\d{2})[至到](?=\d)/g, '$1-');
}

/** 營業時段；分季節、有歧義或看不懂的寫法回傳 undefined，寧可沒有也不寫錯 */
export function parseOpenHours(openTime: string | null | undefined, closedDays: readonly number[] = []): OpenPeriod[] | undefined {
  const raw = (openTime ?? '').trim();
  if (!raw) return undefined;
  const text = normalizeHours(raw)
    .replace(BARE_CLOSED_RE, '週$1')
    // 「(16:30 停止售票)」不影響幾點關門
    .replace(/[(（][^()（）]*(?:售票|入[園館場]|最後)[^()（）]*[)）]/g, '');
  if (!RANGE_RE.test(text)) {
    return /24小時|24hr|全天開放|全日開放|全天候/i.test(text) && !UNSURE_HOURS_RE.test(text) && !/商家/.test(text)
      ? [{ open: '00:00', close: '24:00' }]
      : undefined;
  }
  if (UNSURE_HOURS_RE.test(text)) return undefined;

  const TOKEN = new RegExp(
    `(?<range>${RANGE_RE.source})|(?<weekday>非假日|平常日|平日)|(?<weekend>例假日|週末|周末|假日)|(?<daily>每日|每天|天天)|(?<day>${DAY_EXPR.source})`,
    'g'
  );
  const everyDay = [0, 1, 2, 3, 4, 5, 6];
  const byDay = new Map<number, Range[]>();
  let days: number[] = everyDay;
  let hadRange = true;
  let closedUntil = 0;
  // 「國定假日」不是每週固定的日子
  const body = text.replace(PUBLIC_HOLIDAY_PHRASE, '');
  for (const m of body.matchAll(TOKEN)) {
    const g = m.groups ?? {};
    const after = body.slice((m.index ?? 0) + m[0].length);
    if (g.range) {
      const [h1, m1, h2, m2] = m.slice(2, 6);
      const [from, to] = [Number(h1), Number(h2)];
      if (from > 23 || to > 24 || Number(m1) > 59 || Number(m2) > 59) return undefined;
      if (BREAK_RE.test(after)) {
        // 中午休息：把包住它的時段切成兩段
        const [bs, be] = [pad(from, m1), pad(to, m2)];
        for (const [d, ranges] of byDay) {
          byDay.set(d, ranges.flatMap((r): Range[] => (r[0] < bs && be < r[1] ? [[r[0], bs], [be, r[1]]] : [r])));
        }
        continue;
      }
      // 「08:00-17:00（平日）」日子寫在後面
      const trailing = /^[(（](平日|非假日|假日|例假日|週末)[^)）]*[)）]/.exec(after)?.[1];
      const target = trailing ? (/平日|非假日/.test(trailing) ? [1, 2, 3, 4, 5] : [0, 6]) : days;
      const open = pad(from, m1);
      const close = (to === 0 && Number(m2) === 0) || (to === 23 && m2 === '59') ? '24:00' : pad(to, m2);
      const isOvernight = close < open;
      // 「09:00-05:30」「11:00-07:30」多半是下午寫漏；不到一小時的也不像營業時間
      if (open === close || (isOvernight && !(close <= '03:00' || (open >= '16:00' && close <= '06:00')))) return undefined;
      if (!isOvernight && (Number(close.slice(0, 2)) - from) * 60 + Number(close.slice(3)) - Number(m1) < 60) return undefined;
      for (const d of target) byDay.set(d, [...(byDay.get(d) ?? []), [open, close]]);
      hadRange = true;
      continue;
    }
    // 公休日由 parseClosedDays 處理，這裡不當成營業日
    const closedAfter = CLOSED_AFTER.exec(after);
    if (closedAfter) {
      closedUntil = (m.index ?? 0) + m[0].length + closedAfter[0].length;
      continue;
    }
    // 「週一休息週二 09:00」的休息是在說週一，後面接時間的就不是公休
    if (g.day && CLOSED_BEFORE.test(body.slice(closedUntil, m.index)) && !/^:?\d/.test(after)) continue;
    const next = g.weekday ? [1, 2, 3, 4, 5] : g.weekend ? [0, 6] : g.daily ? everyDay : expandDays(m[0]);
    // 時間還沒出現前連寫的日子算一組，例如「週六、例假日 10:00-18:00」
    days = hadRange ? next : [...new Set([...days, ...next])];
    hadRange = false;
  }
  for (const d of closedDays) byDay.delete(d);
  if (byDay.size === 0) return undefined;
  for (const ranges of byDay.values()) {
    const sorted = ranges
      .map(([open, close]): Range => [open, close <= open ? '99:99' : close])
      .sort((a, b) => a[0].localeCompare(b[0]));
    // 同一天時段互相重疊，多半是日子沒對上
    if (ranges.length > 3 || sorted.some((r, i) => i > 0 && r[0] < sorted[i - 1][1])) return undefined;
  }
  // 整天只有一小時的，多半是抓到午休
  const hour = (t: string) => Number(t.slice(0, 2)) + Number(t.slice(3)) / 60;
  if ([...byDay.values()].some((rs) => rs.length === 1 && Math.abs(hour(rs[0][1]) - hour(rs[0][0])) <= 1)) return undefined;
  // 沒公休、卻有幾天沒寫到時間的，也代表沒看懂
  if (byDay.size + new Set(closedDays).size < 7) return undefined;
  // 其他天都公休或一樣時就不用寫是哪幾天
  const lists = [...byDay.values()].map((r) => JSON.stringify(r));
  return lists.every((l) => l === lists[0])
    ? toOpenHours(new Map(everyDay.map((d) => [d, [...byDay.values()][0]])))
    : toOpenHours(byDay);
}
