import 'temporal-polyfill/global';
import { describe, expect, it } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { toIcs } from './export';
import { fromIcs, newOnly } from './import';
import type { EventContent } from '../event/model';

const now = Temporal.Instant.from('2027-02-01T12:30:00Z');
const wrap = (...v: string[]) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:x\r\n${v.join('\r\n')}\r\nEND:VCALENDAR\r\n`;
const vevent = (...lines: string[]) => `BEGIN:VEVENT\r\nUID:u1\r\nDTSTAMP:20270201T000000Z\r\n${lines.join('\r\n')}\r\nEND:VEVENT`;

describe('fromIcs', () => {
  it('reads back what toIcs wrote', () => {
    const series: EventContent = {
      v: 1, title: 'Standup', tags: ['work', 'team'], start: '2027-03-01T10:00', end: '2027-03-01T10:30',
      tz: 'Europe/Berlin', uid: 'a', rrule: 'FREQ=WEEKLY;BYDAY=MO', exdates: ['2027-03-08T10:00'],
      location: 'Room 1', description: 'Plan',
    };
    const { events, skipped } = fromIcs(toIcs([series], now), 'UTC');
    expect(skipped).toBe(0);
    expect(events).toEqual([series]);
  });

  it('reads back an all-day event', () => {
    const day: EventContent = { v: 1, title: 'Holiday', tags: [], allDay: true, start: '2027-03-01', end: '2027-03-02', uid: 'd' };
    expect(fromIcs(toIcs([day], now), 'UTC').events).toEqual([day]);
  });

  it('reads back overrides', () => {
    const series: EventContent = {
      v: 1, title: 'Standup', tags: [], start: '2027-03-01T10:00', end: '2027-03-01T10:30', tz: 'Europe/Berlin',
      uid: 'a', rrule: 'FREQ=DAILY;COUNT=3', location: 'Room 1',
      overrides: { '2027-03-02T10:00': { start: '2027-03-02T11:00', end: '2027-03-02T11:30', title: 'Late', location: null as any } },
    };
    const { events } = fromIcs(toIcs([series], now), 'UTC');
    expect(events).toHaveLength(1);
    expect(events[0].overrides).toEqual(series.overrides);
  });

  it('reads UTC as tz UTC and floating as the device zone', () => {
    const { events } = fromIcs(wrap(
      vevent('DTSTART:20270301T100000Z', 'DTEND:20270301T110000Z', 'SUMMARY:A'),
      vevent('DTSTART:20270301T100000', 'DTEND:20270301T110000', 'SUMMARY:B').replace('UID:u1', 'UID:u2'),
    ), 'Asia/Tokyo');
    expect(events[0]).toMatchObject({ tz: 'UTC', start: '2027-03-01T10:00', end: '2027-03-01T11:00' });
    expect(events[1]).toMatchObject({ tz: 'Asia/Tokyo', start: '2027-03-01T10:00' });
  });

  it('uses DURATION when there is no DTEND', () => {
    const { events } = fromIcs(wrap(vevent('DTSTART;TZID=Europe/Berlin:20270301T100000', 'DURATION:PT1H30M', 'SUMMARY:A')), 'UTC');
    expect(events[0].end).toBe('2027-03-01T11:30');
  });

  it('skips and counts unusable events', () => {
    const { events, skipped } = fromIcs(wrap(
      vevent('DTSTART;TZID=Nowhere/Land:20270301T100000', 'DTEND;TZID=Nowhere/Land:20270301T110000', 'SUMMARY:A'),
      vevent('SUMMARY:B'),
      vevent('DTSTART:20270301T100000Z', 'DTEND:20270301T110000Z', 'RRULE:FREQ=BOGUS', 'SUMMARY:C'),
      vevent('DTSTART:20270301T100000Z', 'DTEND:20270301T110000Z', 'SUMMARY:D'),
    ), 'UTC');
    expect(events.map((e) => e.title)).toEqual(['D']);
    expect(skipped).toBe(3);
  });

  it('skips an event whose DTSTART cannot be read and keeps the others', () => {
    const { events, skipped } = fromIcs(wrap(
      vevent('DTSTART:garbage', 'DTEND:20270301T110000Z', 'SUMMARY:Bad'),
      vevent('DTSTART:20270301T100000Z', 'DTEND:20270301T110000Z', 'SUMMARY:Good').replace('UID:u1', 'UID:u2'),
    ), 'UTC');
    expect(events.map((e) => e.title)).toEqual(['Good']);
    expect(skipped).toBe(1);
  });

  it('skips an event whose DTEND has an unknown zone', () => {
    const { events, skipped } = fromIcs(wrap(
      vevent('DTSTART:20270301T100000Z', 'DTEND;TZID=Nowhere/Land:20270301T110000', 'SUMMARY:A'),
    ), 'UTC');
    expect(events).toEqual([]);
    expect(skipped).toBe(1);
  });

  it('skips a series whose EXDATE has an unknown zone', () => {
    const { events, skipped } = fromIcs(wrap(
      vevent('DTSTART:20270301T100000Z', 'DTEND:20270301T110000Z', 'RRULE:FREQ=DAILY', 'EXDATE;TZID=Nowhere/Land:20270302T100000', 'SUMMARY:A'),
    ), 'UTC');
    expect(events).toEqual([]);
    expect(skipped).toBe(1);
  });

  it('drops a change without its series', () => {
    const { events, skipped } = fromIcs(wrap(
      vevent('DTSTART:20270302T100000Z', 'DTEND:20270302T110000Z', 'RECURRENCE-ID:20270302T100000Z', 'SUMMARY:X'),
    ), 'UTC');
    expect(events).toEqual([]);
    expect(skipped).toBe(0);
  });

  it('gives every event a uid', () => {
    const { events } = fromIcs(wrap(
      `BEGIN:VEVENT\r\nDTSTART:20270301T100000Z\r\nDTEND:20270301T110000Z\r\nSUMMARY:A\r\nEND:VEVENT`,
    ), 'UTC');
    expect(events[0].uid).toBeTruthy();
  });

  it('throws for text that is not iCalendar', () => {
    expect(() => fromIcs('hello', 'UTC')).toThrow('Not an iCalendar file');
  });
});

describe('newOnly', () => {
  it('drops events whose uid exists', () => {
    const a = { v: 1, title: 'a', tags: [], start: '', end: '', uid: 'x' } as EventContent;
    const b = { ...a, uid: 'y' };
    expect(newOnly([a, b], new Set(['x']))).toEqual([b]);
  });
});
