import { describe, expect, it } from 'vitest';
import { DEFAULT_HOURS, hoursFrom, planHours, validHours, type Stored } from './hours';
import { WORKING_HOURS, type BlockContent } from './model';
import { makeItem } from '../store/fake';

const DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];

let n = 0;
function stored(day: number, start: string, end: string, tz = 'Europe/Berlin'): Stored {
  const d = `2024-01-0${day + 1}`;
  const block: BlockContent = {
    v: 1, level: 'prefer-not', category: WORKING_HOURS, start: `${d}T${start}`, end: `${d}T${end}`, tz,
    rrule: `FREQ=WEEKLY;BYDAY=${DAYS[day]}`,
  };
  return { item: makeItem(++n, 1, block), block };
}

const week = (on: number[], start = '09:00', end = '17:00') => DEFAULT_HOURS.map((_, i) => ({ on: on.includes(i), start, end }));

describe('hours', () => {
  it('no stored hours give the defaults', () => {
    expect(hoursFrom([])).toEqual(DEFAULT_HOURS);
    expect(DEFAULT_HOURS).toHaveLength(7);
    expect(DEFAULT_HOURS.every((d) => !d.on && d.start === '09:00' && d.end === '17:00')).toBe(true);
  });

  it('reads the hours of each weekday from the stored records', () => {
    const w = hoursFrom([stored(0, '08:00', '16:00'), stored(4, '10:00', '14:30')]);
    expect(w[0]).toEqual({ on: true, start: '08:00', end: '16:00' });
    expect(w[4]).toEqual({ on: true, start: '10:00', end: '14:30' });
    expect(w[1]).toEqual({ on: false, start: '09:00', end: '17:00' });
  });

  it('plans one create for each day that is on, with the weekly rule of that day', () => {
    const plan = planHours(week([0, 6]), 'Europe/Berlin', []);
    expect(plan.update).toEqual([]);
    expect(plan.remove).toEqual([]);
    expect(plan.create).toEqual([
      { v: 1, level: 'prefer-not', category: WORKING_HOURS, start: '2024-01-01T09:00', end: '2024-01-01T17:00', tz: 'Europe/Berlin', rrule: 'FREQ=WEEKLY;BYDAY=MO' },
      { v: 1, level: 'prefer-not', category: WORKING_HOURS, start: '2024-01-07T09:00', end: '2024-01-07T17:00', tz: 'Europe/Berlin', rrule: 'FREQ=WEEKLY;BYDAY=SU' },
    ]);
  });

  it('plans an update for changed hours, and nothing for equal hours', () => {
    const s = [stored(0, '09:00', '17:00'), stored(1, '09:00', '17:00')];
    const w = week([0, 1]);
    w[1] = { on: true, start: '10:00', end: '18:00' };
    const plan = planHours(w, 'Europe/Berlin', s);
    expect(plan.create).toEqual([]);
    expect(plan.remove).toEqual([]);
    expect(plan.update).toHaveLength(1);
    expect(plan.update[0].item).toBe(s[1].item);
    expect(plan.update[0].content.start).toBe('2024-01-02T10:00');
    expect(plan.update[0].content.end).toBe('2024-01-02T18:00');
  });

  it('plans a removal for a day that is off and for a second record of one day', () => {
    const s = [stored(0, '09:00', '17:00'), stored(1, '09:00', '17:00'), stored(0, '08:00', '12:00')];
    const plan = planHours(week([0]), 'Europe/Berlin', s);
    expect(plan.create).toEqual([]);
    expect(plan.update).toEqual([]);
    expect(plan.remove).toHaveLength(2);
    expect(plan.remove).toContain(s[1].item);
    expect(plan.remove).toContain(s[2].item);
  });

  it('an end before the start is not valid', () => {
    expect(validHours(week([0, 1]))).toBe(true);
    const w = week([0]);
    w[0] = { on: true, start: '17:00', end: '09:00' };
    expect(validHours(w)).toBe(false);
    w[0] = { on: true, start: '09:00', end: '09:00' };
    expect(validHours(w)).toBe(false);
    w[0] = { on: false, start: '17:00', end: '09:00' };
    expect(validHours(w)).toBe(true);
  });
});
