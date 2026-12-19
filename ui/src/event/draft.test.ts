import { describe, expect, it } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { addTags, duplicateOf, externalFrom, externalText, newEvent, newEventDraft, remindersFrom, remindersText, tagsFrom, toggleAllDay } from './draft';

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

describe('external people', () => {
  it('externalFrom reads names and contacts', () => {
    expect(externalFrom('Ann Lee <ann@example.org>\n\n  Bob  \nCy <+1 555 0100>')).toEqual([
      { name: 'Ann Lee', contact: 'ann@example.org' },
      { name: 'Bob', contact: '' },
      { name: 'Cy', contact: '+1 555 0100' },
    ]);
  });

  it('externalText round-trips', () => {
    const list = [{ name: 'Ann', contact: 'ann@example.org' }, { name: 'Bob', contact: '' }];
    expect(externalFrom(externalText(list))).toEqual(list);
  });
});

describe('reminders', () => {
  it('remindersFrom drops bad values', () => {
    expect(remindersFrom('10, x, -5, 10, 60')).toEqual([10, 60]);
    expect(remindersFrom('1.5, 40321, 0')).toEqual([0]);
  });

  it('remindersText round-trips', () => {
    expect(remindersFrom(remindersText([5, 30]))).toEqual([5, 30]);
  });
});

describe('duplicateOf', () => {
  it('a duplicate has none of the identity fields, so it gets a new uid', () => {
    const e = { ...timed, uid: 'u1', replaces: 'r1', answerRoots: ['a1'], splitFrom: 's1' };
    const d = duplicateOf(e);
    expect(d).toEqual(timed);
    expect('uid' in d || 'replaces' in d || 'answerRoots' in d || 'splitFrom' in d).toBe(false);
    expect(e.uid).toBe('u1');
  });
});

describe('addTags', () => {
  it('adds new tags and keeps the first copy', () => {
    expect(addTags(['a'], ' b, a ,c')).toEqual(['a', 'b', 'c']);
  });
  it('ignores empty text', () => {
    expect(addTags(['a'], ' , ')).toEqual(['a']);
  });
});

describe('newEventDraft', () => {
  const at = (iso: string) => Temporal.Instant.from(iso);

  it('starts a new event at the next full hour in the zone', () => {
    expect(newEventDraft('Europe/Berlin', at('2027-03-01T09:05:00Z'))).toMatchObject({
      title: '', start: '2027-03-01T11:00', end: '2027-03-01T12:00', tz: 'Europe/Berlin',
    });
  });

  it('keeps a time exactly on the hour', () => {
    expect(newEventDraft('UTC', at('2027-03-01T10:00:00Z'))).toMatchObject({ start: '2027-03-01T10:00', end: '2027-03-01T11:00' });
  });

  it('rolls past midnight', () => {
    expect(newEventDraft('UTC', at('2027-03-01T23:30:00Z'))).toMatchObject({ start: '2027-03-02T00:00', end: '2027-03-02T01:00' });
  });
});
