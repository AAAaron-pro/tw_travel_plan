// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import type { TripPlanResult } from '../../schema/trip';
import { TripPosterDialog } from '../components/TripPosterDialog';
import * as cutout from '../lib/cutout';
import * as photoCheck from '../lib/photoCheck';
import * as poster from '../lib/tripPoster';
import { buildPosterTrip, stopsOf } from '../lib/tripPosterData';

const plan = mockPenghuTripPlan;

describe('行程圖的內容', () => {
  it('每一站都寫進圖裡，景點之間的交通併到前一站', () => {
    const trip = buildPosterTrip(plan);
    trip.days.forEach((day, i) => {
      expect(stopsOf(day)).toHaveLength(plan.days[i].stops.length);
      const times = day.rows.map((r) => r.time);
      expect(times).toEqual([...times].sort());
    });
    const first = plan.days[0];
    const hop = first.legs.find((l) => l.from === first.stops[0].spot.name);
    if (hop) expect(stopsOf(trip.days[0])[0].next).toContain(`${hop.estimatedMinutes} 分`);
  });

  it('跨縣市時，每天寫當天的縣市；括號裡的別名不寫', () => {
    const multi: TripPlanResult = structuredClone(plan);
    multi.input.destination = 'kaohsiung';
    multi.input.route = [
      { region: 'kaohsiung', days: 1 },
      { region: 'pingtung', days: multi.input.days - 1 },
    ];
    multi.days[0].stops[0].spot.name = '高雄燈塔(旗津旗后燈塔)';
    const trip = buildPosterTrip(multi);
    expect(trip.names).toEqual(['高雄', '屏東']);
    expect(trip.days.map((d) => d.place).slice(0, 2)).toEqual(['高雄', '屏東']);
    expect(stopsOf(trip.days[0])[0].name).toBe('高雄燈塔');
  });
});

describe('行程圖的排版', () => {
  it('放不下時在整個地名後面收尾，並寫出共幾站', () => {
    const fits = (t: string) => t.length <= 15;
    expect(poster.fitNames(['安平古堡', '億載金城'], '、', fits)).toBe('安平古堡、億載金城');
    expect(poster.fitNames(['安平古堡', '億載金城', '赤崁樓', '花園夜市'], '、', fits)).toBe('安平古堡、億載金城 等 4 站');
    expect(poster.fitNames([], '、', fits)).toBe('自由安排');
  });

  it('縣市名不拆行', () => {
    const names = ['台中', '南投', '嘉義', '台南', '高雄'];
    const { lines, size } = poster.layoutTitle(names, 900, 500, 470);
    expect(lines.join('・').split('・')).toEqual(names);
    expect(size).toBeGreaterThan(100);
  });

  it('同一個地點或只有一站也算得出位置', () => {
    const at = { lat: 23, lng: 120 };
    expect(poster.projectStops([], 0, 0, 100, 100)).toEqual([]);
    expect(poster.projectStops([at, at], 0, 0, 100, 100)).toEqual([[50, 50], [50, 50]]);
  });

  it('直排時連續英數算一格，中文數字正確', () => {
    expect(poster.verticalUnits('高鐵 0603 次')).toEqual(['高', '鐵', '0603', '次']);
    expect(poster.verticalUnits('Bite 2 Eat')).toEqual(['Bite 2 Eat']);
    expect([1, 10, 12, 20, 30].map(poster.chineseNumber)).toEqual(['一', '十', '十二', '二十', '三十']);
  });

  it('一天太多站就拆成好幾張，一站都不漏；沒排東西的那天不出圖', () => {
    const day = buildPosterTrip(plan).days[0];
    const busy = { ...day, rows: Array.from({ length: 21 }, () => day.rows[0]) };
    const parts = poster.splitDay(busy);
    expect(parts.map((p) => p.rows.length)).toEqual([7, 7, 7]);
    expect(poster.splitDay({ ...day, rows: [] })).toEqual([]);
  });

  it('只用准許重複使用的照片，其他網站的照片會讓圖片存不下來', () => {
    expect(poster.isReusablePhoto('https://www.matsu-nsa.gov.tw/a.jpg')).toBe(true);
    expect(poster.isReusablePhoto('https://www.twtainan.net/image/1/640x480')).toBe(false);
  });
});

describe('行程圖視窗', () => {
  const pages = ['封面', '第 1 天'].map((label, i) => ({ label, file: new File(['x'], `p${i}.png`, { type: 'image/png' }) }));

  beforeEach(() => {
    vi.spyOn(poster, 'renderPosters').mockResolvedValue(pages);
    URL.createObjectURL = vi.fn(() => `blob:${Math.random()}`);
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    Reflect.deleteProperty(navigator, 'canShare');
    Reflect.deleteProperty(navigator, 'share');
  });

  it('打開就畫好封面和每一天，換風格會重畫', async () => {
    render(<TripPosterDialog plan={plan} onClose={() => {}} />);
    expect(await screen.findByAltText('封面行程圖')).toBeTruthy();
    expect(screen.getByRole('button', { name: '全部存下來（2 張）' })).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: '攝影雜誌' }));
    await waitFor(() => expect(poster.renderPosters).toHaveBeenLastCalledWith(plan, 'magazine', expect.objectContaining({ photos: [] })));
    expect(screen.getByLabelText('放自己的照片')).toBeTruthy();
  });

  it('照片風格沒有照片時，請使用者先放一張', async () => {
    vi.mocked(poster.renderPosters).mockResolvedValue([]);
    render(<TripPosterDialog plan={plan} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('radio', { name: '巨字破框' }));
    expect(await screen.findByText(/先放一張有主角的照片/)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('點照片可以選主角、再點補上、重選就清掉；大字可以換也可以自己打', async () => {
    const image = document.createElement('canvas');
    vi.spyOn(cutout, 'readPhoto').mockResolvedValue(image);
    vi.spyOn(cutout, 'cutPhoto').mockResolvedValue({ image });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const last = () => vi.mocked(poster.renderPosters).mock.lastCall![2]!;
    render(<TripPosterDialog plan={plan} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('radio', { name: '巨字破框' }));
    const files = ['a', 'b'].map((n) => new File(['x'], `${n}.jpg`, { type: 'image/jpeg' }));
    fireEvent.change(screen.getByLabelText('放自己的照片'), { target: { files } });

    const second = await screen.findByRole('button', { name: '第 2 張照片，點一下主角' });
    second.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100 }) as DOMRect;
    fireEvent.click(second, { detail: 1, clientX: 50, clientY: 20 });
    fireEvent.click(second, { detail: 1, clientX: 100, clientY: 80 });
    await waitFor(() => expect(last().taps).toEqual([[], [{ x: 0.25, y: 0.2 }, { x: 0.5, y: 0.8 }]]));
    fireEvent.click(screen.getByRole('button', { name: '第 2 張照片重選主角' }));
    await waitFor(() => expect(last().taps).toEqual([[], []]));

    const word = () => screen.getByLabelText<HTMLInputElement>('大字');
    expect(word().value).toBe('PENGHU TAIWAN');
    fireEvent.click(screen.getByRole('button', { name: '換一個' }));
    expect(word().value).not.toBe('PENGHU TAIWAN');
    fireEvent.blur(word(), { target: { value: 'sea 海 side' } });
    await waitFor(() => expect(last().word).toBe('SEA SIDE'));
  });

  it('拼貼：沒照片先請人放，可以一張一張加、換站、拿掉、換底色', async () => {
    vi.spyOn(photoCheck, 'readShot').mockRejectedValue(new Error('照片檔不完整'));
    vi.mocked(poster.renderPosters).mockImplementation(async (_plan, _style, options) => (options?.photos?.length ? pages : []));
    const last = () => vi.mocked(poster.renderPosters).mock.lastCall![2]!;
    const photo = (n: string) => new File(['x'], `${n}.jpg`, { type: 'image/jpeg' });
    render(<TripPosterDialog plan={plan} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('radio', { name: '四格拍貼' }));
    expect(await screen.findByText(/放幾張這趟的照片/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText('放自己的照片'), { target: { files: [photo('a'), photo('b')] } });
    await waitFor(() => expect(last().photos).toHaveLength(2));
    fireEvent.change(screen.getByLabelText('再加照片（已放 2 張）'), { target: { files: [photo('c')] } });
    await waitFor(() => expect(last().photos).toHaveLength(3));
    expect(last().places).toHaveLength(3);
    // 壞掉的檔案要說出來
    expect(await screen.findAllByText('檔案不完整或讀不出來，沒放進去')).toHaveLength(3);

    fireEvent.change(screen.getByLabelText(/^第 2 張放在/), { target: { value: '-1' } });
    await waitFor(() => expect(last().places![1]).toBe(-1));
    fireEvent.click(screen.getByRole('button', { name: '拿掉第 1 張' }));
    await waitFor(() => expect(last().photos!.map((f) => f.name)).toEqual(['b.jpg', 'c.jpg']));
    expect(last().places![0]).toBe(-1);

    fireEvent.click(screen.getByRole('radio', { name: '墨黑' }));
    await waitFor(() => expect(last().theme).toBe(1));
  });

  it('手機可以直接分享圖片；自己關掉分享選單不顯示錯誤', async () => {
    const share = vi.fn().mockRejectedValue(new DOMException('closed', 'AbortError'));
    Object.assign(navigator, { canShare: () => true, share });
    render(<TripPosterDialog plan={plan} onClose={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: '分享圖片' }));
    await waitFor(() => expect(share).toHaveBeenCalledWith({ files: pages.map((p) => p.file) }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('畫失敗會說明，不會一直轉', async () => {
    vi.mocked(poster.renderPosters).mockRejectedValue(new Error('x'));
    render(<TripPosterDialog plan={plan} onClose={() => {}} />);
    expect(await screen.findByText(/圖片沒有做成功/)).toBeTruthy();
  });
});
