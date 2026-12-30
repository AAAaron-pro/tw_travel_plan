import { describe, expect, it } from 'vitest';
import { balances, settle, sharesOf, type Expense } from '../settle';

const pay = (payer: string, amountTwd: number, sharers: string[]): Expense => ({ id: `${payer}${amountTwd}`, what: '', payer, amountTwd, sharers });

describe('分帳', () => {
  it('除不盡時加起來還是原價', () => {
    expect([...sharesOf({ amountTwd: 100, sharers: ['甲', '乙', '丙'] }).values()]).toEqual([34, 33, 33]);
  });

  it('只跟有分到的人算', () => {
    expect(settle([pay('甲', 900, ['甲', '乙', '丙']), pay('乙', 300, ['乙', '丙'])])).toEqual([
      { from: '丙', to: '甲', amountTwd: 450 },
      { from: '乙', to: '甲', amountTwd: 150 },
    ]);
  });

  it('幫別人付、自己不分也算得出來；沒有花費或剛好打平就不用給', () => {
    expect(settle([pay('甲', 250, ['乙'])])).toEqual([{ from: '乙', to: '甲', amountTwd: 250 }]);
    expect(settle([])).toEqual([]);
    expect(settle([pay('甲', 100, ['甲', '乙']), pay('乙', 100, ['甲', '乙'])])).toEqual([]);
  });

  it('隨機 500 組：給完之後大家都打平，次數不超過人數減 1', () => {
    let seed = 7;
    const rand = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 500; round++) {
      const people = Array.from({ length: 2 + rand(9) }, (_, i) => `旅伴${i}`);
      const expenses = Array.from({ length: 1 + rand(20) }, () => {
        const sharers = people.filter(() => rand(3) > 0);
        return pay(people[rand(people.length)], 1 + rand(5000), sharers.length > 0 ? sharers : people);
      });
      const net = balances(expenses);
      expect([...net.values()].reduce((a, b) => a + b, 0)).toBe(0);
      const transfers = settle(expenses);
      for (const { from, to, amountTwd } of transfers) {
        expect(amountTwd).toBeGreaterThan(0);
        net.set(from, net.get(from)! + amountTwd);
        net.set(to, net.get(to)! - amountTwd);
      }
      expect([...net.values()].every((v) => v === 0)).toBe(true);
      expect(transfers.length).toBeLessThan(people.length);
    }
  });
});
