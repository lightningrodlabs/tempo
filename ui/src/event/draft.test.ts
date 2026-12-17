import { describe, expect, it } from 'vitest';
import { newEvent, tagsFrom, toggleAllDay } from './draft';

const timed = { v: 1 as const, title: 'x', tags: [], start: '2026-12-17T10:00', end: '2026-12-17T11:00', tz: 'Europe/Berlin' };

describe('toggleAllDay', () => {
  it('turns a timed event into a one-day all-day event', () => {
    expect(toggleAllDay(timed, true)).toMatchObject({ allDay: true, start: '2026-12-17', end: '2026-12-18' });
    expect(toggleAllDay(timed, true).tz).toBeUndefined();
  });

  it('keeps a multi-day span', () => {
    const e = { ...timed, end: '2026-12-19T09:00' };
    expect(toggleAllDay(e, true)).toMatchObject({ start: '2026-12-17', end: '2026-12-20' });
  });

  it('turns an all-day event into 09:00 to 10:00 in the given zone', () => {
    const allDay = toggleAllDay(timed, true);
    expect(toggleAllDay(allDay, false, 'Asia/Tokyo')).toMatchObject({ start: '2026-12-17T09:00', end: '2026-12-17T10:00', tz: 'Asia/Tokyo' });
  });
});

describe('tagsFrom', () => {
  it('trims, drops empty and duplicate tags', () => {
    expect(tagsFrom(' release, standup ,,release,  ')).toEqual(['release', 'standup']);
  });
});

describe('newEvent', () => {
  it('makes a one-hour event at a time', () => {
    expect(newEvent({ dateTime: '2026-12-17T14:00', tz: 'UTC' })).toMatchObject({ start: '2026-12-17T14:00', end: '2026-12-17T15:00', tz: 'UTC', title: '' });
  });
  it('makes an all-day event on a date', () => {
    expect(newEvent({ date: '2026-12-17' })).toMatchObject({ allDay: true, start: '2026-12-17', end: '2026-12-18' });
  });
});
