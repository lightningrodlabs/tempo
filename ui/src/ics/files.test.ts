import 'temporal-polyfill/global';
import { describe, expect, it } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { fileName, importBuckets, uidsIn, visibleEvents } from './files';
import { serializeEvent, type EventContent } from '../event/model';
import { eventBuckets } from '../store/group-store';
import type { CalendarItem } from '../event/schedulex';
import type { Item } from '../tempo/client';

const ev = (over: Partial<EventContent> = {}): EventContent => ({
  v: 1, title: 'A', tags: [], start: '2027-03-01T10:00', end: '2027-03-01T11:00', tz: 'UTC', uid: 'u1', ...over,
});
const item = (root: number, content: EventContent, kind = 'event', deleted = false) =>
  ({ root: new Uint8Array([root, 1, 2, 3]), deleted, record: { kind, content: serializeEvent(content) } }) as unknown as Item;
const cal = (groupId: string, it: Item, series: EventContent, event = series): CalendarItem =>
  ({ groupId, item: it, event, series, occurrence: event.start }) as CalendarItem;

describe('visibleEvents', () => {
  it('gives one entry per series, with the series content', () => {
    const series = ev({ rrule: 'FREQ=DAILY' });
    const it = item(1, series);
    const out = visibleEvents([
      cal('g', it, series, ev({ start: '2027-03-01T10:00' })),
      cal('g', it, series, ev({ start: '2027-03-02T10:00' })),
      cal('g', item(2, ev({ uid: 'u2' })), ev({ uid: 'u2' })),
    ]);
    expect(out).toEqual([series, ev({ uid: 'u2' })]);
  });
  it('keeps the same root of two groups apart', () => {
    const e = ev();
    expect(visibleEvents([cal('g1', item(1, e), e), cal('g2', item(1, e), e)])).toHaveLength(2);
  });
  it('is empty without items', () => expect(visibleEvents([])).toEqual([]));
});

describe('uidsIn', () => {
  it('collects uids of live events only', () => {
    const uids = uidsIn([
      item(1, ev({ uid: 'a' })),
      item(2, ev({ uid: 'b' }), 'event', true),
      item(3, ev({ uid: 'c' }), 'response'),
      item(4, ev({ uid: undefined })),
    ]);
    expect([...uids]).toEqual(['a']);
  });
});

describe('importBuckets', () => {
  it('has the buckets of each event once, and the repeating bucket', () => {
    const a = ev();
    const b = ev({ uid: 'u2', start: '2027-04-10T10:00', end: '2027-04-10T11:00' });
    const buckets = importBuckets([a, a, b]);
    expect(new Set(buckets).size).toBe(buckets.length);
    for (const x of [...eventBuckets(a), ...eventBuckets(b), 'event.repeating']) expect(buckets).toContain(x);
  });
  it('has the repeating bucket for no events', () => expect(importBuckets([])).toEqual(['event.repeating']));
});

describe('fileName', () => {
  it('names the file by date', () => expect(fileName(Temporal.PlainDate.from('2027-03-01'))).toBe('tempo-2027-03-01.ics'));
});
