import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { CuratedSpot } from '../../schema/trip';
import { CURATED_SPOTS } from '../../data/curated';
import { applySpotCorrections } from './spot-corrections';

describe('休館與封閉的景點', () => {
  it('分區資料與內建景點裡都沒有整處關閉的景點', () => {
    const regional = readdirSync('data/regions')
      .filter((f) => f.endsWith('.json'))
      .flatMap((f) => JSON.parse(readFileSync(`data/regions/${f}`, 'utf8')) as CuratedSpot[]);
    const all = [...regional, ...CURATED_SPOTS];
    const kept = new Set(applySpotCorrections(all).map((s) => s.id));
    expect(all.filter((s) => !kept.has(s.id)).map((s) => s.name)).toEqual([]);
  });

  it('只關一部分、歷史上整修過的景點留著', () => {
    const spot = CURATED_SPOTS[0];
    const kept = (name: string, tips: string) => applySpotCorrections([{ ...spot, name, tips }]).length;
    expect(kept('賽嘉樂園(暫時封閉)', '')).toBe(0);
    expect(kept('百吉林蔭步道', '■【百吉林蔭步道封閉公告｜請勿冒險進入】')).toBe(0);
    expect(kept('嘉大植物園', '半圓球型溫室休館中')).toBe(1);
    expect(kept('億載金城', '園區曾因整修只開放一部分')).toBe(1);
  });
});
