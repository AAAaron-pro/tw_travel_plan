import { describe, expect, it } from 'vitest';
import { canBorrowPhoto, withoutPlaceholders } from './photo-match';

describe('合併景點時借用照片', () => {
  it.each([
    ['國立台灣文學館', '原臺南州廳-臺灣文學館'],
    ['彩虹眷村', '彩虹村'],
    ['三仙台風景區', '三仙台風景區'],
    ['億載金城', '億載金城 (二鯤鯓砲台)'],
  ])('%s 可以用 %s 的', (a, b) => expect(canBorrowPhoto(a, b, false)).toBe(true));

  it.each([
    ['臺南市美術館 2 館', '臺南市美術館(原台南市警察局/原日治時台南警察署)'],
    ['澎湖遊客中心', '北海遊客中心'],
    ['台東鐵花新聚落與台東故事館', '池上飯包文化故事館'],
    ['澎湖天后宮', '萬軍井'],
  ])('%s 不能用 %s 的', (a, b) => expect(canBorrowPhoto(a, b, false)).toBe(false));

  it('店家只差分店或前綴才算同一家', () => {
    expect(canBorrowPhoto('老家後山菜', '老家後山菜瑞穗店', true)).toBe(true);
    expect(canBorrowPhoto('下崙廟口東蚵仔煎', '廟口東臭豆腐', true)).toBe(false);
  });

  it('拿掉預設圖', () => {
    expect(withoutPlaceholders({ a: 'x', b: 'x', c: 'x', d: 'y' })).toEqual({ d: 'y' });
  });
});
