// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { CURATED_SPOTS } from '../../data/curated';
import { generateCompleteTripPlan } from '../../engine';
import { mockPenghuTripPlan, mockTainanTripPlan } from '../../schema/mockTripData';
import type { TripInput, TripPlanResult } from '../../schema/trip';
import { App } from '../App';
import {
  computeAdvanceDays,
  engineMutations,
  getDefaultFutureStartDate,
} from '../lib/engineAdapter';
import { buildTripIcsContent } from '../lib/takeaway';
import type { GatewayClient, ShareClient, TripMutationHandlers } from '../types/mutations';

// 避免 jsdom 環境載入真實 Leaflet Canvas/DOM 圖磚造成非同步雜訊
vi.mock('../components/TaiwanMap', () => ({
  default: ({
    day,
  }: {
    day: { dayIndex: number; stops: Array<{ stopId: string; spot: { name: string } }> };
  }) => (
    <div data-testid="mock-taiwan-map">
      國土測繪中心地圖預覽：第 {day.dayIndex} 天（{day.stops.length} 站）
    </div>
  ),
}));

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState({}, '', '/');
});

afterEach(() => {
  cleanup();
});

describe('台灣國內與離島旅遊規劃 UI 元件與互動測試', () => {
  it('1. 預設帶入未來出發日，可修改出發地並加減同團混搭身分人數（含必要陪伴者 1 對 1 上限保護）', () => {
    const generateSpy = vi.fn(engineMutations.generatePlan);
    const mutations: TripMutationHandlers = {
      ...engineMutations,
      generatePlan: generateSpy,
    };

    render(<App mutations={mutations} initialView="survey" />);

    // 預設出發日應為今天往後 7 天，而非舊範本過期日期
    const startDateInput = screen.getByLabelText('出發日期') as HTMLInputElement;
    expect(startDateInput.value).toBe(getDefaultFutureStartDate(7));

    // Step 1：修改出發地
    const originSelect = screen.getByLabelText('從哪裡出發') as HTMLSelectElement;
    expect(originSelect.value).toBe('taipei_keelung');
    fireEvent.change(originSelect, { target: { value: 'kaohsiung' } });
    expect(originSelect.value).toBe('kaohsiung');

    // 切換到 Step 2：加減同團身分人數
    fireEvent.click(screen.getByRole('tab', { name: /2\. 同團身分・票卡/ }));

    const adultCount = screen.getByLabelText('一般成人人數');
    expect(adultCount.textContent).toBe('2');

    fireEvent.click(screen.getByRole('button', { name: '增加一般成人人數' }));
    expect(adultCount.textContent).toBe('3');

    fireEvent.click(screen.getByRole('button', { name: '減少一般成人人數' }));
    expect(adultCount.textContent).toBe('2');

    // 身心障礙旅客為 0 時，必要陪伴者「+」應為 disabled
    const addCompanionBtn = screen.getByRole('button', {
      name: '增加必要陪伴者人數',
    }) as HTMLButtonElement;
    expect(addCompanionBtn.disabled).toBe(true);

    // 增加 1 位身心障礙旅客後，可增加 1 位必要陪伴者
    fireEvent.click(screen.getByRole('button', { name: '增加身心障礙旅客人數' }));
    expect(screen.getByLabelText('身心障礙旅客人數').textContent).toBe('1');
    expect(addCompanionBtn.disabled).toBe(false);

    fireEvent.click(addCompanionBtn);
    expect(screen.getByLabelText('必要陪伴者人數').textContent).toBe('1');
    expect(addCompanionBtn.disabled).toBe(true);

    // 送出表單驗證更新後的 origin 與 group 狀態正確傳入引擎
    fireEvent.click(screen.getByRole('button', { name: /開始排行程、算優惠/ }));

    expect(generateSpy).toHaveBeenCalledTimes(1);
    const submittedInput = generateSpy.mock.calls[0][0];
    expect(submittedInput.origin).toBe('kaohsiung');
    expect(submittedInput.group.adult).toBe(2);
    expect(submittedInput.group.disabled).toBe(1);
    expect(submittedInput.group.disabledCompanion).toBe(1);
  });

  it('2. 主機降級訊號（離線或排隊滿）時溫和引導不跳阻斷視窗，且仍可完整送出表單', async () => {
    const degradedGateway: GatewayClient = {
      parseInput: vi.fn().mockResolvedValue({
        ok: false,
        degradedReason: 'queue_full',
        gentleMessage:
          '目前主機排隊的人比較多，直接點下面表單也很快，優惠跟班表一樣會幫你算好！',
      }),
    };

    const generateSpy = vi.fn(engineMutations.generatePlan);
    const mutations: TripMutationHandlers = {
      ...engineMutations,
      generatePlan: generateSpy,
    };

    render(
      <App
        gatewayClient={degradedGateway}
        mutations={mutations}
        initialView="survey"
        initialDegraded={true}
      />
    );

    // 預設降級提示已溫和顯示
    expect(screen.getByText(/直接點下面表單也很快/)).toBeTruthy();

    // 觸發語意解析再收到 429 降級訊號，依然不阻斷操作
    const nlInput = screen.getByLabelText(/一句話讓主機幫我填/);
    fireEvent.change(nlInput, { target: { value: '明天去台南玩兩天' } });
    fireEvent.click(screen.getByRole('button', { name: /幫我帶入條件/ }));

    await waitFor(() => {
      expect(degradedGateway.parseInput).toHaveBeenCalledWith('明天去台南玩兩天');
    });
    expect(
      screen.getByText(/目前主機排隊的人比較多，直接點下面表單也很快/)
    ).toBeTruthy();

    // 降級狀態下仍可完整送出並進入結果儀表板
    fireEvent.click(screen.getByRole('button', { name: /開始排行程、算優惠/ }));

    await waitFor(() => {
      expect(generateSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText('預算總覽與分帳明細')).toBeTruthy();
    });
  });

  it('2b. 語意解析回傳 missingFields 時只高亮缺漏欄位並自動跳至對應步驟', async () => {
    const partialGateway: GatewayClient = {
      parseInput: vi.fn().mockResolvedValue({
        ok: true,
        parsed: {
          origin: 'taichung_changhua_nantou',
          destination: 'tainan',
        },
        missingFields: ['pace'],
      }),
    };

    render(<App gatewayClient={partialGateway} initialView="survey" />);

    fireEvent.change(screen.getByLabelText(/一句話讓主機幫我填/), {
      target: { value: '台中去台南' },
    });
    fireEvent.click(screen.getByRole('button', { name: /幫我帶入條件/ }));

    await waitFor(() => {
      expect(screen.getByText(/還差「行程節奏」/)).toBeTruthy();
      expect(screen.getByText('行程節奏偏好')).toBeTruthy();
    });
  });

  it('3. 結果頁單點替換（換順路點）、單點切雨備與海象黃燈一鍵切雨備皆透過引擎正確更新', () => {
    const replaceSpy = vi.fn(engineMutations.replaceStop);
    const toggleStopBackupSpy = vi.fn(engineMutations.toggleStopRainBackup);
    const toggleDayBackupSpy = vi.fn(engineMutations.toggleDayRainBackup);

    const mutations: TripMutationHandlers = {
      ...engineMutations,
      replaceStop: replaceSpy,
      toggleStopRainBackup: toggleStopBackupSpy,
      toggleDayRainBackup: toggleDayBackupSpy,
    };

    render(
      <App
        mutations={mutations}
        initialPlan={mockPenghuTripPlan}
        initialView="dashboard"
      />
    );

    const timeline = screen.getByLabelText('每日時間軸與微調');

    // 先點第 1 站的「調整」展開微調列（降噪設計：預設收斂，點一次展開 44px 按鈕組）
    fireEvent.click(
      within(timeline).getByRole('button', { name: '調整：奎壁山摩西分海' })
    );

    // 第 1 天：點擊「換順路點：奎壁山摩西分海」，應換成 data/curated 澎湖其他景點
    expect(within(timeline).getByText('奎壁山摩西分海')).toBeTruthy();
    fireEvent.click(
      within(timeline).getByRole('button', { name: '換順路點：奎壁山摩西分海' })
    );

    expect(replaceSpy).toHaveBeenCalledWith(
      expect.any(Object),
      1,
      'ph-day1-stop1'
    );
    expect(within(timeline).queryByText('奎壁山摩西分海')).toBeNull();
    const validPenghuReplacementNames = CURATED_SPOTS.filter(
      (s) => s.region === 'penghu' && s.id !== 'ph-kuibishan'
    ).map((s) => s.name);
    const firstHeadingAfterReplace = within(timeline).getAllByRole('heading', {
      level: 3,
    })[0].textContent;
    expect(validPenghuReplacementNames).toContain(firstHeadingAfterReplace);

    // 展開第 2 站微調列：測試單點「切雨備」與切回原點
    fireEvent.click(
      within(timeline).getByRole('button', {
        name: '調整：澎湖跨海大橋與二崁聚落',
      })
    );
    fireEvent.click(
      within(timeline).getByRole('button', {
        name: '切雨備：澎湖跨海大橋與二崁聚落',
      })
    );
    expect(toggleStopBackupSpy).toHaveBeenCalledWith(
      expect.any(Object),
      1,
      'ph-day1-stop2'
    );
    expect(within(timeline).getByText('澎湖水族館')).toBeTruthy();

    fireEvent.click(
      within(timeline).getByRole('button', { name: '切雨備：澎湖水族館' })
    );
    expect(
      within(timeline).getByText('澎湖跨海大橋與二崁聚落')
    ).toBeTruthy();

    // 切換到第 2 天（海象黃燈浪高 1.8 公尺）：海象橫幅的「一鍵切雨備」常駐可直接點
    fireEvent.click(within(timeline).getByRole('tab', { name: /第 2 天/ }));
    expect(within(timeline).getByText(/海象黃燈風浪提醒/)).toBeTruthy();
    expect(
      within(timeline).getByText('七美雙心石滬（視開航狀況）')
    ).toBeTruthy();

    fireEvent.click(within(timeline).getByRole('button', { name: '一鍵切雨備' }));
    expect(toggleDayBackupSpy).toHaveBeenCalledWith(
      expect.any(Object),
      2,
      true
    );
    expect(within(timeline).getByText('澎湖海洋地質公園中心')).toBeTruthy();
  });

  it('4. AA 分帳抽屜可正常展開收合，有整數尾差時清楚顯示並核對總額，且 aiSummary 僅在存在時顯示', () => {
    const planWithRemainder: TripPlanResult = {
      ...structuredClone(mockTainanTripPlan),
      budget: {
        originalTotalTwd: 1000,
        discountedTotalTwd: 1000,
        savedTotalTwd: 0,
        transportTwd: 1000,
        lodgingTwd: 0,
        activityAndFoodTwd: 0,
        isOverBudget: false,
        perIdentitySplit: [
          {
            identity: 'adult',
            count: 3,
            transportPerPersonTwd: 333,
            lodgingPerPersonTwd: 0,
            activityPerPersonTwd: 0,
            totalPerPersonTwd: 333,
            appliedDiscounts: ['三人均攤測試'],
          },
        ],
        roundingRemainderTwd: 1,
      },
    };

    render(<App initialPlan={planWithRemainder} initialView="dashboard" />);

    const budgetSection = screen.getByLabelText('預算總覽與分帳明細');

    // mockTainanTripPlan 無 aiSummary，不應顯示「主機白話導讀」
    expect(within(budgetSection).queryByText('主機白話導讀')).toBeNull();

    // 預設分帳抽屜為收合狀態
    const drawerToggle = within(budgetSection).getByRole('button', {
      name: /各身分每人 AA 分帳明細表/,
    });
    expect(drawerToggle.getAttribute('aria-expanded')).toBe('false');
    expect(within(budgetSection).queryByText(/整數分帳尾差/)).toBeNull();

    // 點擊展開 AA 分帳抽屜
    fireEvent.click(drawerToggle);
    expect(drawerToggle.getAttribute('aria-expanded')).toBe('true');
    expect(within(budgetSection).getByText(/一般成人 × 3 人/)).toBeTruthy();
    expect(within(budgetSection).getByText(/整數分帳尾差 \+NT\$ 1/)).toBeTruthy();
    expect(within(budgetSection).getByText(/核對總額：NT\$ 1,000/)).toBeTruthy();
  });

  it('5. 外帶工具：支援 .ics 匯出格式與旅伴唯讀分享「複製到我的裝置微調」', async () => {
    const ics = buildTripIcsContent(mockPenghuTripPlan);
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('SUMMARY:奎壁山摩西分海');
    expect(ics).toContain('END:VCALENDAR');

    window.history.replaceState({}, '', '/?share=test-doc-1');
    const mockShareClient: ShareClient = {
      createReadOnlyShare: vi.fn().mockResolvedValue({
        shareUrl: 'https://taiwan-trip-plans.pages.dev/?share=test-doc-1',
        storageMode: 'firestore',
      }),
      loadSharedPlan: vi.fn().mockResolvedValue(structuredClone(mockPenghuTripPlan)),
    };

    render(<App shareClient={mockShareClient} initialView="survey" />);

    // 自動切到唯讀結果頁並隱藏微調按鈕
    await waitFor(() => {
      expect(screen.getByText(/旅伴唯讀分享模式/)).toBeTruthy();
    });
    // 唯讀模式不顯示調整鈕
    expect(
      screen.queryByRole('button', { name: '調整：奎壁山摩西分海' })
    ).toBeNull();

    // 點擊「複製到我的裝置微調」後解鎖調整與微調按鈕
    fireEvent.click(screen.getByRole('button', { name: '複製到我的裝置微調' }));
    fireEvent.click(
      screen.getByRole('button', { name: '調整：奎壁山摩西分海' })
    );
    expect(
      screen.getByRole('button', { name: '換順路點：奎壁山摩西分海' })
    ).toBeTruthy();
  });

  it('6. 全面文案與反 AI Slop 自動掃描：src/ 內零原始 Emoji、零禁用翻譯腔與黑話', () => {
    const srcRoot = join(process.cwd(), 'src');
    const bannedPhrases = [
      '賦能',
      '痛點',
      '閉環',
      '賽道',
      '助力',
      '抓手',
      '予以',
      '進行處理',
      '讓我們拭目以待',
    ];
    const singleCharBans = ['該', '此'];
    const emojiRegex = /\p{Extended_Pictographic}/u;

    function collectSourceFiles(dir: string): string[] {
      const entries = readdirSync(dir);
      const files: string[] = [];
      for (const name of entries) {
        if (name === '__tests__') continue;
        const full = join(dir, name);
        if (statSync(full).isDirectory()) {
          files.push(...collectSourceFiles(full));
        } else if (/\.(ts|tsx|css)$/.test(name)) {
          files.push(full);
        }
      }
      return files;
    }

    const files = collectSourceFiles(srcRoot);
    expect(files.length).toBeGreaterThan(8);

    for (const filePath of files) {
      const content = readFileSync(filePath, 'utf-8');
      expect(emojiRegex.test(content), `${filePath} 不得包含原始 Emoji`).toBe(false);
      for (const word of [...bannedPhrases, ...singleCharBans]) {
        expect(
          content.includes(word),
          `${filePath} 不得包含禁用字詞「${word}」`
        ).toBe(false);
      }
    }
  });

  it('7. 支援景點上下移動順序、刪除、一鍵改平日出發（引擎重算）與 localStorage 離線收藏', () => {
    render(<App initialPlan={mockTainanTripPlan} initialView="dashboard" />);

    const timeline = screen.getByLabelText('每日時間軸與微調');

    // 初始順序：1. 奇美博物館、2. 安平古堡與安平老街
    const headingsBefore = within(timeline)
      .getAllByRole('heading', { level: 3 })
      .map((el) => el.textContent);
    expect(headingsBefore).toEqual(['奇美博物館', '安平古堡與安平老街']);

    // 點擊「編輯行程」開關展開所有站點的微調列
    fireEvent.click(within(timeline).getByRole('button', { name: '編輯行程' }));

    // 將「安平古堡與安平老街」上移
    fireEvent.click(
      within(timeline).getByRole('button', { name: '上移：安平古堡與安平老街' })
    );
    const headingsAfterMove = within(timeline)
      .getAllByRole('heading', { level: 3 })
      .map((el) => el.textContent);
    expect(headingsAfterMove).toEqual(['安平古堡與安平老街', '奇美博物館']);

    // 點擊「改 2026-12-07 出發（省 NT$ 1,800）」，由引擎重算平日行程與金額
    fireEvent.click(
      screen.getByRole('button', { name: /改 2026-12-07 出發/ })
    );
    expect(screen.getByText(/已改為平日 2026-12-07 出發/)).toBeTruthy();

    // 打開「外帶與分享」Action Sheet 並點擊「離線收藏」寫入 localStorage
    fireEvent.click(screen.getByRole('button', { name: /外帶與分享/ }));
    const sheet = screen.getByRole('dialog', { name: '外帶與分享選單' });
    fireEvent.click(within(sheet).getByRole('button', { name: '離線收藏' }));
    expect(within(sheet).getByText(/離線行程夾（1）/)).toBeTruthy();
    fireEvent.click(
      within(sheet).getByRole('button', { name: '關閉外帶與分享選單' })
    );

    // 刪除「奇美博物館」
    fireEvent.click(
      within(timeline).getByRole('button', { name: '刪除：奇美博物館' })
    );
    expect(within(timeline).queryByText('奇美博物館')).toBeNull();
  });

  it('8. 架構師對帳回歸測試：2 大 2 小台北去澎湖 3 天之所有票價、住宿、活動與 AA 分帳與 engine/ 完全一致', () => {
    const input: TripInput = {
      origin: 'taipei_keelung',
      destination: 'penghu',
      startDate: '2027-01-13',
      days: 3,
      budgetPerPersonTwd: 9500,
      lodgingTier: 'standard',
      roomCount: 2,
      group: {
        adult: 2,
        collegeStudent: 0,
        senior65Plus: 0,
        child3To12: 2,
        infantUnder3: 0,
        disabled: 0,
        disabledCompanion: 0,
        offshoreResidentCount: 0,
      },
      passes: {
        tpassRegion: 'none',
      },
      preferredTransport: ['domestic_air', 'ferry'],
      pace: 'balanced',
    };

    const viaAdapter = engineMutations.generatePlan(input);
    const viaEngineDirect = generateCompleteTripPlan(
      input,
      CURATED_SPOTS,
      undefined,
      undefined,
      computeAdvanceDays(input.startDate)
    );

    expect(viaAdapter.budget).toEqual(viaEngineDirect.budget);
    expect(viaAdapter.budget.transportTwd).toBe(7200);
    expect(viaAdapter.budget.lodgingTwd).toBe(12800);
    expect(viaAdapter.budget.activityAndFoodTwd).toBe(10260);
    expect(
      viaAdapter.budget.perIdentitySplit.find((s) => s.identity === 'adult')
        ?.totalPerPersonTwd
    ).toBe(8165);
    expect(
      viaAdapter.budget.perIdentitySplit.find((s) => s.identity === 'child3To12')
        ?.totalPerPersonTwd
    ).toBe(6965);
  });
});
