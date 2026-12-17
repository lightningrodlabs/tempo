import 'temporal-polyfill/global';
import { describe, expect, it } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import type { EventContent } from './model';
import { countBefore, isRepeating, occurrences, untilBefore } from './repeat';

const at = (s: string) => Temporal.Instant.from(s);
const laDay = (d: string) => Temporal.PlainDate.from(d).toZonedDateTime('America/Los_Angeles').toInstant();

const weekly: EventContent = {
  v: 1, title: 'Sync', tags: [], start: '2027-03-22T10:00', end: '2027-03-22T11:00', tz: 'Europe/Berlin', rrule: 'FREQ=WEEKLY',
};
const daily: EventContent = {
  v: 1, title: 'Standup', tags: [], start: '2027-01-04T09:00', end: '2027-01-04T09:15', tz: 'Europe/Berlin', rrule: 'FREQ=DAILY;COUNT=3',
};
const allDayWeekly: EventContent = {
  v: 1, title: 'Offsite', tags: [], allDay: true, start: '2027-01-04', end: '2027-01-05', rrule: 'FREQ=WEEKLY;COUNT=2',
};
const keys = (e: EventContent, from: Temporal.Instant, to: Temporal.Instant) => occurrences(e, from, to).map((o) => o.key);
const wide = [at('2027-01-01T00:00Z'), at('2027-12-31T00:00Z')] as const;

describe('occurrences', () => {
  it('weekly keeps wall time across DST', () => {
    const occ = occurrences(weekly, at('2027-03-20T00:00Z'), at('2027-04-10T00:00Z'));
    expect(occ.map((o) => o.key)).toEqual(['2027-03-22T10:00', '2027-03-29T10:00', '2027-04-05T10:00']);
    for (const o of occ) {
      expect(o.event.start.slice(10)).toBe('T10:00');
      expect(o.event.end.slice(10)).toBe('T11:00');
      expect(o.event.rrule).toBeUndefined();
    }
  });

  it('exdates remove an occurrence', () => {
    expect(keys({ ...daily, exdates: ['2027-01-05T09:00'] }, ...wide)).toEqual(['2027-01-04T09:00', '2027-01-06T09:00']);
  });

  it('overrides change one occurrence', () => {
    const e = { ...daily, overrides: { '2027-01-05T09:00': { title: 'Moved', start: '2027-01-05T15:00', end: '2027-01-05T16:00' } } };
    const second = occurrences(e, ...wide)[1];
    expect(second.key).toBe('2027-01-05T09:00');
    expect(second.event).toMatchObject({ title: 'Moved', start: '2027-01-05T15:00', end: '2027-01-05T16:00' });
    expect(second.event.overrides).toBeUndefined();
  });

  it('a bad rrule gives the first occurrence only', () => {
    const occ = occurrences({ ...daily, rrule: 'FREQ=NOPE' }, ...wide);
    expect(occ.map((o) => o.key)).toEqual([daily.start]);
  });

  it('a non-repeating event outside the window gives nothing', () => {
    const { rrule, ...once } = daily;
    expect(occurrences(once, at('2027-02-01T00:00Z'), at('2027-03-01T00:00Z'))).toEqual([]);
    expect(keys(once, ...wide)).toEqual([once.start]);
  });

  it('includes an occurrence that started before the window and still runs', () => {
    expect(keys(weekly, at('2027-03-22T09:30Z'), at('2027-03-22T09:45Z'))).toEqual(['2027-03-22T10:00']);
  });

  it('all-day repeat keeps its dates', () => {
    const occ = occurrences(allDayWeekly, laDay('2027-01-01'), laDay('2027-01-20'));
    expect(occ.map((o) => o.key)).toEqual(['2027-01-04', '2027-01-11']);
    expect(occ[1].event).toMatchObject({ start: '2027-01-11', end: '2027-01-12', allDay: true });
  });
});

describe('series helpers', () => {
  it('isRepeating', () => {
    expect(isRepeating(weekly)).toBe(true);
    expect(isRepeating({ ...weekly, rrule: '' })).toBe(false);
    expect(isRepeating({ ...weekly, rrule: undefined })).toBe(false);
  });

  it('untilBefore stops before the occurrence', () => {
    const rule = untilBefore(weekly, '2027-03-29T10:00');
    expect(rule).toContain('UNTIL=20270329T075959Z');
    expect(keys({ ...weekly, rrule: rule }, ...wide)).toEqual(['2027-03-22T10:00']);
  });

  it('untilBefore drops COUNT', () => {
    const rule = untilBefore(daily, '2027-01-06T09:00');
    expect(rule).not.toContain('COUNT');
    expect(keys({ ...daily, rrule: rule }, ...wide)).toEqual(['2027-01-04T09:00', '2027-01-05T09:00']);
  });

  it('untilBefore of an all-day series uses the date before', () => {
    expect(untilBefore(allDayWeekly, '2027-01-11')).toContain('UNTIL=20270110');
    expect(untilBefore(allDayWeekly, '2027-01-11')).not.toContain('UNTIL=20270110T');
  });

  it('countBefore counts earlier occurrences', () => {
    expect(countBefore(daily, '2027-01-06T09:00')).toBe(2);
    expect(countBefore(daily, '2027-01-04T09:00')).toBe(0);
  });
});
