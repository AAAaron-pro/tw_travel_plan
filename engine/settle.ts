export interface Expense {
  id: string;
  what: string;
  amountTwd: number;
  /** 先付錢的人 */
  payer: string;
  /** 要分攤的人 */
  sharers: string[];
}

export interface Transfer {
  from: string;
  to: string;
  amountTwd: number;
}

/** 一筆每個人分多少；除不盡的零頭一人多 1 元，加起來一定等於原價 */
export function sharesOf({ amountTwd, sharers }: Pick<Expense, 'amountTwd' | 'sharers'>): Map<string, number> {
  const base = Math.floor(amountTwd / sharers.length);
  const extra = amountTwd % sharers.length;
  return new Map(sharers.map((name, i) => [name, base + (i < extra ? 1 : 0)]));
}

/** 每個人先付的減掉要分的：正的是別人欠他，負的是他欠別人；全部加起來是 0 */
export function balances(expenses: Expense[]): Map<string, number> {
  const net = new Map<string, number>();
  const add = (name: string, delta: number) => net.set(name, (net.get(name) ?? 0) + delta);
  for (const expense of expenses) {
    if (expense.sharers.length === 0) continue;
    add(expense.payer, expense.amountTwd);
    for (const [name, share] of sharesOf(expense)) add(name, -share);
  }
  return net;
}

/** 誰給誰多少：欠最多的先給墊最多的人，最多「人數減 1」次就結清 */
export function settle(expenses: Expense[]): Transfer[] {
  const open = [...balances(expenses)].filter(([, net]) => net !== 0).map(([name, net]) => ({ name, net }));
  const transfers: Transfer[] = [];
  while (open.some((p) => p.net > 0)) {
    open.sort((a, b) => a.net - b.net);
    const [from, to] = [open[0], open[open.length - 1]];
    const amountTwd = Math.min(-from.net, to.net);
    transfers.push({ from: from.name, to: to.name, amountTwd });
    from.net += amountTwd;
    to.net -= amountTwd;
  }
  return transfers;
}
