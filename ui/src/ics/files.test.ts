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
  it('writes an event that two groups hold once, as a file holds one event per uid', () => {
    const e = ev();
    expect(visibleEvents([cal('g1', item(1, e), e), cal('g2', item(1, e), e)])).toHaveLength(1);
  });
  it('keeps events without a uid apart', () => {
    const a = ev({ uid: undefined });
    const b = ev({ uid: undefined, title: 'B' });
    expect(visibleEvents([cal('g', item(1, a), a), cal('g', item(2, b), b)])).toHaveLength(2);
  });
  it('leaves out events outside the range of the view', () => {
    const range = { from: Temporal.Instant.from('2027-03-01T00:00Z'), to: Temporal.Instant.from('2027-03-08T00:00Z') };
    const before = ev({ uid: 'b', start: '2027-02-28T10:00', end: '2027-02-28T11:00' });
    const inside = ev({ uid: 'i' });
    const across = ev({ uid: 'x', start: '2027-02-28T23:00', end: '2027-03-01T01:00' });
    const after = ev({ uid: 'a', start: '2027-03-08T00:00', end: '2027-03-08T01:00' });
    const day = ev({ uid: 'd', allDay: true, tz: undefined, start: '2027-03-07', end: '2027-03-08' });
    const dayAfter = ev({ uid: 'e', allDay: true, tz: undefined, start: '2027-03-08', end: '2027-03-09' });
    const all = [before, inside, across, after, day, dayAfter].map((e, i) => cal('g', item(i + 1, e), e));
    expect(visibleEvents(all, range, 'UTC').map((e) => e.uid)).toEqual(['i', 'x', 'd']);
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
