// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import { DayTimeline } from '../components/DayTimeline';

afterEach(cleanup);

describe('私房店家與逛街清單', () => {
  it('逛街的景點列出裡面有什麼，多的收起來；店家附自己的網頁', () => {
    const day = structuredClone(mockPenghuTripPlan.days[0]);
    Object.assign(day.stops[0].spot, {
      isLocalPick: true,
      sourceUrl: 'https://example.com/shop',
      highlights: Array.from({ length: 9 }, (_, i) => ({ name: `小店${i + 1}`, note: '買布料' })),
    });
    render(
      <DayTimeline
        activeDay={day}
        group={mockPenghuTripPlan.input.group}
        highlightedStopId={null}
        onFocusStop={vi.fn()}
        onOpenMap={vi.fn()}
        onReplaceStop={vi.fn()}
        onMoveStop={vi.fn()}
        onRemoveStop={vi.fn()}
        onOpenAddStop={vi.fn()}
        onToggleStopRainBackup={vi.fn()}
        onToggleDayRainBackup={vi.fn()}
      />,
    );
    expect(screen.getByText('裡面可以逛')).toBeTruthy();
    expect(screen.getByText('小店1')).toBeTruthy();
    expect(screen.getByText(/^再看 \d+ 個$/)).toBeTruthy();
    expect(screen.getByRole('link', { name: /店家網頁/ }).getAttribute('href')).toBe('https://example.com/shop');
  });
});
