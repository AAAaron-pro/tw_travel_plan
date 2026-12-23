// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SpotPhoto } from '../components/SpotPhoto';
import { isFarByBus, legDirectionsUrl } from '../lib/legDirections';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import type { CuratedSpot, TransportLeg } from '../../schema/trip';

afterEach(cleanup);

const spot: CuratedSpot = { ...mockPenghuTripPlan.days[0].stops[0].spot, name: '測試景點', lat: 23, lng: 120 };
const far: CuratedSpot = { ...spot, lat: 23.2 };
const leg = { discountNotes: [] as string[], mode: 'taiwan_tourist_shuttle', from: '甲', to: '乙' } as TransportLeg;

describe('景點照片', () => {
  it('打不開時收起來，換成別的景點會重新載入', () => {
    const { rerender } = render(<SpotPhoto spot={{ ...spot, photoUrl: 'https://example.com/a.jpg' }} className="" />);
    fireEvent.error(screen.getByAltText('測試景點'));
    expect(screen.queryByRole('img')).toBeNull();
    rerender(<SpotPhoto spot={{ ...spot, photoUrl: 'https://example.com/b.jpg' }} className="" />);
    expect(screen.getByRole('img').getAttribute('src')).toContain('b.jpg');
  });

  it('沒有照片就不放', () => {
    render(<SpotPhoto spot={{ ...spot, photoUrl: undefined }} className="" />);
    expect(screen.queryByRole('img')).toBeNull();
  });
});

describe('每段路線連結', () => {
  it('公車用大眾運輸查，兩站之間帶座標，車站帶名稱', () => {
    const url = new URL(legDirectionsUrl({ ...leg, from: '高鐵台南站' }, undefined, spot)!);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      api: '1',
      origin: '高鐵台南站',
      destination: '23,120',
      travelmode: 'transit',
    });
  });

  it('船和飛機不給連結', () => {
    expect(legDirectionsUrl({ ...leg, mode: 'ferry' })).toBeNull();
    expect(legDirectionsUrl({ ...leg, mode: 'domestic_air' })).toBeNull();
  });

  it('只有搭公車而且離得遠才提醒', () => {
    expect(isFarByBus(leg, spot, far)).toBe(true);
    expect(isFarByBus(leg, spot, spot)).toBe(false);
    expect(isFarByBus({ ...leg, mode: 'rental_car' }, spot, far)).toBe(false);
  });
});
