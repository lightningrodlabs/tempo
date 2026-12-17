import { describe, expect, it } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { fromScheduleX, hasEnded, idOf, toScheduleX } from './schedulex';
import type { EventContent } from './model';
import type { Item } from '../tempo/client';

const root = new Uint8Array(39).fill(7);
const item = (content: EventContent): Item =>
  ({ root, latest: root, author: root, timestamp: 1, deleted: false, record: { kind: 'event', creator: root, edit: 'Anyone', people: [], content: JSON.stringify(content) } }) as unknown as Item;
const oneDay: EventContent = { v: 1, title: 'Off', tags: [], allDay: true, start: '2026-12-17', end: '2026-12-18' };
const nyTimed: EventContent = { v: 1, title: 'Call', tags: [], start: '2026-12-17T10:00', end: '2026-12-17T11:00', tz: 'America/New_York' };

describe('toScheduleX', () => {
  it('gives an inclusive end for a one-day all-day event', () => {
    const sx = toScheduleX({ groupId: 'g1', item: item(oneDay), event: oneDay, series: oneDay, occurrence: oneDay.start }, 'Europe/Berlin');
    expect(sx.start.toString()).toBe('2026-12-17');
    expect(sx.end.toString()).toBe('2026-12-17');
    expect(sx.calendarId).toBe('g1');
  });

  it('shows a timed event in the viewer zone', () => {
    const sx = toScheduleX({ groupId: 'g1', item: item(nyTimed), event: nyTimed, series: nyTimed, occurrence: nyTimed.start }, 'Europe/Berlin');
    expect((sx.start as Temporal.ZonedDateTime).toPlainTime().toString()).toBe('16:00:00');
  });
});

describe('fromScheduleX', () => {
  it('moves an all-day event by dates only', () => {
    const d = Temporal.PlainDate.from('2026-12-20');
    const out = fromScheduleX(oneDay, { start: d, end: d });
    expect(out).toMatchObject({ allDay: true, start: '2026-12-20', end: '2026-12-21' });
    expect(out.tz).toBeUndefined();
  });

  it('keeps the event zone when dragged in another zone', () => {
    const start = Temporal.ZonedDateTime.from('2026-12-17T17:00[Europe/Berlin]');
    const out = fromScheduleX(nyTimed, { start, end: start.add({ hours: 1 }) });
    expect(out).toMatchObject({ start: '2026-12-17T11:00', end: '2026-12-17T12:00', tz: 'America/New_York' });
  });
});

describe('ids', () => {
  it('ids of two occurrences differ and use safe characters', () => {
    const a = idOf('uhC0k-group_id', root, '2027-01-04T09:00');
    const b = idOf('uhC0k-group_id', root, '2027-01-05T09:00');
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[a-zA-Z0-9_-]*$/);
    expect(idOf('g', root, '2027-01-04')).toMatch(/^[a-zA-Z0-9_-]*$/);
  });
});

describe('hasEnded', () => {
  const now = Temporal.Instant.from('2026-12-17T15:00:00Z');
  it('a timed event ended when its end in its own zone is before now', () => {
    expect(hasEnded({ v: 1, title: 'a', tags: [], start: '2026-12-17T09:00', end: '2026-12-17T09:30', tz: 'America/New_York' }, now)).toBe(true);
    expect(hasEnded({ v: 1, title: 'a', tags: [], start: '2026-12-17T09:00', end: '2026-12-17T10:30', tz: 'America/New_York' }, now)).toBe(false);
  });
  it('an all-day event ends at the end of its last day', () => {
    expect(hasEnded({ v: 1, title: 'a', tags: [], start: '2026-12-17', end: '2026-12-18', allDay: true }, now)).toBe(false);
    expect(hasEnded({ v: 1, title: 'a', tags: [], start: '2026-12-16', end: '2026-12-17', allDay: true }, now)).toBe(true);
  });
});
