import { describe, expect, it } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { endedIds } from './ended';
import type { CalendarItem } from './schedulex';
import { idOf } from './schedulex';

function ci(root: number, start: string, end: string): CalendarItem {
  const event = { v: 1, title: 't', tags: [], start, end, tz: 'UTC' } as any;
  return { groupId: 'g', item: { root: new Uint8Array([root, 0, 0, 0]) } as any, event, occurrence: start, series: event };
}

describe('endedIds', () => {
  it('returns the ids of ended occurrences only', () => {
    const past = ci(2, '2026-01-01T10:00', '2026-01-01T11:00');
    const future = ci(3, '2026-01-03T10:00', '2026-01-03T11:00');
    const now = Temporal.Instant.from('2026-01-02T00:00:00Z');
    const ids = endedIds([past, future], now, 'UTC');
    expect([...ids]).toEqual([idOf('g', past.item.root, past.occurrence)]);
  });
});
