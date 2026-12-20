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
  formatTripDateRangeSummary,
  getLocalTodayDateString,
} from '../lib/engineAdapter';
import { buildTripIcsContent } from '../lib/takeaway';
import type { GatewayClient, ShareClient, TripMutationHandlers } from '../types/mutations';

// 避免 jsdom 環境載入真實 Leaflet Canvas/DOM 圖磚造成非同步雜訊，並保留互動點位與空白處關閉測試鉤子
vi.mock('../components/TaiwanMap', () => ({
  default: ({
    day,
    highlightedStopId,
    onSelectStop,
    onClearSelection,
  }: {
    day: { dayIndex: number; stops: Array<{ stopId: string; spot: { name: string } }> };
    highlightedStopId?: string | null;
    onSelectStop?: (stopId: string) => void;
    onClearSelection?: () => void;
  }) => (
    <div
      data-testid="mock-taiwan-map"
      data-highlighted-stop-id={highlightedStopId ?? ''}
    >
      <span>
        國土測繪中心地圖預覽：第 {day.dayIndex} 天（{day.stops.length} 站）
      </span>
      <button type="button" onClick={() => onClearSelection?.()}>
        地圖空白處
      </button>
      {day.stops.map((stop, idx) => (
        <button
          key={stop.stopId}
          type="button"
          onClick={() => onSelectStop?.(stop.stopId)}
        >
          地圖編號 {idx + 1}：{stop.spot.name}
        </button>
      ))}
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

    // 首頁直接顯示第 1 步表單（無須先點雙入口卡片），預設出發日為瀏覽器本地今天（YYYY-MM-DD）
    expect(getLocalTodayDateString(new Date(2026, 0, 5, 0, 15, 0))).toBe(
      '2026-01-05'
    );
    expect(formatTripDateRangeSummary('2026-12-19', 1)).toBe(
      '12/19 (週六) 當日來回'
    );
    expect(formatTripDateRangeSummary('2026-12-30', 4)).toBe(
      '12/30 (週三) ～ 01/02 (週六) 回程 · 4 天 3 夜'
    );
    const startDateInput = screen.getByLabelText('出發日期') as HTMLInputElement;
    expect(startDateInput.value).toBe(getLocalTodayDateString());
    expect(screen.getByTestId('trip-date-range-summary').textContent).toContain(
      '當日來回'
    );

    // Step 1：「從哪裡出發」預設未選（請選擇出發地）、「玩幾天」預設為 1 天且減少按鈕停用
    expect(screen.queryByRole('button', { name: /開始排行程、算優惠/ })).toBeNull();
    const originSelect = screen.getByLabelText('從哪裡出發') as HTMLSelectElement;
    expect(originSelect.value).toBe('');
    expect(screen.getByText('1 天')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: '減少旅遊天數' }) as HTMLButtonElement)
        .disabled
    ).toBe(true);

    // 僅選目的地但未選出發地時，仍禁止進入下一步並顯示「請先選擇出發地」
    fireEvent.click(screen.getByRole('button', { name: /離島跳島/ }));
    fireEvent.click(screen.getByRole('button', { name: /^澎湖群島/ }));
    expect(screen.getByText('請先選擇出發地')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: /下一步/ }) as HTMLButtonElement).disabled
    ).toBe(true);

    fireEvent.change(originSelect, { target: { value: 'kaohsiung' } });
    expect(originSelect.value).toBe('kaohsiung');
    fireEvent.click(screen.getByRole('button', { name: /下一步/ }));

    // Step 2：所有身分預設為 0、總計顯示「尚未選擇人數」且未滿 1 人禁止進入下一步
    expect(screen.queryByRole('button', { name: /開始排行程、算優惠/ })).toBeNull();
    expect(
      screen.getByRole('tab', { name: /2 人數/ }).getAttribute('aria-selected')
    ).toBe('true');
    expect(screen.getByText('第 2 步 · 同團身分、票卡')).toBeTruthy();
    const adultCount = screen.getByLabelText('一般成人人數');
    expect(adultCount.textContent).toBe('0');
    expect(screen.getByText('尚未選擇人數')).toBeTruthy();
    expect(screen.getByText('請至少選擇 1 位同行人數')).toBeTruthy();
    const step2NextBtn = screen.getByRole('button', { name: /下一步/ }) as HTMLButtonElement;
    expect(step2NextBtn.disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: '增加一般成人人數' }));
    expect(adultCount.textContent).toBe('1');
    expect(step2NextBtn.disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '增加一般成人人數' }));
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

    fireEvent.click(screen.getByRole('button', { name: /下一步/ }));

    // Step 3：自訂模式先空白，即時帶入第 2 步選好的 4 人預算試算後，填入預算、住宿與房數
    expect(screen.queryByRole('button', { name: /開始排行程、算優惠/ })).toBeNull();
    expect(
      screen.getByRole('tab', { name: /3 預算/ }).getAttribute('aria-selected')
    ).toBe('true');
    expect(screen.getByText('第 3 步 · 預算與住宿')).toBeTruthy();
    expect(screen.getByText(/填寫後將自動試算 4 人全團預算/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText('每人預算上限'), {
      target: { value: '9500' },
    });
    expect(screen.getByText(/目前同行 4 人，全團合計約 NT\$ 38,000/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /舒適商旅・特色民宿/ }));
    expect(screen.getByText(/目前同行 4 人，請點選房間數量/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '增加房間數' }));
    fireEvent.click(screen.getByRole('button', { name: /下一步/ }));

    // Step 4：點選交通與行程節奏後才可送出「開始排行程、算優惠」
    fireEvent.click(screen.getByRole('button', { name: /國內線飛機/ }));
    fireEvent.click(screen.getByRole('button', { name: /剛剛好/ }));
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

    // 首頁最上方直接顯示聚焦式「一句話讓主機幫我填」輸入框與溫和降級提示
    expect(screen.getByText(/直接點下面表單也很快/)).toBeTruthy();

    // 觸發語意解析再收到 429 降級訊號，依然不阻斷操作
    const nlInput = screen.getByLabelText(/一句話讓主機幫我填/);
    fireEvent.change(nlInput, { target: { value: '明天去台南玩兩天' } });
    fireEvent.click(screen.getByRole('button', { name: /^規劃/ }));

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
    fireEvent.click(screen.getByRole('button', { name: /^規劃/ }));

    await waitFor(() => {
      expect(screen.getByText(/還差「行程節奏」/)).toBeTruthy();
      expect(screen.getByText('行程節奏偏好')).toBeTruthy();
      // 進入第 4 層後收起上方大搜尋框，改於右上保留「改用一句話快速填」切換鈕
      expect(screen.queryByLabelText(/一句話讓主機幫我填/)).toBeNull();
      expect(screen.getByRole('button', { name: /改用一句話快速填/ })).toBeTruthy();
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

    // mockTainanTripPlan 無 aiSummary，整個結果頁不應顯示「主機白話導讀」
    expect(screen.queryByText('主機白話導讀')).toBeNull();

    // 分帳分頁預設直接展開 AA 明細表，方便立即核對金額與尾差
    const drawerToggle = within(budgetSection).getByRole('button', {
      name: /各身分每人 AA 分帳明細表/,
    });
    expect(drawerToggle.getAttribute('aria-expanded')).toBe('true');
    expect(within(budgetSection).getByText(/一般成人 × 3 人/)).toBeTruthy();
    expect(within(budgetSection).getByText(/整數分帳尾差 \+NT\$ 1/)).toBeTruthy();
    expect(within(budgetSection).getByText(/核對總額：NT\$ 1,000/)).toBeTruthy();

    // 點擊收合、再點擊重新展開 AA 分帳抽屜
    fireEvent.click(drawerToggle);
    expect(drawerToggle.getAttribute('aria-expanded')).toBe('false');
    expect(within(budgetSection).queryByText(/整數分帳尾差/)).toBeNull();

    fireEvent.click(drawerToggle);
    expect(drawerToggle.getAttribute('aria-expanded')).toBe('true');
    expect(within(budgetSection).getByText(/整數分帳尾差 \+NT\$ 1/)).toBeTruthy();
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

    // 在結果頁直接點擊「加入收藏」，再從頂部右上角打開純粹「我的收藏」離線行程夾
    fireEvent.click(screen.getByRole('button', { name: '加入收藏' }));
    const banner = screen.getByRole('banner');
    fireEvent.click(within(banner).getByRole('button', { name: /收藏/ }));
    const savedDialog = screen.getByRole('dialog', { name: '我的收藏離線行程夾' });
    expect(within(savedDialog).getByText(/離線行程夾（1）/)).toBeTruthy();
    expect(
      within(savedDialog).queryByRole('button', { name: '下載 .ics 行事曆' })
    ).toBeNull();
    fireEvent.click(
      within(savedDialog).getByRole('button', { name: '關閉我的收藏選單' })
    );

    // 打開「匯出與分享」彈窗，只含下載 .ics、列印與分享（不混入離線行程夾）
    fireEvent.click(screen.getByRole('button', { name: '匯出與分享' }));
    const exportDialog = screen.getByRole('dialog', { name: '匯出與分享選單' });
    expect(
      within(exportDialog).getByRole('button', { name: '下載 .ics 行事曆' })
    ).toBeTruthy();
    expect(
      within(exportDialog).getByRole('button', { name: '列印行程單' })
    ).toBeTruthy();
    expect(
      within(exportDialog).getByRole('button', { name: '分享給旅伴' })
    ).toBeTruthy();
    expect(within(exportDialog).queryByText(/離線行程夾/)).toBeNull();
    fireEvent.click(
      within(exportDialog).getByRole('button', { name: '關閉匯出與分享選單' })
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

  it('9. Uber 風格直覺首頁：聚焦輸入框、範例快捷入口、直接展開第 1 層與第 2–4 層收合搜尋框', async () => {
    const generateSpy = vi.fn(engineMutations.generatePlan);
    const mutations: TripMutationHandlers = {
      ...engineMutations,
      generatePlan: generateSpy,
    };

    const originalScrollTo = window.scrollTo;
    const scrollToSpy = vi.fn();
    window.scrollTo = scrollToSpy;

    try {
      render(<App mutations={mutations} initialView="survey" />);

      // 首次載入不應自動捲動（保留最上方搜尋框視野）
      expect(scrollToSpy).not.toHaveBeenCalled();

      // 1. 頂部導覽列不擠放範本按鈕、初始沒有預設行程所以隱藏行動版底部導覽列，並提供頂部右上角「收藏」按鈕
    const banner = screen.getByRole('banner');
    expect(within(banner).queryByRole('button', { name: /澎湖 3 天範本/ })).toBeNull();
    expect(within(banner).queryByRole('button', { name: '行程與分帳結果' })).toBeNull();
    expect(
      screen.queryByRole('navigation', { name: '行動版底部導覽列' })
    ).toBeNull();

    // 點開右上角「收藏」於未收藏時顯示溫柔空白提示
    fireEvent.click(within(banner).getByRole('button', { name: /收藏/ }));
    const emptySavedDialog = screen.getByRole('dialog', {
      name: '我的收藏離線行程夾',
    });
    expect(within(emptySavedDialog).getByText('目前還沒有收藏任何行程')).toBeTruthy();
    fireEvent.click(
      within(emptySavedDialog).getByRole('button', { name: '關閉我的收藏選單' })
    );

    // 2. 移除雙入口卡片，改於最上方顯示俐落單行標題、聚焦式搜尋輸入框、試看範例捷徑與第 1 步表單
    expect(screen.getByRole('heading', { name: '下一站，去哪玩？' })).toBeTruthy();
    expect(screen.queryByText(/溫柔排進每日步調裡/)).toBeNull();
    expect(screen.queryByRole('button', { name: /一步步自訂條件/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /返回入口/ })).toBeNull();

    const ovalBar = screen.getByTestId('nl-oval-bar');
    expect(ovalBar.className).toContain('rounded-full');
    expect(ovalBar.className).toContain('flex');
    expect(ovalBar.className).toContain('items-center');
    const searchInput = screen.getByLabelText(/一句話讓主機幫我填/) as HTMLInputElement;
    expect(searchInput.placeholder).toBe('想去哪裡玩？輸入天數、地點...');
    expect(searchInput.className).toContain('text-base');
    expect(screen.getByText('試看範例')).toBeTruthy();
    expect(screen.getByRole('button', { name: /澎湖 3 天範本/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /台南 2 天範本/ })).toBeTruthy();
    expect(screen.getByText('或一步步自訂條件')).toBeTruthy();

    // 3. 下半部直接顯示第 1 層（出發與目的地），預設未選出發地、本地今天日期、1 天（- 按鈕停用）
    const originSelect = screen.getByLabelText('從哪裡出發') as HTMLSelectElement;
    expect(originSelect.value).toBe('');
    expect(
      (screen.getByLabelText('出發日期') as HTMLInputElement).value
    ).toBe(getLocalTodayDateString());
    expect(screen.getByText('1 天')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: '減少旅遊天數' }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    expect(screen.queryByRole('button', { name: /^上一步/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /開始排行程、算優惠/ })).toBeNull();

    const step1NextBtn = screen.getByRole('button', { name: /下一步/ }) as HTMLButtonElement;
    expect(step1NextBtn.disabled).toBe(true);
    expect(screen.getByText(/請先填寫或點選：出發地、旅遊目的地/)).toBeTruthy();

    // 目的地先顯示「台灣本島」與「離島跳島」兩張大分類卡
    expect(screen.getByRole('button', { name: /台灣本島/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /離島跳島/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '返回選擇本島或離島' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^金門/ })).toBeNull();

    // 點入「離島跳島」僅選中金門但未選出發地時，下一步仍停用並顯示「請先選擇出發地」
    fireEvent.click(screen.getByRole('button', { name: /離島跳島/ }));
    expect(screen.getByRole('button', { name: '返回選擇本島或離島' })).toBeTruthy();
    const kinmenBtn = screen.getByRole('button', { name: /^金門/ });
    fireEvent.click(kinmenBtn);
    expect(kinmenBtn.getAttribute('aria-pressed')).toBe('true');
    expect(step1NextBtn.disabled).toBe(true);
    expect(screen.getByText('請先選擇出發地')).toBeTruthy();

    // 補選出發地後，測試天數 +2 顯示回程日期摘要，再調回 1 天後進入第 2 步
    expect(screen.getByTestId('trip-date-range-summary').textContent).toContain(
      '當日來回'
    );
    fireEvent.click(screen.getByRole('button', { name: '增加旅遊天數' }));
    fireEvent.click(screen.getByRole('button', { name: '增加旅遊天數' }));
    expect(screen.getByTestId('trip-date-range-summary').textContent).toContain(
      '回程 · 3 天 2 夜'
    );
    fireEvent.click(screen.getByRole('button', { name: '減少旅遊天數' }));
    fireEvent.click(screen.getByRole('button', { name: '減少旅遊天數' }));
    expect(screen.getByTestId('trip-date-range-summary').textContent).toContain(
      '當日來回'
    );

    fireEvent.change(originSelect, { target: { value: 'taipei_keelung' } });
    expect(originSelect.value).toBe('taipei_keelung');
    expect(step1NextBtn.disabled).toBe(false);
    fireEvent.click(step1NextBtn);

    // 實際切換步驟後應自動平滑捲動至頁面最頂端（完整顯示上方按鈕與書籤列）
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });

    // 4. 進入第 2 步：自動收起上方大輸入框並保留「改用一句話快速填」切換鈕（可暫時展開再收合）
    expect(screen.queryByLabelText(/一句話讓主機幫我填/)).toBeNull();
    const toggleQuickBtn = screen.getByRole('button', { name: /改用一句話快速填/ });
    fireEvent.click(toggleQuickBtn);
    expect(screen.getByLabelText(/一句話讓主機幫我填/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /收起快速輸入/ }));
    expect(screen.queryByLabelText(/一句話讓主機幫我填/)).toBeNull();

    expect(screen.getByRole('button', { name: /上一步/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /開始排行程、算優惠/ })).toBeNull();
    expect(
      screen.getByRole('tab', { name: /2 人數/ }).getAttribute('aria-selected')
    ).toBe('true');
    expect(screen.getByText('第 2 步 · 同團身分、票卡')).toBeTruthy();
    // 預設所有身分皆為 0，禁止進入下一步；點選 1 位成人後測試 1 人獨旅計算
    expect(screen.getByLabelText('一般成人人數').textContent).toBe('0');
    expect(screen.getByText('尚未選擇人數')).toBeTruthy();
    expect(screen.getByText('請至少選擇 1 位同行人數')).toBeTruthy();
    const step2NextBtn = screen.getByRole('button', { name: /下一步/ }) as HTMLButtonElement;
    expect(step2NextBtn.disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: '增加一般成人人數' }));
    expect(screen.getByText(/目前共 1 人同行/)).toBeTruthy();
    expect(step2NextBtn.disabled).toBe(false);
    fireEvent.click(step2NextBtn);

    // 5. 第 3 步：預算與住宿（預設空白未選，「下一步」先為 disabled，並即時顯示 1 人獨旅總預算）
    expect(screen.getByRole('button', { name: /上一步/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /開始排行程、算優惠/ })).toBeNull();
    expect(
      screen.getByRole('tab', { name: /3 預算/ }).getAttribute('aria-selected')
    ).toBe('true');
    expect(screen.getByText('第 3 步 · 預算與住宿')).toBeTruthy();
    expect(screen.getByText(/填寫後將自動試算 1 人全團預算/)).toBeTruthy();

    const budgetInput = screen.getByLabelText('每人預算上限') as HTMLInputElement;
    expect(budgetInput.value).toBe('');
    const step3NextBtn = screen.getByRole('button', { name: /下一步/ }) as HTMLButtonElement;
    expect(step3NextBtn.disabled).toBe(true);
    expect(screen.getByText(/每人預算、住宿等級/)).toBeTruthy();

    fireEvent.change(budgetInput, { target: { value: '8500' } });
    expect(screen.getByText(/目前同行 1 人，全團合計約 NT\$ 8,500/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /舒適商旅・特色民宿/ }));
    // 選了一般住宿等級後，尚須選房間數
    expect(step3NextBtn.disabled).toBe(true);
    expect(screen.getByText(/請先填寫或點選：房間數/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '增加房間數' }));
    expect(step3NextBtn.disabled).toBe(false);
    fireEvent.click(step3NextBtn);

    // 6. 第 4 步：右下角出現「開始排行程、算優惠」，未選交通與節奏前先為 disabled
    const submitBtn = screen.getByRole('button', { name: /開始排行程、算優惠/ }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /國內線飛機/ }));
    fireEvent.click(screen.getByRole('button', { name: /剛剛好/ }));
    expect(submitBtn.disabled).toBe(false);

    fireEvent.click(submitBtn);
    expect(generateSpy).toHaveBeenCalledTimes(1);
    expect(generateSpy.mock.calls[0][0].group.adult).toBe(1);
    expect(generateSpy.mock.calls[0][0].destination).toBe('kinmen');
    // 送出行程後，底部導覽列呈現「規劃 / 行程 / 分帳 / 地圖」4 個不重複分頁
    await waitFor(() => {
      expect(screen.getByRole('navigation', { name: '行動版底部導覽列' })).toBeTruthy();
      expect(
        within(banner).getByRole('button', { name: '行程與分帳結果' })
      ).toBeTruthy();
      expect(
        within(banner).getByRole('button', { name: '路線地圖' })
      ).toBeTruthy();
    });

    const bottomNav = screen.getByRole('navigation', { name: '行動版底部導覽列' });
    expect(bottomNav.className).toContain('bg-white');
    expect(bottomNav.className).toContain('bottom-nav-enter');
    expect(within(bottomNav).getByRole('button', { name: '規劃' })).toBeTruthy();
    expect(within(bottomNav).getByRole('button', { name: '行程' })).toBeTruthy();
    expect(within(bottomNav).getByRole('button', { name: '分帳' })).toBeTruthy();
    expect(within(bottomNav).getByRole('button', { name: '地圖' })).toBeTruthy();
    expect(within(bottomNav).queryByRole('button', { name: '收藏' })).toBeNull();

    // 首次生成後，分帳／地圖顯示未讀綠點且浮出一次性提示氣泡
    expect(screen.getByTestId('unread-dot-budget')).toBeTruthy();
    expect(screen.getByTestId('unread-dot-map')).toBeTruthy();
    expect(screen.getByTestId('bottom-nav-guide-bubble')).toBeTruthy();
    expect(screen.getByText('點這裡切換分帳與地圖')).toBeTruthy();

    // 切換底部「分帳」與「地圖」分頁，未讀綠點依序消除且一次性氣泡永久收合
    fireEvent.click(within(bottomNav).getByRole('button', { name: '分帳' }));
    expect(
      within(bottomNav).getByRole('button', { name: '分帳' }).getAttribute('aria-pressed')
    ).toBe('true');
    const soloBudgetSection = screen.getByLabelText('預算總覽與分帳明細');
    expect(within(soloBudgetSection).getByText(/一般成人 × 1 人/)).toBeTruthy();
    expect(soloBudgetSection.textContent).not.toContain('NaN');
    expect(screen.queryByTestId('unread-dot-budget')).toBeNull();
    expect(screen.queryByTestId('bottom-nav-guide-bubble')).toBeNull();
    expect(
      localStorage.getItem('tw_trip_bottom_nav_hint_dismissed_v1')
    ).toBe('1');
    expect(screen.getByTestId('unread-dot-map')).toBeTruthy();

    const mapTabBtn = within(bottomNav).getByRole('button', { name: '地圖' });
    fireEvent.click(mapTabBtn);
    expect(mapTabBtn.getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByTestId('unread-dot-map')).toBeNull();

    const mapViewSection = screen.getByLabelText('互動路線地圖');
    expect(
      within(mapViewSection).getByRole('tablist', { name: '地圖分頁切換天數' })
    ).toBeTruthy();
    // 手機版常駐清單隱藏（hidden lg:flex），桌機版左側常駐可獨立捲動的 1/3 站點順序清單
    const desktopSidebar = within(mapViewSection).getByLabelText(
      '桌機版當日站點順序清單'
    );
    expect(desktopSidebar.className).toContain('hidden');
    expect(desktopSidebar.className).toContain('lg:flex');
    expect(within(desktopSidebar).getByText('第 1 天站點順序')).toBeTruthy();
    expect(
      within(mapViewSection).getByText('點選編號查看景點資訊')
    ).toBeTruthy();
    expect(
      within(mapViewSection).queryByRole('region', { name: '景點預覽卡片' })
    ).toBeNull();

    // 點選地圖編號 1：提示膠囊消失，手機底部浮出純白景點預覽卡片（含 lg:hidden 不重複於桌機），且同步高亮桌機左側清單
    const firstPinBtn = within(mapViewSection).getByRole('button', {
      name: /^地圖編號 1：/,
    });
    fireEvent.click(firstPinBtn);

    expect(
      within(mapViewSection).queryByText('點選編號查看景點資訊')
    ).toBeNull();
    const previewCard = within(mapViewSection).getByRole('region', {
      name: '景點預覽卡片',
    });
    expect(previewCard.className).toContain('lg:hidden');
    expect(
      within(previewCard).getByRole('button', { name: '查看完整行程' })
    ).toBeTruthy();
    const gmapsLink = within(previewCard).getByRole('link', {
      name: 'Google 路線',
    });
    expect(gmapsLink.getAttribute('href')).toContain(
      'https://www.google.com/maps/dir/'
    );

    const desktopListButtons = within(desktopSidebar).getAllByRole('button');
    const firstStopListBtn = desktopListButtons.find(
      (btn) => btn.id.startsWith('map-list-stop-')
    );
    expect(firstStopListBtn?.getAttribute('aria-pressed')).toBe('true');

    // 點擊卡片右上角關閉按鈕即可收起卡片並恢復提示膠囊
    fireEvent.click(
      within(previewCard).getByRole('button', { name: '關閉景點預覽卡片' })
    );
    expect(
      within(mapViewSection).queryByRole('region', { name: '景點預覽卡片' })
    ).toBeNull();
    expect(
      within(mapViewSection).getByText('點選編號查看景點資訊')
    ).toBeTruthy();

    // 桌機左側清單點選第 2 站（若有第 2 站），右側地圖同步更新 highlightedStopId
    const stopListBtns = within(desktopSidebar)
      .getAllByRole('button')
      .filter((btn) => btn.id.startsWith('map-list-stop-'));
    if (stopListBtns.length >= 2) {
      fireEvent.click(stopListBtns[1]);
      expect(stopListBtns[1].getAttribute('aria-pressed')).toBe('true');
      const expectedStopId = stopListBtns[1].id.replace('map-list-stop-', '');
      expect(
        within(mapViewSection)
          .getByTestId('mock-taiwan-map')
          .getAttribute('data-highlighted-stop-id')
      ).toBe(expectedStopId);
    }

    // 再次點選編號後，點地圖空白處同樣會關閉卡片
    fireEvent.click(firstPinBtn);
    expect(
      within(mapViewSection).getByRole('region', { name: '景點預覽卡片' })
    ).toBeTruthy();
    fireEvent.click(
      within(mapViewSection).getByRole('button', { name: '地圖空白處' })
    );
    expect(
      within(mapViewSection).queryByRole('region', { name: '景點預覽卡片' })
    ).toBeNull();

    // 點選編號後按下「查看完整行程」，可切回行程時間軸分頁
    fireEvent.click(firstPinBtn);
    const activeCard = within(mapViewSection).getByRole('region', {
      name: '景點預覽卡片',
    });
    fireEvent.click(
      within(activeCard).getByRole('button', { name: '查看完整行程' })
    );
    expect(
      within(bottomNav).getByRole('button', { name: '行程' }).getAttribute('aria-pressed')
    ).toBe('true');
    } finally {
      window.scrollTo = originalScrollTo;
    }
  });

  it('10. 彈窗開啟鎖定背景捲動並移入焦點、桌機版預設展開景點微調按鈕', () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(min-width: 1024px)',
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    try {
      render(<App initialPlan={mockPenghuTripPlan} initialView="dashboard" />);

      // 首次進入結果頁可點擊氣泡關閉鈕永久消除導覽提示
      expect(screen.getByTestId('bottom-nav-guide-bubble')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: '關閉導覽提示' }));
      expect(screen.queryByTestId('bottom-nav-guide-bubble')).toBeNull();
      expect(
        localStorage.getItem('tw_trip_bottom_nav_hint_dismissed_v1')
      ).toBe('1');

      // 桌機寬度（>= 1024px）預設直接展開站點微調按鈕，無須額外點「調整」
      expect(
        screen.getByRole('button', { name: '換順路點：奎壁山摩西分海' })
      ).toBeTruthy();

      // 開啟「我的收藏」彈窗：鎖定 body 捲動並將焦點移入彈窗內，關閉後還原
      const savedTrigger = within(screen.getByRole('banner')).getByRole(
        'button',
        { name: /收藏/ }
      );
      savedTrigger.focus();
      fireEvent.click(savedTrigger);

      const savedDialog = screen.getByRole('dialog', {
        name: '我的收藏離線行程夾',
      });
      expect(document.body.style.overflow).toBe('hidden');
      expect(savedDialog.contains(document.activeElement)).toBe(true);

      fireEvent.click(
        within(savedDialog).getByRole('button', { name: '關閉我的收藏選單' })
      );
      expect(document.body.style.overflow).toBe('');

      // 開啟「匯出與分享」彈窗：同樣鎖定背景捲動並將焦點移入彈窗內
      fireEvent.click(screen.getByRole('button', { name: '匯出與分享' }));
      const exportDialog = screen.getByRole('dialog', { name: '匯出與分享選單' });
      expect(document.body.style.overflow).toBe('hidden');
      expect(exportDialog.contains(document.activeElement)).toBe(true);

      fireEvent.click(
        within(exportDialog).getByRole('button', { name: '關閉匯出與分享選單' })
      );
      expect(document.body.style.overflow).toBe('');
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it('11. 極簡旅遊站點圓點連線與跳頁防呆：獨立圓角卡片、已完成線段轉深綠、缺漏時禁止往後跳並可自由往回切', () => {
    const originalScrollTo = window.scrollTo;
    const scrollToSpy = vi.fn();
    window.scrollTo = scrollToSpy;

    try {
      render(<App initialView="survey" />);

      const tablist = screen.getByRole('tablist', { name: '調查表步驟' });
      expect(tablist.querySelector('svg path[d*="M 0 46"]')).toBeNull();

      const mainCard = screen.getByTestId('survey-main-card');
      expect(mainCard.className).toContain('rounded-2xl');
      expect(mainCard.className).not.toContain('rounded-t-none');

      const tab1 = screen.getByRole('tab', { name: /1 地點/ });
      const tab2 = screen.getByRole('tab', { name: /2 人數/ });
      const tab3 = screen.getByRole('tab', { name: /3 預算/ });
      const tab4 = screen.getByRole('tab', { name: /4 交通/ });

      // 初始所有連線段皆為 pending（未完成）
      expect(
        tablist.querySelectorAll('[data-connector-state="completed"]').length
      ).toBe(0);
      expect(
        tablist.querySelectorAll('[data-connector-state="pending"]').length
      ).toBe(6);

      // 初始未填出發地與目的地時，後續圓點標記 aria-disabled="true"（仍可點擊顯示提示）
      expect(tab1.getAttribute('aria-selected')).toBe('true');
      expect(tab2.getAttribute('aria-disabled')).toBe('true');
      expect(tab3.getAttribute('aria-disabled')).toBe('true');
      expect(tab4.getAttribute('aria-disabled')).toBe('true');

      // 點擊「2 人數」被擋下並顯示缺漏 alert
      fireEvent.click(tab2);
      expect(tab1.getAttribute('aria-selected')).toBe('true');
      expect(tab2.getAttribute('aria-selected')).toBe('false');
      expect(screen.getByRole('alert').textContent).toBe(
        '請先填寫或點選：出發地、旅遊目的地'
      );
      expect(scrollToSpy).not.toHaveBeenCalled();

      // 直接點擊「3 預算」同樣被擋下且停留在第 1 步
      fireEvent.click(tab3);
      expect(tab1.getAttribute('aria-selected')).toBe('true');
      expect(screen.getByRole('alert').textContent).toBe(
        '請先填寫或點選：出發地、旅遊目的地'
      );

      // 僅選目的地未選出發地：點「2 人數」顯示「請先選擇出發地」
      fireEvent.click(screen.getByRole('button', { name: /離島跳島/ }));
      fireEvent.click(screen.getByRole('button', { name: /^金門/ }));
      expect(screen.queryByRole('alert')).toBeNull();
      fireEvent.click(tab2);
      expect(tab1.getAttribute('aria-selected')).toBe('true');
      expect(screen.getByRole('alert').textContent).toBe('請先選擇出發地');

      // 補齊出發地後，第 2 步解鎖且第 1→2 站點連線轉為 completed（深綠）
      fireEvent.change(screen.getByLabelText('從哪裡出發'), {
        target: { value: 'taipei_keelung' },
      });
      expect(tab2.getAttribute('aria-disabled')).toBeNull();
      expect(tab3.getAttribute('aria-disabled')).toBe('true');
      expect(screen.queryByRole('alert')).toBeNull();
      expect(
        tablist.querySelectorAll('[data-connector-state="completed"]').length
      ).toBe(2);

      // 點「2 人數」順利切至第 2 步、已完成節點顯示勾勾仍保留無障礙名稱 /1 地點/，並捲回最頂端
      fireEvent.click(tab2);
      expect(tab2.getAttribute('aria-selected')).toBe('true');
      expect(tab1.querySelector('svg')).toBeTruthy();
      expect(screen.getByRole('tab', { name: /1 地點/ })).toBe(tab1);
      expect(scrollToSpy).toHaveBeenLastCalledWith({
        top: 0,
        behavior: 'smooth',
      });

      // 第 2 步總人數為 0 時，點「3 預算」被擋下並顯示「請至少選擇 1 位同行人數」
      fireEvent.click(tab3);
      expect(tab2.getAttribute('aria-selected')).toBe('true');
      expect(screen.getByRole('alert').textContent).toBe(
        '請至少選擇 1 位同行人數'
      );

      // 增加 1 位成人後，第 3 步解鎖並可順利切換（第 2→3 站點連線轉為 completed）
      fireEvent.click(screen.getByRole('button', { name: '增加一般成人人數' }));
      expect(screen.queryByRole('alert')).toBeNull();
      expect(tab3.getAttribute('aria-disabled')).toBeNull();
      expect(
        tablist.querySelectorAll('[data-connector-state="completed"]').length
      ).toBe(4);
      fireEvent.click(tab3);
      expect(tab3.getAttribute('aria-selected')).toBe('true');

      // 隨時可往回切至「1 地點」修改，並再次切回「3 預算」
      fireEvent.click(tab1);
      expect(tab1.getAttribute('aria-selected')).toBe('true');
      fireEvent.click(tab3);
      expect(tab3.getAttribute('aria-selected')).toBe('true');
    } finally {
      window.scrollTo = originalScrollTo;
    }
  });

  it('12. 出發日期不可早於今天：日曆 min 鎖定、手動過去／清空防呆、範例與一句話快速規劃自動校正', async () => {
    const today = getLocalTodayDateString();
    const pastGateway: GatewayClient = {
      parseInput: vi.fn().mockResolvedValue({
        ok: true,
        parsed: {
          origin: 'taipei_keelung',
          destination: 'tainan',
          startDate: '2020-01-01',
          days: 2,
        },
        missingFields: ['budgetPerPersonTwd'],
      }),
    };

    render(<App gatewayClient={pastGateway} initialView="survey" />);

    const dateInput = screen.getByLabelText('出發日期') as HTMLInputElement;
    expect(dateInput.getAttribute('min')).toBe(today);
    expect(dateInput.getAttribute('max')).toBeNull();
    expect(dateInput.disabled).toBe(false);
    expect(dateInput.readOnly).toBe(false);
    expect(dateInput.value).toBe(today);

    // 先補齊出發地與目的地
    fireEvent.change(screen.getByLabelText('從哪裡出發'), {
      target: { value: 'taipei_keelung' },
    });
    fireEvent.click(screen.getByRole('button', { name: /離島跳島/ }));
    fireEvent.click(screen.getByRole('button', { name: /^金門/ }));

    const nextBtn = screen.getByRole('button', { name: /下一步/ }) as HTMLButtonElement;
    const tab1 = screen.getByRole('tab', { name: /1 地點/ });
    const tab2 = screen.getByRole('tab', { name: /2 人數/ });

    // 手動輸入過去日期：停用下一步、隱藏回程摘要、顯示行內警告，點圓點「2 人數」擋下並跳 alert
    fireEvent.change(dateInput, { target: { value: '2020-01-01' } });
    expect(nextBtn.disabled).toBe(true);
    expect(screen.queryByTestId('trip-date-range-summary')).toBeNull();
    expect(screen.getByTestId('start-date-past-warning').textContent).toBe(
      '出發日期不能早於今天'
    );
    expect(tab2.getAttribute('aria-disabled')).toBe('true');

    fireEvent.click(tab2);
    expect(tab1.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('alert').textContent).toBe('出發日期不能早於今天');

    // 清空日期：停用下一步、點圓點「2 人數」擋下並提示需填寫出發日期
    fireEvent.change(dateInput, { target: { value: '' } });
    expect(nextBtn.disabled).toBe(true);
    fireEvent.click(tab2);
    expect(tab1.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('alert').textContent).toContain('出發日期');

    // 改回今天：解除警告、重新啟用下一步與「2 人數」
    fireEvent.change(dateInput, { target: { value: today } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByTestId('start-date-past-warning')).toBeNull();
    expect(screen.getByTestId('trip-date-range-summary')).toBeTruthy();
    expect(nextBtn.disabled).toBe(false);
    expect(tab2.getAttribute('aria-disabled')).toBeNull();

    // 選擇明天與下個月日期皆可自由更新並同步更新回程摘要（無 max 上限）
    const [ty, tm, td] = today.split('-').map(Number);
    const tomorrow = getLocalTodayDateString(new Date(ty, tm - 1, td + 1));
    const nextMonthDate = getLocalTodayDateString(new Date(ty, tm - 1, td + 32));

    fireEvent.change(dateInput, { target: { value: tomorrow } });
    expect(dateInput.value).toBe(tomorrow);
    expect(nextBtn.disabled).toBe(false);
    expect(screen.getByTestId('trip-date-range-summary').textContent).toBe(
      formatTripDateRangeSummary(tomorrow, 1)
    );

    fireEvent.click(screen.getByRole('button', { name: '增加旅遊天數' }));
    fireEvent.click(screen.getByRole('button', { name: '增加旅遊天數' }));
    fireEvent.change(dateInput, { target: { value: nextMonthDate } });
    expect(dateInput.value).toBe(nextMonthDate);
    expect(nextBtn.disabled).toBe(false);
    expect(screen.getByTestId('trip-date-range-summary').textContent).toBe(
      formatTripDateRangeSummary(nextMonthDate, 3)
    );
    expect(screen.getByTestId('trip-date-range-summary').textContent).toContain(
      '回程 · 3 天 2 夜'
    );
    fireEvent.click(screen.getByRole('button', { name: '減少旅遊天數' }));
    fireEvent.click(screen.getByRole('button', { name: '減少旅遊天數' }));

    // 「一句話快速規劃」若主機回傳過去日期，應自動校正為今天
    fireEvent.change(screen.getByLabelText(/一句話讓主機幫我填/), {
      target: { value: '2020年去台南玩兩天' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^規劃/ }));

    await waitFor(() => {
      expect(screen.getByText(/還差「每人預算」/)).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('tab', { name: /1 地點/ }));
    const dateAfterNl = screen.getByLabelText('出發日期') as HTMLInputElement;
    expect(dateAfterNl.value >= today).toBe(true);
    expect(dateAfterNl.value).toBe(today);

    // 「試看範例」（澎湖 3 天範本原本寫死 2026-12-11 早於今天）：第 1 步上方已直接顯示範本列，載入後日期應自動平移至 >= 今天
    fireEvent.click(screen.getByRole('button', { name: /澎湖 3 天範本/ }));
    await waitFor(() => {
      expect(screen.getByRole('navigation', { name: '行動版底部導覽列' })).toBeTruthy();
    });
    fireEvent.click(
      within(screen.getByRole('navigation', { name: '行動版底部導覽列' })).getByRole(
        'button',
        { name: '規劃' }
      )
    );
    const dateAfterTemplate = screen.getByLabelText('出發日期') as HTMLInputElement;
    expect(dateAfterTemplate.value >= today).toBe(true);
  });

  it('13. 生成行程、載入範例與切換底部導覽分頁時自動捲回最頂端，首次載入不觸發', async () => {
    const originalScrollTo = window.scrollTo;
    const scrollToSpy = vi.fn();
    window.scrollTo = scrollToSpy;

    try {
      render(<App initialView="survey" />);

      // 首次載入不應觸發 scrollTo
      expect(scrollToSpy).not.toHaveBeenCalled();

      // 點擊「澎湖 3 天範本」跳轉至「行程」頁後應捲回 top: 0
      fireEvent.click(screen.getByRole('button', { name: /澎湖 3 天範本/ }));
      await waitFor(() => {
        expect(
          screen.getByRole('navigation', { name: '行動版底部導覽列' })
        ).toBeTruthy();
      });
      expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });

      const bottomNav = screen.getByRole('navigation', {
        name: '行動版底部導覽列',
      });

      // 依序切換底部導覽「分帳」、「地圖」、「規劃」、「行程」，每次皆捲回 top: 0
      for (const tabLabel of ['分帳', '地圖', '規劃', '行程'] as const) {
        scrollToSpy.mockClear();
        fireEvent.click(within(bottomNav).getByRole('button', { name: tabLabel }));
        expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
      }
    } finally {
      window.scrollTo = originalScrollTo;
    }
  });
});
