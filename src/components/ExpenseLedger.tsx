import { useId, useState, type FormEvent } from 'react';
import { Share2, Trash2, UserPlus } from 'lucide-react';
import { settle } from '../../engine/settle';
import type { TripPlanResult } from '../../schema/trip';
import { tripLabel } from '../constants/labels';
import { ledgerText, loadLedger, saveLedger, type Ledger } from '../lib/ledger';

const money = (amount: number) => `NT$ ${amount.toLocaleString('zh-TW')}`;
const LINK =
  'tactile-btn inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--accent-primary-deep)] underline decoration-[var(--border-strong)] underline-offset-4';
const CHOICE =
  'inline-flex min-h-[44px] cursor-pointer items-center rounded-[var(--radius-control)] border border-[var(--border-strong)] px-4 text-[15px] font-semibold has-[:checked]:border-[var(--accent-primary-deep)] has-[:checked]:bg-[var(--accent-primary-deep)] has-[:checked]:text-white has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--accent-primary)]';

/** 旅途中記帳：誰先付、誰要分，算出最後誰給誰多少 */
export function ExpenseLedger({ plan }: { plan: TripPlanResult }) {
  const id = useId();
  const [ledger, setLedger] = useState<Ledger>(() => loadLedger(plan.input));
  const { members, expenses } = ledger;
  const [what, setWhat] = useState('');
  const [amount, setAmount] = useState('');
  const [payer, setPayer] = useState(members[0]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [isNaming, setIsNaming] = useState(false);
  const [removed, setRemoved] = useState<Ledger | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const update = (next: Ledger) => {
    setLedger(next);
    setNotice(saveLedger(plan.input, next) ? '' : '這台手機的空間滿了，這筆沒有存到，關掉網頁就會不見。');
  };

  const sharers = members.filter((m) => !skipped.includes(m));
  const total = expenses.reduce((sum, e) => sum + e.amountTwd, 0);
  const transfers = settle(expenses);

  const handleAdd = (e: FormEvent) => {
    e.preventDefault();
    const amountTwd = Number(amount);
    if (!Number.isInteger(amountTwd) || amountTwd < 1 || amountTwd > 9_999_999) {
      setError('金額請填 1 以上的整數。');
      return;
    }
    if (sharers.length === 0) {
      setError('至少要有一個人分這筆。');
      return;
    }
    setError('');
    setRemoved(null);
    update({
      members,
      expenses: [
        ...expenses,
        { id: `${Date.now().toString(36)}-${expenses.length}`, what: what.trim() || '沒寫名稱', amountTwd, payer, sharers },
      ],
    });
    setWhat('');
    setAmount('');
    setSkipped([]);
  };

  const rename = (old: string, typed: string) => {
    const name = typed.trim();
    if (!name || name === old) return;
    if (members.includes(name)) {
      setNotice(`已經有人叫「${name}」，換一個比較好分。`);
      return;
    }
    const to = (m: string) => (m === old ? name : m);
    // 復原用的舊帳還是舊名字，不能再拿回來
    setRemoved(null);
    if (payer === old) setPayer(name);
    setSkipped(skipped.map(to));
    update({
      members: members.map(to),
      expenses: expenses.map((e) => ({ ...e, payer: to(e.payer), sharers: e.sharers.map(to) })),
    });
  };

  const addMember = () => {
    let n = members.length + 1;
    while (members.includes(`旅伴 ${n}`)) n++;
    setRemoved(null);
    update({ ...ledger, members: [...members, `旅伴 ${n}`] });
  };
  const isUsed = (m: string) => expenses.some((e) => e.payer === m || e.sharers.includes(m));
  const removeMember = (m: string) => {
    const next = members.filter((x) => x !== m);
    if (payer === m) setPayer(next[0]);
    setRemoved(null);
    update({ ...ledger, members: next });
  };

  const handleShare = async () => {
    const text = ledgerText(tripLabel(plan.input), ledger);
    try {
      if (navigator.share) await navigator.share({ text });
      else {
        await navigator.clipboard.writeText(text);
        setNotice('已複製分帳結果，貼到群組就可以。');
      }
    } catch (err) {
      // 使用者自己關掉分享選單不算失敗
      if (!(err instanceof DOMException && err.name === 'AbortError')) setNotice('沒辦法分享，請用截圖。');
    }
  };

  return (
    <section aria-labelledby="ledger-title" id="expense-ledger" className="tabular-nums scroll-mt-20">
      <h2 id="ledger-title" className="text-[28px] font-bold leading-tight">
        記帳分帳
      </h2>
      <p className="mt-1 text-sm text-[var(--text-secondary)]">
        一個人記就好，結果傳給大家。帳只存在這台裝置，不會上傳。
      </p>

      <form onSubmit={handleAdd} noValidate className="mt-6 max-w-2xl space-y-5">
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,9rem)] gap-3">
          <label className="text-sm font-semibold">
            買了什麼
            <input
              value={what}
              onChange={(e) => setWhat(e.target.value)}
              maxLength={30}
              placeholder="例如：晚餐"
              autoComplete="off"
              className="tactile-field mt-1.5 w-full px-3 text-base font-normal"
            />
          </label>
          <label className="text-sm font-semibold">
            金額
            <input
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ''))}
              inputMode="numeric"
              placeholder="0"
              autoComplete="off"
              aria-invalid={error !== ''}
              aria-describedby={error ? `${id}-error` : undefined}
              className="tactile-field mt-1.5 w-full px-3 text-right text-base font-semibold"
            />
          </label>
        </div>
        <fieldset>
          <legend className="text-sm font-semibold">誰先付</legend>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {members.map((m) => (
              <label key={m} className={CHOICE}>
                <input type="radio" name={`${id}-payer`} checked={payer === m} onChange={() => setPayer(m)} className="sr-only" />
                {m}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="text-sm font-semibold">誰要分（點一下可以拿掉）</legend>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {members.map((m) => (
              <label key={m} className={CHOICE}>
                <input
                  type="checkbox"
                  checked={!skipped.includes(m)}
                  onChange={() => setSkipped(skipped.includes(m) ? skipped.filter((s) => s !== m) : [...skipped, m])}
                  className="sr-only"
                />
                {m}
              </label>
            ))}
          </div>
        </fieldset>
        {error && (
          <p id={`${id}-error`} role="alert" className="text-sm text-[var(--status-red-text)]">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <button
            type="submit"
            className="tactile-btn min-h-[48px] rounded-[var(--radius-control)] bg-[var(--accent-primary)] px-8 text-[15px] font-bold text-white hover:bg-[var(--accent-primary-hover)]"
          >
            記下來
          </button>
          <button type="button" aria-expanded={isNaming} onClick={() => setIsNaming(!isNaming)} className={LINK}>
            {isNaming ? '改好了' : '改名字、加人'}
          </button>
        </div>
      </form>

      {isNaming && (
        <ul className="mt-4 max-w-sm border-t border-[var(--border-strong)]">
          {members.map((m, i) => (
            <li key={m} className="flex items-center gap-3 border-b border-[var(--border-subtle)] py-2">
              <input
                defaultValue={m}
                maxLength={12}
                aria-label={`第 ${i + 1} 個人的名字`}
                autoComplete="off"
                onBlur={(e) => {
                  rename(m, e.target.value);
                  // 沒改成就換回原本的名字；改成了這一列會重畫
                  e.target.value = m;
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
                className="tactile-field min-w-0 flex-1 px-3 text-base"
              />
              {members.length > 1 && !isUsed(m) && (
                <button
                  type="button"
                  aria-label={`拿掉${m}`}
                  onClick={() => removeMember(m)}
                  className="tactile-btn inline-flex items-center justify-center"
                >
                  <Trash2 size={18} strokeWidth={1.5} aria-hidden="true" />
                </button>
              )}
            </li>
          ))}
          <li>
            <button type="button" onClick={addMember} className={LINK}>
              <UserPlus size={16} strokeWidth={1.5} aria-hidden="true" />
              加一個人
            </button>
          </li>
        </ul>
      )}

      <div role="status" className="mt-3 text-sm">
        {notice}
        {removed && (
          <span className="flex items-center gap-3">
            已刪掉一筆。
            <button
              type="button"
              onClick={() => {
                update(removed);
                setRemoved(null);
              }}
              className={LINK}
            >
              復原
            </button>
          </span>
        )}
      </div>

      {expenses.length > 0 && (
        <div className="mt-6 grid gap-x-14 gap-y-10 lg:grid-cols-2">
          <div>
            <h3 className="text-[19px] font-bold">最後這樣給</h3>
            {transfers.length === 0 ? (
              <p className="mt-3 text-[15px]">大家剛好打平，不用給錢。</p>
            ) : (
              <ul className="mt-2 border-t border-[var(--border-strong)]">
                {transfers.map((t) => (
                  <li
                    key={`${t.from}-${t.to}`}
                    className="flex items-baseline justify-between gap-4 border-b border-[var(--border-strong)] py-3.5"
                  >
                    <span className="min-w-0">
                      {t.from} 給 {t.to}
                    </span>
                    <strong className="shrink-0 text-[20px]">{money(t.amountTwd)}</strong>
                  </li>
                ))}
              </ul>
            )}
            <button type="button" onClick={handleShare} className={`${LINK} mt-2`}>
              <Share2 size={16} strokeWidth={1.5} aria-hidden="true" />
              傳給大家
            </button>
          </div>
          <div>
            <h3 className="text-[19px] font-bold">
              {expenses.length} 筆，一共 {money(total)}
            </h3>
            <ul className="mt-2 border-t border-[var(--border-strong)]">
              {[...expenses].reverse().map((e) => (
                <li key={e.id} className="flex items-center gap-3 border-b border-[var(--border-subtle)] py-1.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{e.what}</p>
                    <p className="text-sm text-[var(--text-secondary)]">
                      {e.payer}先付，{e.sharers.length === members.length ? '大家分' : `${e.sharers.join('、')}分`}
                    </p>
                  </div>
                  <span className="shrink-0 font-semibold">{money(e.amountTwd)}</span>
                  <button
                    type="button"
                    aria-label={`刪掉${e.what} ${money(e.amountTwd)}`}
                    onClick={() => {
                      setRemoved(ledger);
                      update({ members, expenses: expenses.filter((x) => x.id !== e.id) });
                    }}
                    className="tactile-btn -mr-3 inline-flex shrink-0 items-center justify-center"
                  >
                    <Trash2 size={18} strokeWidth={1.5} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
