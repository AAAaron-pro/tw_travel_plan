// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  configure,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { loadSpotsByRegion } from '../../data/curated';
import { generateCompleteTripPlan } from '../../engine';
import { mockPenghuTripPlan, mockTainanTripPlan } from '../../schema/mockTripData';
import type { DayPlan, TripInput, TripPlanResult } from '../../schema/trip';
import { App } from '../App';
import { DayTimeline } from '../components/DayTimeline';
import {
  computeAdvanceDays,
  engineMutations,
  ensureRegionSpots,
  formatTripDateRangeSummary,
  getDefaultFutureStartDate,
  getLocalTodayDateString,
} from '../lib/engineAdapter';
import { buildTripIcsContent } from '../lib/takeaway';
import type { ShareClient, TripMutationHandlers } from '../types/mutations';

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

// 產生行程要先載入分區景點，機器忙時會超過預設的 1 秒
configure({ asyncUtilTimeout: 4000 });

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
    const startDateInput = screen.getByLabelText('出發日期') as HTMLInputElement;
    expect(startDateInput.value).toBe(getLocalTodayDateString());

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

    // Step 2：所有身分預設為 0，總人數須 >= 1 才能進入下一步
    expect(screen.queryByRole('button', { name: /開始排行程、算優惠/ })).toBeNull();
    expect(
      screen.getByRole('tab', { name: /2 人數/ }).getAttribute('aria-selected')
    ).toBe('true');
    const adultCount = screen.getByLabelText('一般成人人數');
    expect(adultCount.textContent).toBe('0');
    expect(screen.getByText('尚未選擇人數')).toBeTruthy();
    expect(screen.getByText('請至少選擇 1 位同行人數')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: /下一步/ }) as HTMLButtonElement).disabled
    ).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: '增加一般成人人數' }));
    expect(adultCount.textContent).toBe('1');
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
  }, 15_000);

  it('2. 無主機輸入框與導讀字樣，離線環境表單仍可完整排程', async () => {
    const generateSpy = vi.fn(engineMutations.generatePlan);
    const mutations: TripMutationHandlers = {
      ...engineMutations,
      generatePlan: generateSpy,
    };

    render(<App mutations={mutations} initialView="survey" />);

    expect(screen.queryByLabelText(/一句話讓主機幫我填/)).toBeNull();
    expect(screen.queryByRole('button', { name: /改用一句話快速填/ })).toBeNull();
    expect(screen.queryByText(/主機導讀/)).toBeNull();
    expect(screen.queryByText(/主機白話導讀/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /台灣本島/ }));
    expect(screen.queryByRole('button', { name: /台灣本島其他縣市/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^台南府城・安平/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^台南府城・安平/ }));
    fireEvent.change(screen.getByLabelText('從哪裡出發'), {
      target: { value: 'taipei_keelung' },
    });
    fireEvent.click(screen.getByRole('button', { name: /下一步/ }));
    fireEvent.click(screen.getByRole('button', { name: '增加一般成人人數' }));
    fireEvent.click(screen.getByRole('button', { name: /下一步/ }));
    fireEvent.change(screen.getByLabelText('每人預算上限'), {
      target: { value: '8000' },
    });
    fireEvent.click(screen.getByRole('button', { name: /舒適商旅・特色民宿/ }));
    fireEvent.click(screen.getByRole('button', { name: '增加房間數' }));
    fireEvent.click(screen.getByRole('button', { name: /下一步/ }));
    fireEvent.click(screen.getByRole('button', { name: /高鐵/ }));
    fireEvent.click(screen.getByRole('button', { name: /剛剛好/ }));
    fireEvent.click(screen.getByRole('button', { name: /開始排行程、算優惠/ }));

    await waitFor(() => {
      expect(generateSpy).toHaveBeenCalledTimes(1);
      expect(generateSpy.mock.calls[0][1]?.modeUsed).toBe('rule_only');
      expect(screen.getByLabelText('預算總覽與分帳明細')).toBeTruthy();
      expect(screen.queryByText(/主機導讀/)).toBeNull();
      expect(screen.queryByText(/主機白話導讀/)).toBeNull();
    });
  });

  it('2b. 試看範例改為實際呼叫引擎產生行程，出發日從今天往後推 14 天', async () => {
    const generateSpy = vi.fn(engineMutations.generatePlan);
    const mutations: TripMutationHandlers = {
      ...engineMutations,
      generatePlan: generateSpy,
    };

    render(<App mutations={mutations} initialView="survey" />);
    fireEvent.click(screen.getByRole('button', { name: '澎湖 3 天' }));

    await waitFor(() => {
      expect(generateSpy).toHaveBeenCalledTimes(1);
      expect(generateSpy.mock.calls[0][0].destination).toBe('penghu');
      expect(generateSpy.mock.calls[0][0].startDate).toBe(
        getDefaultFutureStartDate(14)
      );
      expect(screen.getByText(/澎湖 3 天動線規劃/)).toBeTruthy();
    });
  });

  it('2c. 景點卡片最多顯示 3 個中文分類標籤', () => {
    const taggedPlan: TripPlanResult = structuredClone(mockPenghuTripPlan);
    taggedPlan.days[0].stops[0].spot.tags = [
      'ocean_view',
      'scenic',
      'relax',
      'nature_walk',
      'free_spot',
    ];

    render(<App initialPlan={taggedPlan} initialView="dashboard" />);
    const timeline = screen.getByLabelText('每日時間軸與微調');
    const firstCard = within(timeline).getAllByRole('article')[0];

    expect(within(firstCard).getByText('海景')).toBeTruthy();
    expect(within(firstCard).getByText('美景')).toBeTruthy();
    expect(within(firstCard).getByText('休憩')).toBeTruthy();
    expect(within(firstCard).queryByText('自然步道')).toBeNull();
    expect(within(firstCard).queryByText('免費')).toBeNull();
  });

  it('2d. 交通與節奏已預填時，從第 3 步按「下一步」應停留在第 4 步而非直接送出表單', async () => {
    const generateSpy = vi.fn(engineMutations.generatePlan);
    const mutations: TripMutationHandlers = {
      ...engineMutations,
      generatePlan: generateSpy,
    };

    render(<App mutations={mutations} initialView="survey" />);
    fireEvent.click(screen.getByRole('button', { name: '澎湖 3 天' }));

    await waitFor(() => {
      expect(generateSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/澎湖 3 天動線規劃/)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: '填寫旅遊條件' }));
    // Step 1 -> Step 2 -> Step 3 -> Step 4
    fireEvent.click(screen.getByRole('button', { name: /下一步/ }));
    fireEvent.click(screen.getByRole('button', { name: /下一步/ }));

    expect(
      screen.getByRole('tab', { name: /3 預算/ }).getAttribute('aria-current')
    ).toBe('step');

    fireEvent.click(screen.getByRole('button', { name: /下一步/ }));

    expect(
      screen.getByRole('tab', { name: /4 交通/ }).getAttribute('aria-current')
    ).toBe('step');
    expect(
      screen.getByRole('button', { name: /開始排行程、算優惠/ })
    ).toBeTruthy();
    expect(generateSpy).toHaveBeenCalledTimes(1);
  });

  it('3. 結果頁單點替換（換順路點）、單點切雨備與海象黃燈一鍵切雨備皆透過引擎正確更新', async () => {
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

    // 第 1 天：點擊「換順路點：奎壁山摩西分海」，應換成澎湖景點庫的其他景點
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
    const validPenghuReplacementNames = (await loadSpotsByRegion('penghu'))
      .filter((s) => s.id !== 'ph-kuibishan')
      .map((s) => s.name);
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

  it('8. 架構師對帳回歸測試：2 大 2 小台北去澎湖 3 天之所有票價、住宿、活動與 AA 分帳與 engine/ 完全一致', async () => {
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

    const viaAdapter = await engineMutations.generatePlan(input);
    const viaEngineDirect = generateCompleteTripPlan(
      input,
      await ensureRegionSpots(input.destination),
      undefined,
      undefined,
      computeAdvanceDays(input.startDate)
    );

    expect(viaAdapter.budget).toEqual(viaEngineDirect.budget);
    // 松山 TSA ↔ 澎湖單程全票 NT$ 2,260（來回 NT$ 4,520／人），2 大 2 小（兒童半價）交通費合計 NT$ 13,560
    expect(viaAdapter.budget.transportTwd).toBe(13560);
    expect(viaAdapter.budget.lodgingTwd).toBe(12800);
    expect(viaAdapter.budget.activityAndFoodTwd).toBe(10260);
    expect(
      viaAdapter.budget.perIdentitySplit.find((s) => s.identity === 'adult')
        ?.totalPerPersonTwd
    ).toBe(10285);
    expect(
      viaAdapter.budget.perIdentitySplit.find((s) => s.identity === 'child3To12')
        ?.totalPerPersonTwd
    ).toBe(8025);
  });

  it('9. Uber 風格直覺首頁：聚焦輸入框、範例快捷入口、直接展開第 1 層與第 2–4 層收合搜尋框', async () => {
    const generateSpy = vi.fn(engineMutations.generatePlan);
    const mutations: TripMutationHandlers = {
      ...engineMutations,
      generatePlan: generateSpy,
    };

    render(<App mutations={mutations} initialView="survey" />);

    // 1. 頂部導覽列不擠放範本按鈕、初始沒有預設行程所以隱藏行動版底部導覽列，並提供頂部右上角「收藏」按鈕
    const banner = screen.getByRole('banner');
    expect(within(banner).queryByRole('button', { name: /澎湖 3 天/ })).toBeNull();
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

    // 2. 移除雙入口卡片與主機輸入框，顯示簡短單行標題「下一站，去哪玩？」、試看範例捷徑與第 1 步表單
    expect(screen.getByRole('heading', { name: '下一站，去哪玩？' })).toBeTruthy();
    expect(screen.queryByText(/溫柔排進每日步調裡/)).toBeNull();
    expect(screen.queryByRole('button', { name: /一步步自訂條件/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /返回入口/ })).toBeNull();
    expect(screen.queryByLabelText(/一句話讓主機幫我填/)).toBeNull();
    expect(screen.getByText('試看範例')).toBeTruthy();
    const penghuSampleBtn = screen.getByRole('button', { name: '澎湖 3 天' });
    const tainanSampleBtn = screen.getByRole('button', { name: '台南 2 天' });
    expect(penghuSampleBtn.className).toContain('tabular-nums');
    expect(tainanSampleBtn.className).toContain('tabular-nums');
    expect(screen.queryByRole('button', { name: /澎湖 3 天範本/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /台南 2 天範本/ })).toBeNull();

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

    // 補選出發地後，右下角「下一步」才啟用
    fireEvent.change(originSelect, { target: { value: 'taipei_keelung' } });
    expect(originSelect.value).toBe('taipei_keelung');
    expect(step1NextBtn.disabled).toBe(false);
    fireEvent.click(step1NextBtn);

    // 4. 進入第 2 步：確認只有第 2 步圓點高亮，且預設人數為 0（加 1 位成人後才解鎖）
    expect(screen.getByRole('button', { name: /上一步/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /開始排行程、算優惠/ })).toBeNull();
    expect(
      screen.getByRole('tab', { name: /1 地點/ }).getAttribute('aria-selected')
    ).toBe('false');
    expect(
      screen.getByRole('tab', { name: /2 人數/ }).getAttribute('aria-selected')
    ).toBe('true');
    expect(
      screen.getByRole('tab', { name: /2 人數/ }).getAttribute('aria-current')
    ).toBe('step');
    expect(screen.getByText('尚未選擇人數')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '增加一般成人人數' }));
    expect(screen.getByText(/目前共 1 人同行/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /下一步/ }));

    // 5. 第 3 步：確認第 2 步已取消選取，第 3 步圓點正確高亮
    expect(screen.getByRole('button', { name: /上一步/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /開始排行程、算優惠/ })).toBeNull();
    expect(
      screen.getByRole('tab', { name: /2 人數/ }).getAttribute('aria-selected')
    ).toBe('false');
    expect(
      screen.getByRole('tab', { name: /2 人數/ }).getAttribute('aria-current')
    ).toBeNull();
    expect(
      screen.getByRole('tab', { name: /3 預算/ }).getAttribute('aria-selected')
    ).toBe('true');
    expect(
      screen.getByRole('tab', { name: /3 預算/ }).getAttribute('aria-current')
    ).toBe('step');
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
  }, 15_000);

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

  it('11. 極簡旅遊站點圓點連線與跳頁防呆：獨立圓角卡片、已完成線段轉深綠、缺漏時禁止往後跳並捲回最頂端', () => {
    const originalScrollTo = window.scrollTo;
    const scrollToSpy = vi.fn();
    window.scrollTo = scrollToSpy;

    try {
      render(<App initialView="survey" />);

      // 首次載入不自動捲動
      expect(scrollToSpy).not.toHaveBeenCalled();

      const tablist = screen.getByRole('tablist', { name: '調查表步驟' });
      const mainCard = screen.getByTestId('survey-main-card');
      expect(mainCard.className).toContain('rounded-2xl');
      expect(mainCard.className).not.toContain('rounded-t-none');

      const tab1 = screen.getByRole('tab', { name: /1 地點/ });
      const tab2 = screen.getByRole('tab', { name: /2 人數/ });
      const tab3 = screen.getByRole('tab', { name: /3 預算/ });
      const tab4 = screen.getByRole('tab', { name: /4 交通/ });

      expect(
        tablist.querySelectorAll('[data-connector-state="completed"]').length
      ).toBe(0);
      expect(tab1.getAttribute('aria-selected')).toBe('true');
      expect(tab2.getAttribute('aria-disabled')).toBe('true');
      expect(tab3.getAttribute('aria-disabled')).toBe('true');
      expect(tab4.getAttribute('aria-disabled')).toBe('true');

      // 空白點「2 人數」擋下並跳提示
      fireEvent.click(tab2);
      expect(tab1.getAttribute('aria-selected')).toBe('true');
      expect(screen.getByRole('alert').textContent).toBe(
        '請先填寫或點選：出發地、旅遊目的地'
      );
      expect(scrollToSpy).not.toHaveBeenCalled();

      // 僅選目的地未選出發地：點「2 人數」提示「請先選擇出發地」
      fireEvent.click(screen.getByRole('button', { name: /離島跳島/ }));
      fireEvent.click(screen.getByRole('button', { name: /^金門/ }));
      expect(screen.queryByRole('alert')).toBeNull();
      fireEvent.click(tab2);
      expect(tab1.getAttribute('aria-selected')).toBe('true');
      expect(screen.getByRole('alert').textContent).toBe('請先選擇出發地');

      // 補齊出發地後，第 2 步解鎖且 1→2 連線轉深綠
      fireEvent.change(screen.getByLabelText('從哪裡出發'), {
        target: { value: 'taipei_keelung' },
      });
      expect(tab2.getAttribute('aria-disabled')).toBeNull();
      expect(
        tablist.querySelectorAll('[data-connector-state="completed"]').length
      ).toBe(2);

      // 切到第 2 步後自動捲回 top: 0
      fireEvent.click(tab2);
      expect(tab2.getAttribute('aria-selected')).toBe('true');
      expect(tab1.querySelector('svg')).toBeTruthy();
      expect(scrollToSpy).toHaveBeenLastCalledWith({
        top: 0,
        behavior: 'auto',
      });

      // 第 2 步人數為 0 時點「3 預算」被擋下
      fireEvent.click(tab3);
      expect(tab2.getAttribute('aria-selected')).toBe('true');
      expect(screen.getByRole('alert').textContent).toBe(
        '請至少選擇 1 位同行人數'
      );

      // 加 1 位成人後解鎖第 3 步並可自由往回切至第 1 步
      fireEvent.click(screen.getByRole('button', { name: '增加一般成人人數' }));
      expect(tab3.getAttribute('aria-disabled')).toBeNull();
      fireEvent.click(tab3);
      expect(tab3.getAttribute('aria-selected')).toBe('true');
      fireEvent.click(tab1);
      expect(tab1.getAttribute('aria-selected')).toBe('true');
    } finally {
      window.scrollTo = originalScrollTo;
    }
  });

  it('12. 出發日期不可早於今天且可自由選明天／下個月，並同步更新回程摘要', () => {
    const today = getLocalTodayDateString();
    render(<App initialView="survey" />);

    const dateInput = screen.getByLabelText('出發日期') as HTMLInputElement;
    const calendarBtn = screen.getByRole('button', { name: '開啟出發日期月曆' });
    expect(dateInput.getAttribute('min')).toBe(today);
    expect(dateInput.getAttribute('max')).toBeNull();
    expect(dateInput.disabled).toBe(false);
    expect(dateInput.readOnly).toBe(false);
    expect(dateInput.value).toBe(today);

    // 點擊月曆按鈕或日期輸入框皆會呼叫 showPicker；若瀏覽器不支援則退回 focus()
    const originalShowPickerDescriptor = Object.getOwnPropertyDescriptor(
      dateInput,
      'showPicker'
    );
    const showPickerSpy = vi.fn();
    Object.defineProperty(dateInput, 'showPicker', {
      configurable: true,
      writable: true,
      value: showPickerSpy,
    });
    try {
      fireEvent.click(calendarBtn);
      expect(showPickerSpy).toHaveBeenCalledTimes(1);
      fireEvent.click(dateInput);
      expect(showPickerSpy).toHaveBeenCalledTimes(2);

      Object.defineProperty(dateInput, 'showPicker', {
        configurable: true,
        writable: true,
        value: undefined,
      });
      (document.activeElement as HTMLElement | null)?.blur?.();
      fireEvent.click(calendarBtn);
      expect(document.activeElement).toBe(dateInput);
    } finally {
      if (originalShowPickerDescriptor) {
        Object.defineProperty(dateInput, 'showPicker', originalShowPickerDescriptor);
      } else {
        delete (dateInput as { showPicker?: () => void }).showPicker;
      }
    }

    fireEvent.change(screen.getByLabelText('從哪裡出發'), {
      target: { value: 'taipei_keelung' },
    });
    fireEvent.click(screen.getByRole('button', { name: /離島跳島/ }));
    fireEvent.click(screen.getByRole('button', { name: /^金門/ }));

    const nextBtn = screen.getByRole('button', { name: /下一步/ }) as HTMLButtonElement;
    const tab2 = screen.getByRole('tab', { name: /2 人數/ });

    // 手動輸入過去日期：擋下並提示
    fireEvent.change(dateInput, { target: { value: '2020-01-01' } });
    expect(nextBtn.disabled).toBe(true);
    expect(screen.queryByTestId('trip-date-range-summary')).toBeNull();
    expect(screen.getByTestId('start-date-past-warning').textContent).toBe(
      '出發日期不能早於今天'
    );
    fireEvent.click(tab2);
    expect(screen.getByRole('alert').textContent).toBe('出發日期不能早於今天');

    // 清空日期：擋下並提示出發日期
    fireEvent.change(dateInput, { target: { value: '' } });
    expect(nextBtn.disabled).toBe(true);
    fireEvent.click(tab2);
    expect(screen.getByRole('alert').textContent).toContain('出發日期');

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
  });

  it('13. 試看範例與切換底部導覽分頁（規劃／行程／分帳／地圖）時一律捲回 top: 0', async () => {
    const originalScrollTo = window.scrollTo;
    const scrollToSpy = vi.fn();
    window.scrollTo = scrollToSpy;

    try {
      render(<App initialView="survey" />);
      expect(scrollToSpy).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: '澎湖 3 天' }));
      await waitFor(() => {
        expect(
          screen.getByRole('navigation', { name: '行動版底部導覽列' })
        ).toBeTruthy();
        expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
      });

      const bottomNav = screen.getByRole('navigation', {
        name: '行動版底部導覽列',
      });
      for (const tabLabel of ['分帳', '地圖', '規劃', '行程'] as const) {
        scrollToSpy.mockClear();
        fireEvent.click(within(bottomNav).getByRole('button', { name: tabLabel }));
        expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
      }
    } finally {
      window.scrollTo = originalScrollTo;
    }
  });

  it('14. 每日時間軸依真實動線交錯排列交通與景點（含去回程、夜航與微調順序後重排）', async () => {
    const makeStop = (
      id: string,
      name: string,
      startTime: string,
      endTime: string
    ) => ({
      stopId: id,
      spot: {
        id: `spot-${id}`,
        region: 'tainan' as const,
        name,
        category: 'sightseeing' as const,
        lat: 22.99,
        lng: 120.2,
        stayMinutes: 90,
        closedDays: [],
        isIndoor: true,
        wheelchairAndStrollerFriendly: true,
        estimatedCostTwd: 0,
        source: 'curated' as const,
      },
      startTime,
      endTime,
      googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=22.99,120.2',
    });

    const getTimelineDomLabels = (container: HTMLElement) =>
      Array.from(container.querySelectorAll('[data-timeline-kind]')).map((el) => {
        const kind = el.getAttribute('data-timeline-kind');
        if (kind === 'stop') {
          return `stop:${el.querySelector('h3')?.textContent ?? ''}`;
        }
        const routeSpan = Array.from(el.querySelectorAll('span')).find((sp) =>
          sp.textContent?.includes(' → ')
        );
        return `leg:${routeSpan?.textContent?.trim() ?? ''}`;
      });

    const noop = vi.fn();

    // (a) 中間天（無去回程）：景點 1 → 交通 1 → 景點 2 → 交通 2 → 景點 3
    const middleDay: DayPlan = {
      dayIndex: 2,
      date: '2026-12-22',
      weekday: 2,
      isHolidayOrWeekend: false,
      stops: [
        makeStop('s1', '景點一', '09:00', '10:30'),
        makeStop('s2', '景點二', '11:00', '12:30'),
        makeStop('s3', '景點三', '13:00', '14:30'),
      ],
      legs: [
        {
          mode: 'rental_car',
          from: '景點一',
          to: '景點二',
          departureTime: '10:30',
          arrivalTime: '10:50',
          estimatedMinutes: 20,
          source: 'distance_estimate',
          groupTotalFareTwd: 0,
          discountNotes: [],
        },
        {
          mode: 'rental_car',
          from: '景點二',
          to: '景點三',
          departureTime: '12:30',
          arrivalTime: '12:50',
          estimatedMinutes: 20,
          source: 'distance_estimate',
          groupTotalFareTwd: 0,
          discountNotes: [],
        },
      ],
      googleMapsRouteUrl: 'https://www.google.com/maps/dir/?api=1&origin=22.99,120.2&destination=22.99,120.2',
    };

    const { container: midContainer, unmount: unmountMid } = render(
      <DayTimeline
        days={[middleDay]}
        activeDay={middleDay}
        onSelectDay={noop}
        onReplaceStop={noop}
        onMoveStop={noop}
        onRemoveStop={noop}
        onToggleStopRainBackup={noop}
        onToggleDayRainBackup={noop}
      />
    );
    expect(getTimelineDomLabels(midContainer)).toEqual([
      'stop:景點一',
      'leg:景點一 → 景點二',
      'stop:景點二',
      'leg:景點二 → 景點三',
      'stop:景點三',
    ]);
    unmountMid();

    // (b) 單日含去程與回程：去程交通 → 景點 1 → 交通 1 → 景點 2 → 交通 2 → 景點 3 → 回程交通
    const roundtripDay: DayPlan = {
      ...middleDay,
      dayIndex: 1,
      date: '2026-12-21',
      weekday: 1,
      legs: [
        {
          mode: 'hsr',
          from: '台北車站',
          to: '景點一',
          departureTime: '07:00',
          arrivalTime: '08:40',
          estimatedMinutes: 100,
          source: 'distance_estimate',
          groupTotalFareTwd: 1500,
          discountNotes: ['去回程（時間為估計）'],
        },
        ...middleDay.legs,
        {
          mode: 'hsr',
          from: '景點三',
          to: '台北車站',
          departureTime: '15:00',
          arrivalTime: '16:40',
          estimatedMinutes: 100,
          source: 'distance_estimate',
          groupTotalFareTwd: 1500,
          discountNotes: ['去回程（時間為估計）'],
        },
      ],
    };

    const { container: rtContainer, unmount: unmountRt } = render(
      <DayTimeline
        days={[roundtripDay]}
        activeDay={roundtripDay}
        onSelectDay={noop}
        onReplaceStop={noop}
        onMoveStop={noop}
        onRemoveStop={noop}
        onToggleStopRainBackup={noop}
        onToggleDayRainBackup={noop}
      />
    );
    expect(getTimelineDomLabels(rtContainer)).toEqual([
      'leg:台北車站 → 景點一',
      'stop:景點一',
      'leg:景點一 → 景點二',
      'stop:景點二',
      'leg:景點二 → 景點三',
      'stop:景點三',
      'leg:景點三 → 台北車站',
    ]);
    unmountRt();

    // (c) 無站名對應時改依時刻排序，且前一晚出發的夜航船排在第 1 站前面
    const fallbackDay: DayPlan = {
      dayIndex: 1,
      date: '2026-12-21',
      weekday: 1,
      isHolidayOrWeekend: false,
      stops: [
        makeStop('f1', '早站', '09:00', '10:30'),
        makeStop('f2', '午站', '13:00', '14:30'),
      ],
      legs: [
        {
          mode: 'scooter',
          from: '港區轉乘點',
          to: '市區路段',
          departureTime: '11:30',
          arrivalTime: '12:00',
          estimatedMinutes: 30,
          source: 'distance_estimate',
          groupTotalFareTwd: 0,
          discountNotes: [],
        },
        {
          mode: 'ferry',
          from: '布袋港',
          to: '馬公港',
          departureTime: '22:00',
          arrivalTime: '06:00',
          estimatedMinutes: 480,
          source: 'ferry_fallback',
          groupTotalFareTwd: 2000,
          discountNotes: ['前一晚出發的夜航船'],
        },
      ],
      googleMapsRouteUrl: 'https://www.google.com/maps/dir/?api=1&origin=22.99,120.2&destination=22.99,120.2',
    };

    const { container: fbContainer, unmount: unmountFb } = render(
      <DayTimeline
        days={[fallbackDay]}
        activeDay={fallbackDay}
        onSelectDay={noop}
        onReplaceStop={noop}
        onMoveStop={noop}
        onRemoveStop={noop}
        onToggleStopRainBackup={noop}
        onToggleDayRainBackup={noop}
      />
    );
    expect(
      Array.from(fbContainer.querySelectorAll('[data-timeline-kind]')).map((el) =>
        el.getAttribute('data-timeline-kind')
      )
    ).toEqual(['leg', 'stop', 'leg', 'stop']);
    unmountFb();

    // (d) 整合測試：載入「澎湖 3 天」後，第 1 天去程在最前且中間交通交錯於相鄰景點之間，下移調整後仍保持正確交錯
    render(<App initialView="survey" />);
    fireEvent.click(screen.getByRole('button', { name: '澎湖 3 天' }));
    await waitFor(() => {
      expect(screen.getByRole('region', { name: '每日時間軸與微調' })).toBeTruthy();
    });

    const timelineSection = screen.getByRole('region', {
      name: '每日時間軸與微調',
    });
    const getKinds = () =>
      Array.from(timelineSection.querySelectorAll('[data-timeline-kind]')).map(
        (el) => el.getAttribute('data-timeline-kind')
      );

    const initialKinds = getKinds();
    expect(initialKinds[0]).toBe('leg');
    expect(initialKinds[1]).toBe('stop');
    // 確認後續景點與交通交替出現，沒有全部交通堆在景點前方
    for (let i = 1; i < initialKinds.length; i++) {
      expect(initialKinds[i]).not.toBe(initialKinds[i - 1]);
    }

    const firstStopName =
      timelineSection.querySelector('[data-timeline-kind="stop"] h3')?.textContent ?? '';
    fireEvent.click(
      within(timelineSection).getByRole('button', { name: `調整：${firstStopName}` })
    );
    fireEvent.click(
      within(timelineSection).getByRole('button', { name: `下移：${firstStopName}` })
    );

    await waitFor(() => {
      const updatedFirstName =
        timelineSection.querySelector('[data-timeline-kind="stop"] h3')?.textContent ?? '';
      expect(updatedFirstName).not.toBe(firstStopName);
    });
    const afterReorderKinds = getKinds();
    expect(afterReorderKinds[0]).toBe('leg');
    expect(afterReorderKinds[1]).toBe('stop');
    for (let i = 1; i < afterReorderKinds.length; i++) {
      expect(afterReorderKinds[i]).not.toBe(afterReorderKinds[i - 1]);
    }
  });
});
