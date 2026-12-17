import 'temporal-polyfill/global';
import { describe, expect, it } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import type { EventContent } from './model';
import { occurrences } from './repeat';
import { planDelete, planEdit } from './scope';

const series: EventContent = {
  v: 1, title: 'Standup', tags: ['team'], location: 'Room 1',
  start: '2027-01-04T09:00', end: '2027-01-04T09:15', tz: 'Europe/Berlin', rrule: 'FREQ=DAILY;COUNT=5',
};
const key = (n: number) => `2027-01-0${3 + n}T09:00`;
/** The occurrence at key n, as the calendar hands it over. */
const occ = (s: EventContent, n: number) =>
  occurrences(s, Temporal.Instant.from('2027-01-01T00:00Z'), Temporal.Instant.from('2027-02-01T00:00Z')).find(
    (o) => o.key === key(n),
  )!.event;
const later = (e: EventContent) => ({ ...e, start: e.start.replace('09:00', '10:00'), end: e.end.replace('09:15', '10:15') });

describe('planEdit', () => {
  it('this adds an override', () => {
    const plan = planEdit(series, key(2), 'this', later(occ(series, 2)));
    expect(plan.update!.overrides![key(2)]).toEqual({ start: '2027-01-05T10:00', end: '2027-01-05T10:15' });
    expect(plan.create).toBeUndefined();
    expect(plan.update!.start).toBe(series.start);
  });

  it('this records a cleared field as null, and the occurrence drops it', () => {
    const { location, ...next } = occ(series, 2);
    const plan = planEdit(series, key(2), 'this', next as EventContent);
    expect(plan.update!.overrides![key(2)]).toEqual({ location: null });
    expect(occ(plan.update!, 2)).not.toHaveProperty('location');
  });

  it('this with no change removes the override', () => {
    const withOverride = { ...series, overrides: { [key(2)]: { title: 'Old' } } };
    const plan = planEdit(withOverride, key(2), 'this', { ...occ(withOverride, 2), title: 'Standup' });
    expect(plan.update!.overrides ?? {}).not.toHaveProperty(key(2));
  });

  it('all shifts the series', () => {
    const s = { ...series, exdates: [key(4)], overrides: { [key(3)]: { title: 'x' } } };
    const plan = planEdit(s, key(2), 'all', later(occ(s, 2)));
    expect(plan.update).toMatchObject({ start: '2027-01-04T10:00', end: '2027-01-04T10:15', rrule: series.rrule });
    expect(plan.update!.exdates).toEqual(['2027-01-07T10:00']);
    expect(Object.keys(plan.update!.overrides!)).toEqual(['2027-01-06T10:00']);
    expect(plan.create).toBeUndefined();
  });

  it('all takes the other fields from the occurrence', () => {
    const plan = planEdit(series, key(2), 'all', { ...occ(series, 2), title: 'Daily' });
    expect(plan.update).toMatchObject({ title: 'Daily', start: series.start, rrule: series.rrule });
  });

  it('following splits the series', () => {
    const plan = planEdit(series, key(3), 'following', { ...occ(series, 3), title: 'New' });
    expect(plan.update!.rrule).toContain('UNTIL=');
    expect(plan.update!.rrule).not.toContain('COUNT');
    expect(plan.update!.title).toBe('Standup');
    expect(plan.create).toMatchObject({ start: key(3), title: 'New' });
    expect(plan.create!.rrule).toContain('COUNT=3');
  });

  it('following on the first occurrence acts like all', () => {
    const plan = planEdit(series, key(1), 'following', { ...occ(series, 1), title: 'New' });
    expect(plan.create).toBeUndefined();
    expect(plan.update).toMatchObject({ title: 'New', start: series.start, rrule: series.rrule });
  });

  it('following carries later overrides and exdates', () => {
    const s = { ...series, exdates: [key(2), key(5)], overrides: { [key(2)]: { title: 'a' }, [key(4)]: { title: 'b' } } };
    const plan = planEdit(s, key(3), 'following', occ(s, 3));
    expect(plan.update!.overrides).toEqual({ [key(2)]: { title: 'a' } });
    expect(plan.update!.exdates).toEqual([key(2)]);
    expect(plan.create!.overrides).toEqual({ [key(4)]: { title: 'b' } });
    expect(plan.create!.exdates).toEqual([key(5)]);
  });

  it('following that moves the time shifts the carried keys', () => {
    const s = { ...series, overrides: { [key(4)]: { title: 'b' } } };
    const plan = planEdit(s, key(3), 'following', later(occ(s, 3)));
    expect(plan.create).toMatchObject({ start: '2027-01-06T10:00' });
    expect(Object.keys(plan.create!.overrides!)).toEqual(['2027-01-07T10:00']);
  });

  it('following keeps a rule the person changed', () => {
    const plan = planEdit(series, key(3), 'following', { ...occ(series, 3), rrule: 'FREQ=WEEKLY' });
    expect(plan.create!.rrule).toBe('FREQ=WEEKLY');
  });
});

describe('planDelete', () => {
  it('this adds an exdate and drops its override', () => {
    const s = { ...series, overrides: { [key(2)]: { title: 'x' } } };
    const plan = planDelete(s, key(2), 'this');
    expect(plan.update!.exdates).toEqual([key(2)]);
    expect(plan.update!.overrides ?? {}).not.toHaveProperty(key(2));
  });

  it('following ends the series before the occurrence', () => {
    const plan = planDelete(series, key(3), 'following');
    expect(plan.update!.rrule).toContain('UNTIL=');
    expect(plan.create).toBeUndefined();
    expect(plan.remove).toBeUndefined();
  });

  it('following on the first occurrence removes the series', () => {
    expect(planDelete(series, key(1), 'following')).toEqual({ remove: true });
  });

  it('all removes the series', () => {
    expect(planDelete(series, key(3), 'all')).toEqual({ remove: true });
  });
});

describe('review fixes', () => {
  const weekly: EventContent = {
    v: 1, title: 'Sync', tags: [], start: '2027-01-04T10:00', end: '2027-01-04T11:00', tz: 'UTC',
    rrule: 'FREQ=WEEKLY;BYDAY=MO', exdates: ['2027-01-18T10:00'],
  };
  const keysOf = (e: EventContent) =>
    occurrences(e, Temporal.Instant.from('2027-01-01T00:00Z'), Temporal.Instant.from('2027-02-01T00:00Z')).map((o) => o.key);
  const toTuesday = (e: EventContent, k: string) => {
    const o = occurrences(e, Temporal.Instant.from('2027-01-01T00:00Z'), Temporal.Instant.from('2027-02-01T00:00Z')).find((x) => x.key === k)!.event;
    const d = Temporal.PlainDateTime.from(o.start).add({ days: 1 });
    return { ...o, start: d.toString({ smallestUnit: 'minute' }), end: d.add({ hours: 1 }).toString({ smallestUnit: 'minute' }) };
  };

  it('all moves a weekly series to the new weekday and keeps its exdate', () => {
    const plan = planEdit(weekly, '2027-01-11T10:00', 'all', toTuesday(weekly, '2027-01-11T10:00'));
    expect(plan.update!.rrule).toBe('FREQ=WEEKLY;BYDAY=TU');
    expect(keysOf(plan.update!)).toEqual(['2027-01-05T10:00', '2027-01-12T10:00', '2027-01-26T10:00']);
  });

  it('following moves the new series to the new weekday', () => {
    const plan = planEdit(weekly, '2027-01-11T10:00', 'following', toTuesday(weekly, '2027-01-11T10:00'));
    expect(plan.create!.rrule).toBe('FREQ=WEEKLY;BYDAY=TU');
    expect(keysOf(plan.create!)).toEqual(['2027-01-12T10:00', '2027-01-26T10:00']);
  });

  it('a monthly day moves with the occurrence', () => {
    const monthly = { ...weekly, rrule: 'FREQ=MONTHLY;BYMONTHDAY=4', exdates: [] };
    const plan = planEdit(monthly, '2027-01-04T10:00', 'all', toTuesday(monthly, '2027-01-04T10:00'));
    expect(plan.update!.rrule).toBe('FREQ=MONTHLY;BYMONTHDAY=5');
  });

  it('all from a moved occurrence shifts only by the new move, and keeps the series fields', () => {
    const daily = { ...series, overrides: { [key(2)]: { title: 'Special', start: '2027-01-05T15:00', end: '2027-01-05T15:15' } } };
    const plan = planEdit(daily, key(2), 'all', { ...occ(daily, 2), location: 'Room 2' });
    expect(plan.update).toMatchObject({ start: series.start, title: 'Standup', location: 'Room 2' });
  });

  it('switching to all day keeps the exdates and overrides', () => {
    const s = { ...series, exdates: [key(3)], overrides: { [key(4)]: { title: 'b' } } };
    const o = occ(s, 2);
    const plan = planEdit(s, key(2), 'all', { ...o, allDay: true, tz: undefined, start: '2027-01-05', end: '2027-01-06' });
    expect(plan.update!.exdates).toEqual(['2027-01-06']);
    expect(Object.keys(plan.update!.overrides!)).toEqual(['2027-01-07']);
    expect(plan.update).toMatchObject({ allDay: true, start: '2027-01-04', end: '2027-01-05' });
  });
});
