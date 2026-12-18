import { describe, expect, it } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { bucketsFor, isValidZone, monthBuckets, toViewer, whenText, yourTime } from './time';
import type { EventContent } from './model';

const ev = (o: Partial<EventContent>): EventContent => ({ v: 1, title: 't', tags: [], start: '', end: '', ...o });

describe('isValidZone', () => {
  it('knows real and fake zones', () => {
    expect(isValidZone('America/New_York')).toBe(true);
    expect(isValidZone('Mars/Base')).toBe(false);
  });
});

describe('toViewer', () => {
  it('keeps the wall time of the event zone across daylight saving', () => {
    const late = toViewer(ev({ start: '2027-03-29T10:00', end: '2027-03-29T11:00', tz: 'America/New_York' }), 'Europe/Berlin');
    expect((late.start as Temporal.ZonedDateTime).toPlainTime().toString()).toBe('16:00:00');
    const mid = toViewer(ev({ start: '2027-03-20T10:00', end: '2027-03-20T11:00', tz: 'America/New_York' }), 'Europe/Berlin');
    expect((mid.start as Temporal.ZonedDateTime).toPlainTime().toString()).toBe('15:00:00');
  });

  it('leaves all-day dates as dates', () => {
    const r = toViewer(ev({ allDay: true, start: '2026-12-17', end: '2026-12-18' }), 'Asia/Tokyo');
    expect(r.start.toString()).toBe('2026-12-17');
  });
});

describe('bucketsFor', () => {
  it('uses UTC months', () => {
    expect(bucketsFor('event', ev({ start: '2026-12-31T22:00', end: '2027-01-01T02:00', tz: 'America/New_York' }))).toEqual(['event.2027-01']);
    expect(bucketsFor('event', ev({ start: '2026-12-31T22:00', end: '2027-01-01T02:00', tz: 'UTC' }))).toEqual(['event.2026-12', 'event.2027-01']);
  });

  it('covers every month an all-day event touches', () => {
    expect(bucketsFor('event', ev({ allDay: true, start: '2026-12-31', end: '2027-01-02' }))).toEqual(['event.2026-12', 'event.2027-01']);
  });

  it('does not count an end that falls exactly on a month start', () => {
    expect(bucketsFor('event', ev({ allDay: true, start: '2026-12-31', end: '2027-01-01' }))).toEqual(['event.2026-12']);
  });
});

describe('monthBuckets', () => {
  it('lists each month in a range', () => {
    expect(monthBuckets('event', Temporal.PlainDate.from('2026-12-28'), Temporal.PlainDate.from('2027-02-03'))).toEqual([
      'event.2026-12',
      'event.2027-01',
      'event.2027-02',
    ]);
  });
});

describe('yourTime', () => {
  const ny = (start: string, end: string) => ev({ start, end, tz: 'America/New_York' });
  it('is undefined for all-day events', () => {
    expect(yourTime(ev({ allDay: true, start: '2027-01-04', end: '2027-01-05' }), 'Europe/Berlin')).toBeUndefined();
  });
  it('is undefined in the same zone', () => {
    expect(yourTime(ny('2027-01-04T10:00', '2027-01-04T11:00'), 'America/New_York')).toBeUndefined();
  });
  it('gives the viewer time', () => {
    expect(yourTime(ny('2027-01-04T10:00', '2027-01-04T11:00'), 'Europe/Berlin')).toBe('16:00-17:00 your time');
  });
  it('puts the viewer date first when it differs', () => {
    expect(yourTime(ny('2027-01-04T20:00', '2027-01-04T21:00'), 'Europe/Berlin')).toBe('Tue 5 Jan 02:00-03:00 your time');
  });
});

describe('whenText', () => {
  it('names the day and the times of a timed event', () => {
    expect(whenText(ev({ start: '2027-01-04T09:00', end: '2027-01-04T10:30', tz: 'Europe/Berlin' }))).toBe('Mon 4 Jan, 09:00-10:30');
  });
  it('names both days of a timed event that ends on another day', () => {
    expect(whenText(ev({ start: '2027-01-04T22:00', end: '2027-01-05T01:00', tz: 'UTC' }))).toBe('Mon 4 Jan 22:00 - Tue 5 Jan 01:00');
  });
  it('names one day of an all-day event', () => {
    expect(whenText(ev({ allDay: true, start: '2027-01-04', end: '2027-01-05' }))).toBe('Mon 4 Jan, all day');
  });
  it('names the first and the last day of an all-day event of more days', () => {
    expect(whenText(ev({ allDay: true, start: '2027-01-04', end: '2027-01-07' }))).toBe('Mon 4 Jan - Wed 6 Jan, all day');
  });
});
