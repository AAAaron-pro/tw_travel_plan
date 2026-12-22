import { describe, it, expect } from 'vitest';
import { parseClosedDays, isFreeTicket } from './parse-open-time';

describe('parseClosedDays', () => {
  // 背景列舉的每個例子各一個測試
  it('週二至週日 09:00-17:00，週一休館 → 週一公休 [1]', () => {
    const result = parseClosedDays('週二至週日 09:00-17:00，週一休館');
    expect(result.closedDays).toEqual([1]);
    expect(result.confident).toBe(true);
  });

  it('09:00~17:00（週一公休，遇國定假日順延） → 週一公休 [1]', () => {
    const result = parseClosedDays('09:00~17:00（週一公休，遇國定假日順延）');
    expect(result.closedDays).toEqual([1]);
    expect(result.confident).toBe(true);
  });

  it('全年無休 → [] confident true', () => {
    const result = parseClosedDays('全年無休');
    expect(result.closedDays).toEqual([]);
    expect(result.confident).toBe(true);
  });

  it('全天開放 → [] confident true', () => {
    const result = parseClosedDays('全天開放');
    expect(result.closedDays).toEqual([]);
    expect(result.confident).toBe(true);
  });

  it('24小時開放 → [] confident true', () => {
    const result = parseClosedDays('24小時開放');
    expect(result.closedDays).toEqual([]);
    expect(result.confident).toBe(true);
  });

  it('每月最後一個週一休館 → [] confident false（非每週固定）', () => {
    const result = parseClosedDays('每月最後一個週一休館');
    expect(result.closedDays).toEqual([]);
    expect(result.confident).toBe(false);
  });

  it('除夕休館 → [] confident false（非每週固定）', () => {
    const result = parseClosedDays('除夕休館');
    expect(result.closedDays).toEqual([]);
    expect(result.confident).toBe(false);
  });

  it('星期三、星期四休息 → [3,4]', () => {
    const result = parseClosedDays('星期三、星期四休息');
    expect(result.closedDays).toEqual([3, 4]);
    expect(result.confident).toBe(true);
  });

  it('週三～週一 10:00-18:00（等於週二休） → [2]', () => {
    const result = parseClosedDays('週三～週一 10:00-18:00');
    expect(result.closedDays).toEqual([2]);
    expect(result.confident).toBe(true);
  });

  it('空字串 → [] confident false', () => {
    const result = parseClosedDays('');
    expect(result.closedDays).toEqual([]);
    expect(result.confident).toBe(false);
  });

  it('null → [] confident false', () => {
    const result = parseClosedDays(null);
    expect(result.closedDays).toEqual([]);
    expect(result.confident).toBe(false);
  });

  it('undefined → [] confident false', () => {
    const result = parseClosedDays(undefined);
    expect(result.closedDays).toEqual([]);
    expect(result.confident).toBe(false);
  });

  // 多天公休
  it('週一、週二休館 → [1,2]', () => {
    const result = parseClosedDays('週一、週二休館');
    expect(result.closedDays).toEqual([1, 2]);
    expect(result.confident).toBe(true);
  });

  it('星期一、星期三、星期五公休 → [1,3,5]', () => {
    const result = parseClosedDays('星期一、星期三、星期五公休');
    expect(result.closedDays).toEqual([1, 3, 5]);
    expect(result.confident).toBe(true);
  });

  // 跨週區間
  it('週六至週三 → 開放週六日一二三，公休 [4,5]', () => {
    const result = parseClosedDays('週六至週三 09:00-17:00');
    expect(result.closedDays).toEqual([4, 5]);
    expect(result.confident).toBe(true);
  });

  it('週五到週二 → 開放週五六日一二，公休 [3,4]', () => {
    const result = parseClosedDays('週五到週二 10:00-18:00');
    expect(result.closedDays).toEqual([3, 4]);
    expect(result.confident).toBe(true);
  });

  // 多個開放區間聯集
  it('週一至週五 09:00-17:00、週六日 09:00-18:00 → 全天開放 []', () => {
    const result = parseClosedDays('週一至週五 09:00-17:00、週六日 09:00-18:00');
    expect(result.closedDays).toEqual([]);
    expect(result.confident).toBe(true);
  });

  it('週一至週三、週五至週日 → 只缺週四 [4]', () => {
    const result = parseClosedDays('週一至週三 09:00-17:00、週五至週日 09:00-17:00');
    expect(result.closedDays).toEqual([4]);
    expect(result.confident).toBe(true);
  });

  // 「周」「禮拜」「天」寫法
  it('周一至周五 → 公休 [0,6]', () => {
    const result = parseClosedDays('周一至周五 09:00-17:00');
    expect(result.closedDays).toEqual([0, 6]);
    expect(result.confident).toBe(true);
  });

  it('禮拜一公休 → [1]', () => {
    const result = parseClosedDays('禮拜一公休');
    expect(result.closedDays).toEqual([1]);
    expect(result.confident).toBe(true);
  });

  it('星期天休館 → [0]', () => {
    const result = parseClosedDays('星期天休館');
    expect(result.closedDays).toEqual([0]);
    expect(result.confident).toBe(true);
  });

  it('週日休園 → [0]', () => {
    const result = parseClosedDays('週日休園');
    expect(result.closedDays).toEqual([0]);
    expect(result.confident).toBe(true);
  });

  // 每週固定公休加每月特定週混在一起
  it('週一休館，每月最後一個週三休館 → 只採週一 [1] confident true', () => {
    const result = parseClosedDays('週一休館，每月最後一個週三休館');
    expect(result.closedDays).toEqual([1]);
    expect(result.confident).toBe(true);
  });

  it('每月第一個週一休館，週三公休 → 只採週三 [3] confident true', () => {
    const result = parseClosedDays('每月第一個週一休館，週三公休');
    expect(result.closedDays).toEqual([3]);
    expect(result.confident).toBe(true);
  });

  // 遇國定假日順延不影響結果
  it('週一公休，遇國定假日順延 → [1] confident true', () => {
    const result = parseClosedDays('週一公休，遇國定假日順延');
    expect(result.closedDays).toEqual([1]);
    expect(result.confident).toBe(true);
  });

  it('國定假日照常開放，週二休館 → [2] confident true', () => {
    const result = parseClosedDays('國定假日照常開放，週二休館');
    expect(result.closedDays).toEqual([2]);
    expect(result.confident).toBe(true);
  });

  // 其他邊界情況
  it('全日開放 → [] confident true', () => {
    const result = parseClosedDays('全日開放');
    expect(result.closedDays).toEqual([]);
    expect(result.confident).toBe(true);
  });

  it('24小时开放（简体） → [] confident true', () => {
    const result = parseClosedDays('24小时开放');
    expect(result.closedDays).toEqual([]);
    expect(result.confident).toBe(true);
  });

  it('不定期公休 → [] confident false', () => {
    const result = parseClosedDays('不定期公休');
    expect(result.closedDays).toEqual([]);
    expect(result.confident).toBe(false);
  });

  it('視情況公告 → [] confident false', () => {
    const result = parseClosedDays('視情況公告');
    expect(result.closedDays).toEqual([]);
    expect(result.confident).toBe(false);
  });

  it('另行公告休館日 → [] confident false', () => {
    const result = parseClosedDays('另行公告休館日');
    expect(result.closedDays).toEqual([]);
    expect(result.confident).toBe(false);
  });

  it('春節休館 → [] confident false', () => {
    const result = parseClosedDays('春節休館');
    expect(result.closedDays).toEqual([]);
    expect(result.confident).toBe(false);
  });

  it('農曆新年休館 → [] confident false', () => {
    const result = parseClosedDays('農曆新年休館');
    expect(result.closedDays).toEqual([]);
    expect(result.confident).toBe(false);
  });

  it('颱風天不開放 → [] confident false', () => {
    const result = parseClosedDays('颱風天不開放');
    expect(result.closedDays).toEqual([]);
    expect(result.confident).toBe(false);
  });

  it('每月第二個週二休館 → [] confident false', () => {
    const result = parseClosedDays('每月第二個週二休館');
    expect(result.closedDays).toEqual([]);
    expect(result.confident).toBe(false);
  });

  it('每月倒數第一個週三公休 → [] confident false', () => {
    const result = parseClosedDays('每月倒數第一個週三公休');
    expect(result.closedDays).toEqual([]);
    expect(result.confident).toBe(false);
  });

  it('看不懂的文字 abcdefg → [] confident false', () => {
    const result = parseClosedDays('abcdefg');
    expect(result.closedDays).toEqual([]);
    expect(result.confident).toBe(false);
  });

  it('只寫時間無星期 09:00-17:00 → [] confident false', () => {
    const result = parseClosedDays('09:00-17:00');
    expect(result.closedDays).toEqual([]);
    expect(result.confident).toBe(false);
  });
});

describe('isFreeTicket', () => {
  // true cases (at least 2)
  it('免費 → true', () => {
    expect(isFreeTicket('免費')).toBe(true);
  });

  it('免門票 → true', () => {
    expect(isFreeTicket('免門票')).toBe(true);
  });

  it('免收費 → true', () => {
    expect(isFreeTicket('免收費')).toBe(true);
  });

  it('不收費 → true', () => {
    expect(isFreeTicket('不收費')).toBe(true);
  });

  it('本館免費參觀 → true', () => {
    expect(isFreeTicket('本館免費參觀')).toBe(true);
  });

  // false cases (at least 2)
  it('全票 150 元 → false', () => {
    expect(isFreeTicket('全票 150 元')).toBe(false);
  });

  it('NT$100 → false', () => {
    expect(isFreeTicket('NT$100')).toBe(false);
  });

  it('100元 → false', () => {
    expect(isFreeTicket('100元')).toBe(false);
  });

  it('全票150元，65歲以上免費 → false（有金額）', () => {
    expect(isFreeTicket('全票150元，65歲以上免費')).toBe(false);
  });

  it('成人票 200 塊 → false', () => {
    expect(isFreeTicket('成人票 200 塊')).toBe(false);
  });

  it('門票新台幣 300 圓 → false', () => {
    expect(isFreeTicket('門票新台幣 300 圓')).toBe(false);
  });

  it('收費 50 美元 → false', () => {
    expect(isFreeTicket('收費 50 美元')).toBe(false);
  });

  it('全票一百元 → false（中文數字）', () => {
    expect(isFreeTicket('全票一百元')).toBe(false);
  });

  // null cases (at least 2)
  it('空字串 → null', () => {
    expect(isFreeTicket('')).toBe(null);
  });

  it('null → null', () => {
    expect(isFreeTicket(null)).toBe(null);
  });

  it('undefined → null', () => {
    expect(isFreeTicket(undefined)).toBe(null);
  });

  it('無法判斷的文字 → null', () => {
    expect(isFreeTicket('請洽現場')).toBe(null);
  });

  it('優惠票資訊不明 → null', () => {
    expect(isFreeTicket('優惠票請見官網')).toBe(null);
  });

  it('團體優惠 → null（無明確免費/金額）', () => {
    expect(isFreeTicket('團體優惠')).toBe(null);
  });
});
// 以下由架構師補充：Nemotron 初版實作會答錯的寫法
describe('parseClosedDays 補充案例', () => {
  it('休館日寫在前面：「休館日：週一」→ [1]', () => {
    expect(parseClosedDays('休館日：週一')).toEqual({ closedDays: [1], confident: true });
  });
  it('公休區間：「週一至週三休館」→ [1,2,3]', () => {
    expect(parseClosedDays('週一至週三休館')).toEqual({ closedDays: [1, 2, 3], confident: true });
  });
  it('開放區間省略第二個「週」：「週一至五 09:00-17:00」→ [0,6]', () => {
    expect(parseClosedDays('週一至五 09:00-17:00')).toEqual({ closedDays: [0, 6], confident: true });
  });
  it('「國定假日」的「日」不是週日 → [] 不確定', () => {
    expect(parseClosedDays('國定假日正常開放')).toEqual({ closedDays: [], confident: false });
  });
  it('「颱風天休館」的「天」不是週日 → [] 不確定', () => {
    expect(parseClosedDays('颱風天休館')).toEqual({ closedDays: [], confident: false });
  });
  it('開放區間加每月特定週：補集照算但標不確定', () => {
    expect(parseClosedDays('週二至週日 09:00-17:00，每月最後一個週一休館')).toEqual({ closedDays: [1], confident: false });
  });
});

describe('parseClosedDays PR #36 抽查修正案例', () => {
  it('「休／固定休」寫在星期前面：「11:30-20:00(固定休星期五)」→ [5]', () => {
    expect(parseClosedDays('11:30-20:00(固定休星期五)')).toEqual({ closedDays: [5], confident: true });
  });

  it('全形斜線列舉分隔：「週三～週日 9：00～17：00【週一／週二休館，國定假日連休、春節期間另行公告】」→ [1,2]', () => {
    expect(
      parseClosedDays('週三～週日 9：00～17：00【週一／週二休館，國定假日連休、春節期間另行公告】')
    ).toEqual({ closedDays: [1, 2], confident: true });
  });

  it('括號內單日特別時段不算開放日限制：「08:30–19:00（週三 10:00–18:00）」→ []', () => {
    expect(parseClosedDays('08:30–19:00（週三 10:00–18:00）')).toEqual({ closedDays: [], confident: false });
  });

  it('假日有營業算週六日開放：「週一至週五 09:00~17:00假日及特定假日09:00~17:00」→ []', () => {
    expect(parseClosedDays('週一至週五 09:00~17:00假日及特定假日09:00~17:00')).toEqual({
      closedDays: [],
      confident: true,
    });
  });

  it('例假日與週末公休 → [0, 6]', () => {
    expect(parseClosedDays('例假日休館')).toEqual({ closedDays: [0, 6], confident: true });
    expect(parseClosedDays('週末休')).toEqual({ closedDays: [0, 6], confident: true });
    expect(parseClosedDays('週一至週五09:00 - 12:00 ＆ 13:30 - 16:30，例假日休館。(※採預約制)')).toEqual({
      closedDays: [0, 6],
      confident: true,
    });
  });
});

describe('parseClosedDays 反解成公休 6 天修正案例', () => {
  it('「週一為休館日」→ [1]', () => {
    expect(parseClosedDays('週一為休館日')).toEqual({ closedDays: [1], confident: true });
  });

  it('「週一（休館）」→ [1]', () => {
    expect(parseClosedDays('週一（休館）')).toEqual({ closedDays: [1], confident: true });
  });

  it('「休館日：每週一」→ [1]', () => {
    expect(parseClosedDays('休館日：每週一')).toEqual({ closedDays: [1], confident: true });
  });

  it('「週一及除夕休館」→ [1]（除夕不算每週固定）', () => {
    expect(parseClosedDays('週一及除夕休館')).toEqual({ closedDays: [1], confident: true });
  });

  it('「週二至週日 09:00~17:00(週一及國定假日休館)」→ [1]', () => {
    expect(parseClosedDays('週二至週日 09:00~17:00(週一及國定假日休館)')).toEqual({
      closedDays: [1],
      confident: true,
    });
  });

  it('屏東縣立圖書館總館與屏東美術館 → [1]', () => {
    expect(parseClosedDays('週一、國定假日休館週二~日上午9點至晚上9點')).toEqual({
      closedDays: [1],
      confident: true,
    });
    expect(parseClosedDays('週一及國定假日休館周二至周日 早上9點至5點半')).toEqual({
      closedDays: [1],
      confident: true,
    });
  });

  it('店休寫法與平日／每日開放辨識', () => {
    expect(parseClosedDays('10:00-18:00（週三、週四店休）')).toEqual({
      closedDays: [3, 4],
      confident: true,
    });
    expect(parseClosedDays('平日10:00-18:00，假日10:00-21:00')).toEqual({
      closedDays: [],
      confident: true,
    });
    expect(parseClosedDays('不分平假日10:00~17:30')).toEqual({
      closedDays: [],
      confident: true,
    });
    expect(parseClosedDays('11:00-20:00，星期三 11:00-14:30')).toEqual({
      closedDays: [],
      confident: false,
    });
    expect(parseClosedDays('07:00~21:30星期一僅開放大雄寶殿')).toEqual({
      closedDays: [],
      confident: false,
    });
    expect(parseClosedDays('7~8月週日亦有開設')).toEqual({
      closedDays: [],
      confident: false,
    });
    expect(parseClosedDays('08:30-21:00一08:30-17:00例假日08:00-21:00')).toEqual({
      closedDays: [],
      confident: false,
    });
  });

  it('「某幾天需來電預約」不代表其他天公休', () => {
    expect(parseClosedDays('周六、日需來電預約')).toEqual({ closedDays: [], confident: false });
    expect(parseClosedDays('週六、週日（請先電話預約）').closedDays).toEqual([1, 2, 3, 4, 5]);
  });

  it('保險機制：有公休字眼但只解析出 ≤ 2 天開放日時回 [] 不確定；明確 5 天休息照常回 [1,2,3,4,5]', () => {
    expect(parseClosedDays('週一另有休館公告，週三 09:00-17:00')).toEqual({
      closedDays: [],
      confident: false,
    });
    expect(
      parseClosedDays(
        '星期一: 休息星期二: 休息星期三: 休息星期四: 休息星期五: 休息星期六: 11:00 – 18:00星期日: 11:00 – 18:00'
      )
    ).toEqual({
      closedDays: [1, 2, 3, 4, 5],
      confident: true,
    });
  });
});
