// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { engineMutations } from '../lib/engineAdapter';
import { mapLodgings } from '../lib/mapLodging';
import { spotKind } from '../lib/spotKind';
import { mockPenghuTripPlan } from '../../schema/mockTripData';

vi.mock('../components/TaiwanMap', () => ({ default: () => null }));
afterEach(cleanup);

describe('地圖分類字', () => {
  it.each([
    ['食堂', 'food', ['meal'], '吃'],
    ['巷口咖啡', 'food', ['afternoon_tea'], '喝'],
    ['花園夜市', 'food', ['night_market', 'street_food'], '逛'],
    ['神農老街', 'sightseeing', ['culture_history', 'old_street'], '逛'],
    ['竹藝小店', 'indoor_backup', ['shopping', 'souvenir'], '買'],
    ['陶藝教室', 'indoor_backup', ['diy_experience'], '玩'],
    ['礁溪溫泉', 'sightseeing', ['hot_spring'], '泡'],
    ['大天后宮', 'sightseeing', ['temple', 'culture_history'], '拜'],
    ['保甲古道', 'sightseeing', ['nature_walk', 'souvenir'], '走'],
    ['旗津燈塔', 'sightseeing', ['ocean_view', 'beach'], '看'],
  ] as const)('%s', (name, category, tags, kind) => {
    expect(spotKind({ name, category, tags: [...tags] })).toBe(kind);
  });
});

describe('地圖上的住宿', () => {
  const stay = (name: string) => ({ dayIndex: 1, region: 'tainan' as const, name, city: '臺南市', town: '中西區', lat: 23, lng: 120 });
  it('昨晚和今晚不同間就兩個標記，同一間只留一個', () => {
    expect(mapLodgings([], stay('B'), stay('A')).map((l) => [l.name, l.state, l.isStart])).toEqual([
      ['A', 'lastNight', true],
      ['B', 'tonight', false],
    ]);
    expect(mapLodgings([], stay('A'), stay('A'))).toMatchObject([{ state: 'tonight', isStart: true }]);
  });
});

describe('每晚選住處', () => {
  it('選一間只算那一晚，總表看得到，可以取消', async () => {
    const setStay = vi.fn(engineMutations.setStay);
    render(<App mutations={{ ...engineMutations, setStay }} initialView="dashboard" initialPlan={mockPenghuTripPlan} />);
    const buttons = await screen.findAllByRole('button', { name: /^先住這間/ });
    fireEvent.click(buttons[0]);
    expect(setStay.mock.calls[0][1]).toEqual([1]);
    const name = setStay.mock.calls[0][2]!.name;
    const nights = within(screen.getByRole('list', { name: '每晚住哪' })).getAllByRole('button');
    expect(nights).toHaveLength(mockPenghuTripPlan.days.length - 1);
    expect(nights[0].textContent).toContain(name);
    expect(nights[1].textContent).toContain('還沒選');
    fireEvent.click(screen.getByRole('button', { name: '取消這晚' }));
    expect(within(screen.getByRole('list', { name: '每晚住哪' })).getAllByRole('button')[0].textContent).toContain('還沒選');
  });
});
