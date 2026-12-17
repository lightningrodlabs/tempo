import { describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { Temporal } from 'temporal-polyfill';
import { CalendarStore } from './calendar-store';
import { GroupStore } from './group-store';
import { FakeTempo, makeItem } from './fake';

const ev = (title: string) => ({ v: 1, title, tags: [], start: '2026-12-17T10:00', end: '2026-12-17T11:00', tz: 'UTC' });

function group(id: string) {
  const fake = new FakeTempo();
  return { fake, g: new GroupStore({ id, name: id, color: '#000' }, fake.asClient(), async () => []) };
}

describe('CalendarStore', () => {
  it('merges two groups and skips deleted and undecodable items', () => {
    const a = group('a');
    const b = group('b');
    a.g.merge([makeItem(1, 1, ev('A')), makeItem(2, 1, ev('gone'), true)]);
    b.g.merge([makeItem(3, 1, ev('B')), makeItem(4, 1, { v: 9 })]);
    const cal = new CalendarStore([a.g, b.g], 'UTC');
    const events = get(cal.events);
    expect(events.map((e) => [e.groupId, e.event.title]).sort()).toEqual([
      ['a', 'A'],
      ['b', 'B'],
    ]);
  });

  it('loads each month of a range in every group', async () => {
    const a = group('a');
    const b = group('b');
    const cal = new CalendarStore([a.g, b.g], 'UTC');
    await cal.setRange(Temporal.PlainDate.from('2026-11-30'), Temporal.PlainDate.from('2027-01-04'));
    expect(a.fake.bucketReads).toEqual(['event.2026-11', 'event.2026-12', 'event.2027-01']);
    expect(b.fake.bucketReads.length).toBe(3);
    expect(cal.group('b')).toBe(b.g);
  });
});

describe('CalendarStore range at month edges', () => {
  it('also reads the next UTC month for a range that ends on the last day of a month', async () => {
    const a = group('a');
    const cal = new CalendarStore([a.g], 'America/New_York');
    await cal.setRange(Temporal.PlainDate.from('2027-01-25'), Temporal.PlainDate.from('2027-01-31'));
    expect(a.fake.bucketReads).toEqual(['event.2027-01', 'event.2027-02']);
  });

  it('also reads the previous UTC month for a range that starts on the first day of a month', async () => {
    const a = group('a');
    const cal = new CalendarStore([a.g], 'Europe/Berlin');
    await cal.setRange(Temporal.PlainDate.from('2027-03-01'), Temporal.PlainDate.from('2027-03-07'));
    expect(a.fake.bucketReads).toEqual(['event.2027-02', 'event.2027-03']);
  });
});
