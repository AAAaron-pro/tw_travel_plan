// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import App from '../App';
import { ExpenseLedger } from '../components/ExpenseLedger';
import { ledgerText, loadLedger } from '../lib/ledger';

const none = { adult: 0, collegeStudent: 0, senior65Plus: 0, child3To12: 0, infantUnder3: 0, disabled: 0, disabledCompanion: 0, offshoreResidentCount: 0 };
const plan = { ...mockPenghuTripPlan, input: { ...mockPenghuTripPlan.input, group: { ...none, adult: 3 } } };
beforeEach(() => localStorage.clear());
afterEach(cleanup);
const add = (what: string, amount: string) => {
  fireEvent.change(screen.getByLabelText('買了什麼'), { target: { value: what } });
  fireEvent.change(screen.getByLabelText('金額'), { target: { value: amount } });
  fireEvent.click(screen.getByRole('button', { name: '記下來' }));
};

describe('記帳分帳', () => {
  it('記一筆就算出誰給誰，重開還在；刪掉可以復原', () => {
    const { unmount } = render(<ExpenseLedger plan={plan} />);
    add('晚餐', '900');
    expect(screen.getByText('旅伴 2 給 我').parentElement!.textContent).toContain('NT$ 300');
    unmount();
    render(<ExpenseLedger plan={plan} />);
    fireEvent.click(screen.getByRole('button', { name: /^刪掉晚餐/ }));
    expect(screen.queryByText('最後這樣給')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '復原' }));
    expect(loadLedger(plan.input).expenses).toHaveLength(1);
  });

  it('可以只讓幾個人分、換人先付；改名字會跟著改到帳上', () => {
    render(<ExpenseLedger plan={plan} />);
    fireEvent.click(within(screen.getByRole('group', { name: '誰先付' })).getByRole('radio', { name: '旅伴 2' }));
    fireEvent.click(within(screen.getByRole('group', { name: /^誰要分/ })).getByRole('checkbox', { name: '我' }));
    add('咖啡', '200');
    expect(screen.getByText('旅伴 3 給 旅伴 2').parentElement!.textContent).toContain('NT$ 100');
    fireEvent.click(screen.getByRole('button', { name: '改名字、加人' }));
    const field = screen.getByLabelText('第 2 個人的名字');
    fireEvent.change(field, { target: { value: '小美' } });
    fireEvent.blur(field);
    expect(screen.getByText('旅伴 3 給 小美')).toBeTruthy();
    // 有帳的人不能拿掉，帳才不會少人
    expect(screen.queryByRole('button', { name: '拿掉小美' })).toBeNull();
    expect(screen.getByRole('button', { name: '拿掉我' })).toBeTruthy();
    expect(ledgerText('澎湖', loadLedger(plan.input))).toContain('旅伴 3 給 小美 100 元');
  });

  it('沒填金額、沒人要分都會提醒；空間滿了會說沒存到', () => {
    render(<ExpenseLedger plan={plan} />);
    add('晚餐', '');
    expect(screen.getByRole('alert').textContent).toContain('金額');
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    add('晚餐', '100');
    full.mockRestore();
    expect(screen.getByRole('status').textContent).toContain('沒有存到');
  });

  it('存的資料壞掉時從空的開始', () => {
    localStorage.setItem(`tw_trip_ledger_v1:${plan.input.startDate}:${plan.input.destination}`, '{"members":["我"],"expenses":[{"payer":"別人"}]}');
    expect(loadLedger(plan.input)).toEqual({ members: ['我', '旅伴 2', '旅伴 3'], expenses: [] });
  });

  it('花費頁看得到；朋友分享來的行程不出現', async () => {
    render(<App initialPlan={plan} initialView="dashboard" />);
    fireEvent.click(screen.getByRole('button', { name: /看花費/ }));
    expect(screen.getByRole('heading', { name: '記帳分帳' })).toBeTruthy();
    cleanup();
    window.history.replaceState(null, '', '/?share=x');
    render(<App shareClient={{ createReadOnlyShare: vi.fn(), loadSharedPlan: vi.fn(async () => plan) }} />);
    fireEvent.click(await screen.findByRole('button', { name: /看花費/ }));
    expect(screen.queryByRole('heading', { name: '記帳分帳' })).toBeNull();
    window.history.replaceState(null, '', '/');
  });
});
