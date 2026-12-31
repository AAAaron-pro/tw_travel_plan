import { z } from 'zod';
import type { Expense } from '../../engine/settle';
import { settle } from '../../engine/settle';
import { countTravelers, type TripInput } from '../../schema/trip';

const LedgerSchema = z
  .object({
    members: z.array(z.string().min(1)).min(1),
    expenses: z.array(
      z.object({
        id: z.string().min(1),
        what: z.string(),
        amountTwd: z.number().int().min(1),
        payer: z.string(),
        sharers: z.array(z.string()).min(1),
      })
    ),
  })
  .refine(({ members, expenses }) =>
    expenses.every((e) => members.includes(e.payer) && e.sharers.every((s) => members.includes(s)))
  );
export interface Ledger {
  members: string[];
  expenses: Expense[];
}

// 用出發日和目的地認行程：旅途中改了景點、重排條件，帳還在
const keyOf = (input: Pick<TripInput, 'startDate' | 'destination'>) =>
  `tw_trip_ledger_v1:${input.startDate}:${input.destination}`;

export function loadLedger(input: TripInput): Ledger {
  try {
    const raw = localStorage.getItem(keyOf(input));
    const parsed = raw ? LedgerSchema.safeParse(JSON.parse(raw)) : undefined;
    if (parsed?.success) return parsed.data;
  } catch {
    // 讀不到就從空的開始
  }
  return {
    members: Array.from({ length: Math.max(1, countTravelers(input.group)) }, (_, i) => (i === 0 ? '我' : `旅伴 ${i + 1}`)),
    expenses: [],
  };
}

/** 存不進去時回傳 false，畫面要講清楚 */
export function saveLedger(input: TripInput, ledger: Ledger): boolean {
  try {
    localStorage.setItem(keyOf(input), JSON.stringify(ledger));
    return true;
  } catch {
    return false;
  }
}

const twd = (amount: number) => `${amount.toLocaleString('zh-TW')} 元`;

/** 傳到群組用的文字 */
export function ledgerText(title: string, { expenses }: Ledger): string {
  const total = expenses.reduce((sum, e) => sum + e.amountTwd, 0);
  const transfers = settle(expenses);
  return [
    `${title}分帳，一共 ${twd(total)}`,
    '',
    ...(transfers.length > 0
      ? transfers.map((t) => `${t.from} 給 ${t.to} ${twd(t.amountTwd)}`)
      : ['大家剛好打平，不用給錢']),
    '',
    '明細',
    ...expenses.map((e) => `${e.what} ${twd(e.amountTwd)}，${e.payer}先付，${e.sharers.join('、')}分`),
  ].join('\n');
}
