import { describe, expect, it } from 'vitest';
import { columnAt, startFor } from './day-columns';

const cols = [
  { date: '2026-12-14', left: 100, right: 200 },
  { date: '2026-12-15', left: 200, right: 300 },
  { date: '2026-12-16', left: 300, right: 400 },
];

describe('day columns', () => {
  it('finds the column under the pointer', () => {
    expect(columnAt(cols, 250)?.date).toBe('2026-12-15');
    expect(columnAt(cols, 200)?.date).toBe('2026-12-15');
  });

  it('keeps to the first or last column outside the grid', () => {
    expect(columnAt(cols, 50)?.date).toBe('2026-12-14');
    expect(columnAt(cols, 999)?.date).toBe('2026-12-16');
    expect(columnAt([], 10)).toBeUndefined();
  });

  it('moves the start to the day under the pointer, never past the last day', () => {
    expect(startFor('2026-12-16', '2026-12-14')).toBe('2026-12-14');
    expect(startFor('2026-12-15', '2026-12-16')).toBe('2026-12-15');
  });
});
