import 'temporal-polyfill/global';
import { describe, expect, it } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import ICAL from 'ical.js';
import { toIcs } from './export';
import type { EventContent } from '../event/model';

const now = Temporal.Instant.from('2027-02-01T12:30:00Z');
const timed: EventContent = {
  v: 1,
  title: 'Standup',
  tags: [],
  start: '2027-03-01T10:00',
  end: '2027-03-01T10:30',
  tz: 'Europe/Berlin',
  uid: 'abc-123',
};

const parse = (ics: string) => {
  const root = new ICAL.Component(ICAL.parse(ics));
  return root.getAllSubcomponents('vevent');
};

describe('toIcs', () => {
  it('writes a timed event with TZID', () => {
    const ics = toIcs([timed], now);
    expect(ics).toContain('DTSTART;TZID=Europe/Berlin:20270301T100000');
    expect(ics).toContain('DTEND;TZID=Europe/Berlin:20270301T103000');
  });

  it('writes summary, location, description, categories, uid and dtstamp', () => {
    const ics = toIcs(
      [{ ...timed, location: 'Room 1', description: 'Plan', tags: ['work', 'team'] }],
      now,
    );
    expect(ics).toContain('SUMMARY:Standup');
    expect(ics).toContain('LOCATION:Room 1');
    expect(ics).toContain('DESCRIPTION:Plan');
    expect(ics).toContain('CATEGORIES:work,team');
    expect(ics).toContain('UID:abc-123');
    expect(ics).toContain('DTSTAMP:20270201T123000Z');
  });

  it('writes an all-day event with an exclusive end date', () => {
    const ics = toIcs([{ ...timed, allDay: true, start: '2027-03-01', end: '2027-03-03', tz: undefined }], now);
    expect(ics).toContain('DTSTART;VALUE=DATE:20270301');
    expect(ics).toContain('DTEND;VALUE=DATE:20270303');
  });

  it('writes RRULE and one EXDATE per removed date', () => {
    const ics = toIcs(
      [{ ...timed, rrule: 'FREQ=WEEKLY;BYDAY=MO', exdates: ['2027-03-08T10:00', '2027-03-15T10:00'] }],
      now,
    );
    expect(ics).toContain('RRULE:FREQ=WEEKLY;BYDAY=MO');
    expect(ics).toContain('EXDATE;TZID=Europe/Berlin:20270308T100000');
    expect(ics).toContain('EXDATE;TZID=Europe/Berlin:20270315T100000');
  });

  it('writes all-day EXDATE as dates', () => {
    const ics = toIcs(
      [{ ...timed, allDay: true, start: '2027-03-01', end: '2027-03-02', tz: undefined, rrule: 'FREQ=DAILY', exdates: ['2027-03-02'] }],
      now,
    );
    expect(ics).toContain('EXDATE;VALUE=DATE:20270302');
  });

  it('gives an event without uid a new UUID', () => {
    const { uid, ...noUid } = timed;
    const ics = toIcs([noUid, noUid], now);
    const uids = parse(ics).map((v) => v.getFirstPropertyValue('uid') as string);
    expect(uids[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(uids[1]).not.toBe(uids[0]);
  });

  it('escapes text so ical.js parses the same values back', () => {
    const e = { ...timed, title: 'a, b; c', description: 'line1\nline2, x; y\\z', location: 'Hall; East, 2' };
    const [v] = parse(toIcs([e], now));
    expect(v.getFirstPropertyValue('summary')).toBe(e.title);
    expect(v.getFirstPropertyValue('description')).toBe(e.description);
    expect(v.getFirstPropertyValue('location')).toBe(e.location);
  });

  it('round-trips tags with commas as separate categories', () => {
    const [v] = parse(toIcs([{ ...timed, tags: ['a,b', 'c'] }], now));
    expect(v.getFirstProperty('categories')!.getValues()).toEqual(['a,b', 'c']);
  });

  describe('overrides', () => {
    const series: EventContent = {
      ...timed,
      rrule: 'FREQ=WEEKLY;BYDAY=MO',
      overrides: {
        '2027-03-08T10:00': { start: '2027-03-08T14:00', end: '2027-03-08T14:30' },
        '2027-03-15T10:00': { title: 'Retro', location: 'Lab' },
        '2027-03-22T10:00': { title: 'Gone' },
      },
      exdates: ['2027-03-22T10:00'],
    };

    it('writes a moved occurrence as a RECURRENCE-ID VEVENT', () => {
      const ics = toIcs([series], now);
      expect(ics).toContain('RECURRENCE-ID;TZID=Europe/Berlin:20270308T100000');
      const vs = parse(ics);
      const moved = vs.find((v) => v.getFirstPropertyValue('recurrence-id')?.toString().startsWith('2027-03-08'))!;
      expect(moved.getFirstPropertyValue('uid')).toBe('abc-123');
      expect(moved.getFirstProperty('dtstart')!.getFirstValue()!.toString()).toBe('2027-03-08T14:00:00');
      expect(moved.getFirstProperty('dtend')!.getFirstValue()!.toString()).toBe('2027-03-08T14:30:00');
      expect(moved.getFirstPropertyValue('summary')).toBe('Standup');
      expect(moved.getFirstProperty('rrule')).toBeNull();
    });

    it('writes a retitled occurrence with its own values', () => {
      const vs = parse(toIcs([series], now));
      const r = vs.find((v) => v.getFirstPropertyValue('recurrence-id')?.toString().startsWith('2027-03-15'))!;
      expect(r.getFirstPropertyValue('summary')).toBe('Retro');
      expect(r.getFirstPropertyValue('location')).toBe('Lab');
      expect(r.getFirstProperty('dtstart')!.getFirstValue()!.toString()).toBe('2027-03-15T10:00:00');
      expect(r.getFirstProperty('dtend')!.getFirstValue()!.toString()).toBe('2027-03-15T10:30:00');
    });

    it('skips overrides of removed dates', () => {
      expect(parse(toIcs([series], now))).toHaveLength(3);
    });

    it('writes all-day overrides with VALUE=DATE', () => {
      const ics = toIcs(
        [{ ...timed, allDay: true, start: '2027-03-01', end: '2027-03-02', tz: undefined, rrule: 'FREQ=DAILY', overrides: { '2027-03-03': { title: 'X' } } }],
        now,
      );
      expect(ics).toContain('RECURRENCE-ID;VALUE=DATE:20270303');
    });
  });

  it('skips an event that cannot be written and keeps the rest', () => {
    const ics = toIcs([{ ...timed, start: 'garbage' }, { ...timed, uid: 'ok-1' }], now);
    const events = parse(ics);
    expect(events).toHaveLength(1);
    expect(events[0].getFirstPropertyValue('uid')).toBe('ok-1');
  });

  it('skips a bad exdate and keeps the event', () => {
    const ics = toIcs([{ ...timed, rrule: 'FREQ=DAILY', exdates: ['nope', '2027-03-02T10:00'] }], now);
    const [vevent] = parse(ics);
    expect(vevent.getAllProperties('exdate')).toHaveLength(1);
  });
});
