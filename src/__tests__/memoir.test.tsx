// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import App from '../App';
import { TripPosterDialog } from '../components/TripPosterDialog';
import { pickPhotos } from '../lib/collageLayout';
import * as photoCheck from '../lib/photoCheck';
import * as poster from '../lib/tripPoster';

const plan = mockPenghuTripPlan;
const [d1, d2] = plan.days.map((d) => d.date);
const slots = [`${d1}T09:00`, `${d1}T13:00`, `${d2}T10:00`].map((start) => ({ start }));

describe('從一疊照片裡挑', () => {
  it('只要那段時間的，頭尾都算，照時間排', () => {
    const times = [`${d2}T10:00`, `${d1}T12:00`, undefined, `${d1}T09:00`, '2020-01-01T10:00'];
    expect(pickPhotos(times, slots, { from: `${d1}T09:00`, to: `${d1}T12:00` }, 24)).toEqual({ picked: [3, 1], outside: 2, undated: 1, extra: 0 });
  });

  it('不管時間就全部都用，沒時間的排後面', () => {
    expect(pickPhotos([undefined, `${d1}T12:00`], slots, null, 24)).toEqual({ picked: [1, 0], outside: 0, undated: 0, extra: 0 });
  });

  it('太多張時每一站都有，剛好挑滿', () => {
    const minute = (i: number) => String(i).padStart(2, '0');
    const times = [...Array.from({ length: 50 }, (_, i) => `${d1}T09:${minute(i)}`), `${d1}T13:05`, `${d2}T11:00`, `${d2}T11:01`];
    const { picked, extra } = pickPhotos(times, slots, null, 10);
    expect(picked).toHaveLength(10);
    expect(extra).toBe(43);
    expect(picked).toEqual(expect.arrayContaining([0, 50, 51, 52]));
    // 同一站的平均散開，不會只拿前幾張
    expect(Math.max(...picked.filter((i) => i < 50))).toBeGreaterThan(35);
  });
});

describe('做回憶錄', () => {
  beforeEach(() => {
    vi.spyOn(photoCheck, 'readShot').mockRejectedValue(new Error('不用真的畫'));
    vi.spyOn(poster, 'renderPosters').mockResolvedValue([]);
    vi.spyOn(poster, 'photoTimes').mockImplementation(async (files) => files.map((f) => (f.name === 'none' ? undefined : f.name)));
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
  const photo = (name: string) => new File([name], name, { type: 'image/jpeg' });
  const used = () => vi.mocked(poster.renderPosters).mock.lastCall![2]!.photos!.map((f) => f.name);

  it('混到別天的照片只用這趟的；可以再縮小到某一天的某段時間，改過的站會記得', async () => {
    render(<TripPosterDialog plan={plan} initialStyle="journal" onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('放自己的照片'), {
      target: { files: [photo(`${d2}T10:30`), photo(`${d1}T09:30`), photo(`${d1}T15:00`), photo('2020-01-01T10:00'), photo('none')] },
    });
    await waitFor(() => expect(used()).toEqual([`${d1}T09:30`, `${d1}T15:00`, `${d2}T10:30`]));
    expect(screen.getByText('1 張不在這段時間、1 張沒有拍攝時間，先沒放。')).toBeTruthy();
    expect(screen.getByText(/ 09:30 拍$/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^第 1 張放在/), { target: { value: '1' } });

    const span = screen.getByLabelText('用哪段時間的照片');
    fireEvent.change(span, { target: { value: '1' } });
    await waitFor(() => expect(used()).toEqual([`${d1}T09:30`, `${d1}T15:00`]));
    fireEvent.change(screen.getByLabelText('到幾點'), { target: { value: '12:00' } });
    await waitFor(() => expect(used()).toEqual([`${d1}T09:30`]));
    expect(screen.getByLabelText<HTMLSelectElement>(/^第 1 張放在/).value).toBe('1');

    fireEvent.change(span, { target: { value: 'any' } });
    await waitFor(() => expect(used()).toHaveLength(5));
    expect(screen.getByText('沒有拍攝時間，看一下放對站了嗎')).toBeTruthy();
  });

  it('玩完之後打開行程就看得到「做成回憶錄」，直接開旅行手帳', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${plan.days.at(-1)!.date}T12:00:00`).getTime() + 86_400_000);
    render(<App initialPlan={plan} initialView="dashboard" />);
    fireEvent.click(screen.getByRole('button', { name: '做成回憶錄' }));
    expect(screen.getByRole('dialog', { name: '做成回憶錄' })).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('radio', { name: '旅行手帳' }).checked).toBe(true);
  });
});
