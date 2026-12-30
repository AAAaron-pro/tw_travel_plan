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
import { localFaresTwd } from '../../engine/planner';
import { calculateBudgetAndSplits } from '../../engine/pricing';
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

/** 點開句子裡的詞（已經開著就不動） */
const openWord = (name: string) => {
  const button = screen.getByRole('button', { name: new RegExp(`^${name}：`) });
  if (button.getAttribute('aria-expanded') !== 'true') fireEvent.click(button);
};
const press = (name: string | RegExp, times = 1) => {
  for (let i = 0; i < times; i++) fireEvent.click(screen.getByRole('button', { name }));
};
const fillTrip = (trip: {
  origin: string;
  destination: string;
  adults: number;
  budget: string;
  transport: RegExp;
}) => {
  openWord('出發地');
  press(new RegExp(`^${trip.origin}`));
  openWord('出發日期');
  fireEvent.change(screen.getByLabelText('出發日期'), { target: { value: getLocalTodayDateString() } });
  openWord('目的地');
  press(trip.destination);
  openWord('人數');
  press('增加一般成人人數', trip.adults);
  openWord('預算');
  fireEvent.change(screen.getByRole('spinbutton', { name: '每人預算上限' }), { target: { value: trip.budget } });
  openWord('住宿');
  press(/舒適商旅・特色民宿/);
  press('增加房間數');
  openWord('交通工具');
  press(trip.transport);
  openWord('重點');
  press(/^看風景/);
  openWord('步調');
  press(/^剛剛好/);
};

describe('台灣國內與離島旅遊規劃 UI 元件與互動測試', () => {
  it('1. 句子表單可修改出發地並加減同團混搭身分人數（含必要陪伴者 1 對 1 上限保護）', () => {
    const generateSpy = vi.fn(engineMutations.generatePlan);
    render(<App mutations={{ ...engineMutations, generatePlan: generateSpy }} initialView="survey" />);

    expect(getLocalTodayDateString(new Date(2026, 0, 5, 0, 15, 0))).toBe('2026-01-05');

    openWord('人數');
    expect(screen.getByLabelText('一般成人人數').textContent).toBe('0');
    press('增加一般成人人數', 3);
    press('減少一般成人人數');
    expect(screen.getByLabelText('一般成人人數').textContent).toBe('2');

    // 身心障礙旅客為 0 時，必要陪伴者不能加；最多 1 對 1
    const addCompanion = () =>
      screen.getByRole('button', { name: '增加必要陪伴者人數' }) as HTMLButtonElement;
    expect(addCompanion().disabled).toBe(true);
    press('增加身心障礙旅客人數');
    expect(addCompanion().disabled).toBe(false);
    fireEvent.click(addCompanion());
    expect(screen.getByLabelText('必要陪伴者人數').textContent).toBe('1');
    expect(addCompanion().disabled).toBe(true);

    fillTrip({
      origin: '高雄',
      destination: '澎湖',
      adults: 0,
      budget: '9500',
      transport: /國內線飛機/,
    });
    openWord('預算');
    expect(screen.getByText('4 人合計約 NT$ 38,000')).toBeTruthy();
    press('開始排行程、算優惠');

    expect(generateSpy).toHaveBeenCalledTimes(1);
    const submitted = generateSpy.mock.calls[0][0];
    expect(submitted.origin).toBe('kaohsiung');
    expect(submitted.destination).toBe('penghu');
    expect(submitted.group.adult).toBe(2);
    expect(submitted.group.disabled).toBe(1);
    expect(submitted.group.disabledCompanion).toBe(1);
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

    fillTrip({
      origin: '北北基',
      destination: '台南',
      adults: 1,
      budget: '8000',
      transport: /^高鐵/,
    });
    press('開始排行程、算優惠');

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
      expect(screen.getByRole('heading', { name: /澎湖\s*3 天行程/ })).toBeTruthy();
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

  it('2d. 從結果頁改條件時，句子帶入原本的內容，改一個詞不會自動送出', async () => {
    const generateSpy = vi.fn(engineMutations.generatePlan);
    render(<App mutations={{ ...engineMutations, generatePlan: generateSpy }} initialView="survey" />);
    press('澎湖 3 天');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /澎湖\s*3 天行程/ })).toBeTruthy();
    });

    press('改條件');
    expect(screen.getByRole('button', { name: '目的地：澎湖' })).toBeTruthy();
    expect(screen.queryByText(/項沒填/)).toBeNull();
    openWord('步調');
    press(/^慢活輕鬆/);
    expect(screen.getByRole('button', { name: '步調：慢活輕鬆' })).toBeTruthy();
    expect(generateSpy).toHaveBeenCalledTimes(1);
    press('開始排行程、算優惠');
    expect(generateSpy).toHaveBeenCalledTimes(2);
    expect(generateSpy.mock.calls[1][0].pace).toBe('relaxed');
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
    fireEvent.click(screen.getByRole('button', { name: /^第 2 天/ }));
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
    // 松山 TSA ↔ 澎湖單程全票 NT$ 2,260（來回 NT$ 4,520／人），2 大 2 小（兒童半價）機票合計 NT$ 13,560，另加當地車資
    expect(viaAdapter.budget.transportTwd).toBe(13560 + localFaresTwd(viaAdapter.days));
    expect(viaAdapter.budget.lodgingTwd).toBe(12800);
    expect(viaAdapter.budget.activityAndFoodTwd).toBe(10260);
    // 不含當地車資的每人應付
    const { perIdentitySplit } = calculateBudgetAndSplits(input, undefined, computeAdvanceDays(input.startDate));
    expect(perIdentitySplit.find((s) => s.identity === 'adult')?.totalPerPersonTwd).toBe(10285);
    expect(perIdentitySplit.find((s) => s.identity === 'child3To12')?.totalPerPersonTwd).toBe(8025);
  });

  it('9. 首頁直接是句子表單；排好後底部列可換天、看花費，點景點就地展開地圖', async () => {
    const generateSpy = vi.fn(engineMutations.generatePlan);
    render(<App mutations={{ ...engineMutations, generatePlan: generateSpy }} initialView="survey" />);

    const banner = screen.getByRole('banner');
    expect(screen.queryByRole('navigation', { name: '天數與花費' })).toBeNull();
    fireEvent.click(within(banner).getByRole('button', { name: /收藏/ }));
    const emptyDialog = screen.getByRole('dialog', { name: '我的收藏離線行程夾' });
    expect(within(emptyDialog).getByText('目前還沒有收藏任何行程')).toBeTruthy();
    fireEvent.click(within(emptyDialog).getByRole('button', { name: '關閉我的收藏選單' }));

    expect(screen.getByRole('heading', { name: '下一站，去哪玩？' })).toBeTruthy();
    expect(screen.getByText('試看範例')).toBeTruthy();

    // 單選題選完自動開下一個還沒填的詞
    expect(screen.getByRole('heading', { name: '從哪裡出發' })).toBeTruthy();
    press(/^北北基/);
    expect(screen.getByRole('heading', { name: '哪天出發、玩幾天' })).toBeTruthy();
    expect(document.activeElement?.textContent).toBe('哪天出發、玩幾天');
    fireEvent.change(screen.getByLabelText('出發日期'), { target: { value: getLocalTodayDateString() } });
    press('好了');
    press('金門');
    expect(screen.getByRole('heading', { name: '有誰一起去' })).toBeTruthy();

    openWord('天數');
    press('增加旅遊天數');
    fillTrip({
      origin: '北北基',
      destination: '金門',
      adults: 1,
      budget: '8500',
      transport: /國內線飛機/,
    });
    press('開始排行程、算優惠');
    expect(generateSpy.mock.calls[0][0].destination).toBe('kinmen');

    const rail = await screen.findByRole('navigation', { name: '天數與花費' });
    const day1 = within(rail).getByRole('button', { name: /^第 1 天/ });
    const day2 = within(rail).getByRole('button', { name: /^第 2 天/ });
    const budget = within(rail).getByRole('button', { name: /看花費/ });
    expect(day1.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(budget);
    expect(budget.getAttribute('aria-pressed')).toBe('true');
    expect(day1.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(day2);
    expect(day2.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('heading', { name: '第 2 天' })).toBeTruthy();
    fireEvent.click(day1);

    // 點景點名稱：下面展開地圖並標亮那一站，再點一次收起
    const timeline = screen.getByLabelText('每日時間軸與微調');
    const firstStop = within(timeline).getAllByRole('article')[0];
    const nameButton = within(within(firstStop).getByRole('heading', { level: 3 })).getByRole(
      'button'
    );
    expect(within(firstStop).queryByTestId('mock-taiwan-map')).toBeNull();
    fireEvent.click(nameButton);
    const inlineMap = await within(firstStop).findByTestId('mock-taiwan-map');
    expect(inlineMap.getAttribute('data-highlighted-stop-id')).toBe(
      firstStop.id.replace('stop-card-', '')
    );
    fireEvent.click(nameButton);
    expect(within(firstStop).queryByTestId('mock-taiwan-map')).toBeNull();

    // 整天地圖：點編號出現預覽卡，可回到日程
    fireEvent.click(within(timeline).getByRole('button', { name: '整天地圖' }));
    const mapView = screen.getByLabelText('互動路線地圖');
    fireEvent.click(await within(mapView).findByRole('button', { name: /^地圖編號 1：/ }));
    const card = within(mapView).getByRole('region', { name: '景點預覽卡片' });
    expect(card.className).toContain('lg:hidden');
    expect(
      within(card).getByRole('link', { name: 'Google 路線' }).getAttribute('href')
    ).toContain('https://www.google.com/maps/dir/');
    fireEvent.click(within(card).getByRole('button', { name: '關閉景點預覽卡片' }));
    expect(within(mapView).queryByRole('region', { name: '景點預覽卡片' })).toBeNull();
    fireEvent.click(within(mapView).getByRole('button', { name: /^地圖編號 1：/ }));
    fireEvent.click(within(mapView).getByRole('button', { name: '地圖空白處' }));
    expect(within(mapView).queryByRole('region', { name: '景點預覽卡片' })).toBeNull();
    fireEvent.click(within(mapView).getByRole('button', { name: /^地圖編號 1：/ }));
    fireEvent.click(within(mapView).getByRole('button', { name: '查看完整行程' }));
    expect(screen.getByLabelText('互動路線地圖欄').className).toContain('hidden');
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

  it('11. 條件沒填完按送出：說明缺什麼、打開那個詞並移入焦點，不會產生行程', () => {
    const generateSpy = vi.fn(engineMutations.generatePlan);
    render(<App mutations={{ ...engineMutations, generatePlan: generateSpy }} initialView="survey" />);
    const submit = () => press('開始排行程、算優惠');
    const expectBlocked = (message: string, title: string) => {
      submit();
      expect(screen.getByRole('alert').textContent).toBe(message);
      expect(screen.getByRole('heading', { name: title })).toBeTruthy();
    };

    expectBlocked('請先選擇出發地', '從哪裡出發');
    press(/^北北基/);
    expect(screen.queryByRole('alert')).toBeNull();
    openWord('步調');
    expectBlocked('請選擇出發日期', '哪天出發、玩幾天');
    fireEvent.change(screen.getByLabelText('出發日期'), { target: { value: getLocalTodayDateString() } });
    press('好了');
    expectBlocked('請選擇旅遊目的地', '想去哪裡玩');
    expect(document.activeElement?.textContent).toBe('想去哪裡玩');
    press('金門');
    expectBlocked('請至少選擇 1 位同行人數', '有誰一起去');
    // 只有孩童不能出發
    press('增加3–12 歲孩童人數');
    expectBlocked('至少要有 1 位成人、大專生、長輩或身障旅客同行', '有誰一起去');
    press('增加一般成人人數');
    expectBlocked('請填寫每人預算', '每人預算上限');
    fireEvent.change(screen.getByRole('spinbutton', { name: '每人預算上限' }), { target: { value: '8000' } });
    expectBlocked('請選這趟的重點', '這趟的重點');
    press(/^看風景/);
    expectBlocked('請選擇住宿等級', '住哪一種');
    press(/舒適商旅・特色民宿/);
    expectBlocked('請選擇房間數', '住哪一種');
    press('增加房間數');
    expectBlocked('請至少選 1 種交通工具', '想搭哪些交通工具');
    press(/國內線飛機/);
    expectBlocked('請選擇行程節奏', '步調要多快');
    expect(generateSpy).not.toHaveBeenCalled();
  });

  it('12. 出發日期不可早於今天且可自由選明天／下個月，並同步更新回程摘要', () => {
    const today = getLocalTodayDateString();
    render(<App initialView="survey" />);
    openWord('出發日期');

    const dateInput = screen.getByLabelText('出發日期') as HTMLInputElement;
    const calendarBtn = screen.getByRole('button', { name: '開啟出發日期月曆' });
    expect(dateInput.getAttribute('min')).toBe(today);
    expect(dateInput.getAttribute('max')).toBeNull();
    expect(dateInput.disabled).toBe(false);
    expect(dateInput.readOnly).toBe(false);
    // 還沒選就是空的，填條件時才會問到
    expect(dateInput.value).toBe('');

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

    // 過去日期與空白日期都擋下
    fireEvent.change(dateInput, { target: { value: '2020-01-01' } });
    expect(screen.queryByTestId('trip-date-range-summary')).toBeNull();
    expect(screen.getByTestId('start-date-past-warning').textContent).toBe('出發日期不能早於今天');
    openWord('出發地');
    press(/^北北基/);
    press('開始排行程、算優惠');
    expect(screen.getByRole('alert').textContent).toBe('出發日期不能早於今天');
    fireEvent.change(screen.getByLabelText('出發日期'), { target: { value: '' } });
    press('開始排行程、算優惠');
    expect(screen.getByRole('alert').textContent).toBe('請選擇出發日期');

    // 選擇明天與下個月日期皆可自由更新並同步更新回程摘要（無 max 上限）
    const [ty, tm, td] = today.split('-').map(Number);
    const tomorrow = getLocalTodayDateString(new Date(ty, tm - 1, td + 1));
    const nextMonthDate = getLocalTodayDateString(new Date(ty, tm - 1, td + 32));

    fireEvent.change((screen.getByLabelText('出發日期') as HTMLInputElement), { target: { value: tomorrow } });
    expect((screen.getByLabelText('出發日期') as HTMLInputElement).value).toBe(tomorrow);
    expect(screen.getByTestId('trip-date-range-summary').textContent).toBe(
      formatTripDateRangeSummary(tomorrow, 1)
    );

    fireEvent.click(screen.getByRole('button', { name: '增加旅遊天數' }));
    fireEvent.click(screen.getByRole('button', { name: '增加旅遊天數' }));
    fireEvent.change((screen.getByLabelText('出發日期') as HTMLInputElement), { target: { value: nextMonthDate } });
    expect((screen.getByLabelText('出發日期') as HTMLInputElement).value).toBe(nextMonthDate);
    expect(screen.getByTestId('trip-date-range-summary').textContent).toBe(
      formatTripDateRangeSummary(nextMonthDate, 3)
    );
    expect(screen.getByTestId('trip-date-range-summary').textContent).toContain(
      '回程 · 3 天 2 夜'
    );
  });

  it('13. 試看範例、看花費與改條件時一律捲回 top: 0', async () => {
    const originalScrollTo = window.scrollTo;
    const scrollToSpy = vi.fn();
    window.scrollTo = scrollToSpy;

    try {
      render(<App initialView="survey" />);
      expect(scrollToSpy).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: '澎湖 3 天' }));
      await waitFor(() => {
        expect(
          screen.getByRole('navigation', { name: '天數與花費' })
        ).toBeTruthy();
        expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
      });

      const bottomNav = screen.getByRole('navigation', {
        name: '天數與花費',
      });
      for (const open of [
        () => fireEvent.click(within(bottomNav).getByRole('button', { name: /看花費/ })),
        () => fireEvent.click(within(bottomNav).getByRole('button', { name: /^第 1 天/ })),
        () => press('改條件'),
      ]) {
        scrollToSpy.mockClear();
        open();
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
        activeDay={middleDay}
        group={mockPenghuTripPlan.input.group}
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
        activeDay={roundtripDay}
        group={mockPenghuTripPlan.input.group}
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
        activeDay={fallbackDay}
        group={mockPenghuTripPlan.input.group}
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
