import 'temporal-polyfill/global';
import { describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { Temporal } from 'temporal-polyfill';
import { encodeHashToBase64 } from '@holochain/client';
import { CalendarStore } from './calendar-store';
import { GroupStore } from './group-store';
import { FakeTempo, makeItem } from './fake';

const ev = (title: string) => ({ v: 1, title, tags: [], start: '2026-12-17T10:00', end: '2026-12-17T11:00', tz: 'UTC' });

function group(id: string) {
  const fake = new FakeTempo();
  return { fake, g: new GroupStore({ id, name: id, color: '#000' }, fake.asClient(), { members: async () => [], nickname: async () => undefined }) };
}

describe('CalendarStore', () => {
  it('merges two groups and skips deleted and undecodable items', () => {
    const a = group('a');
    const b = group('b');
    a.g.merge([makeItem(1, 1, ev('A')), makeItem(2, 1, ev('gone'), true)]);
    b.g.merge([makeItem(3, 1, ev('B')), makeItem(4, 1, { v: 9 })]);
    const cal = new CalendarStore([a.g, b.g], 'UTC');
    const events = get(cal.events);
    expect(events.map((e) => [e.groupId, e.event.title]).sort()).toEqual([
      ['a', 'A'],
      ['b', 'B'],
    ]);
  });

  it('watch reads the range buckets on refresh in each group', async () => {
    const a = group('a');
    const b = group('b');
    const cal = new CalendarStore([a.g, b.g], 'UTC');
    const stop = cal.watch();
    await cal.setRange(Temporal.PlainDate.from('2026-11-30'), Temporal.PlainDate.from('2027-01-04'));
    expect(a.fake.bucketReads.slice(0, 4)).toEqual(['event.2026-11', 'event.2026-12', 'event.2027-01', 'event.repeating']);
    expect(b.fake.bucketReads.length).toBe(5);
    expect(cal.group('b')).toBe(b.g);
    stop();
  });
});

describe('CalendarStore repeating events', () => {
  const daily = { ...ev('Standup'), start: '2026-12-15T10:00', end: '2026-12-15T10:15', rrule: 'FREQ=DAILY' };

  it('setRange loads the repeating bucket', async () => {
    const a = group('a');
    const cal = new CalendarStore([a.g], 'UTC');
    cal.watch();
    await cal.setRange(Temporal.PlainDate.from('2026-12-16'), Temporal.PlainDate.from('2026-12-18'));
    expect(a.fake.bucketReads).toContain('event.repeating');
  });

  it('a daily event shows once per day in the range', async () => {
    const a = group('a');
    a.g.merge([makeItem(1, 1, daily)]);
    const cal = new CalendarStore([a.g], 'UTC');
    cal.watch();
    await cal.setRange(Temporal.PlainDate.from('2026-12-17'), Temporal.PlainDate.from('2026-12-19'));
    const shown = get(cal.events);
    // The range grows by one day each side: Dec 16 to Dec 20.
    expect(shown.map((e) => e.occurrence)).toEqual([
      '2026-12-16T10:00', '2026-12-17T10:00', '2026-12-18T10:00', '2026-12-19T10:00', '2026-12-20T10:00',
    ]);
    expect(shown[1].event.start).toBe('2026-12-17T10:00');
    expect(shown[1].series.rrule).toBe('FREQ=DAILY');
  });

  it('a bad rrule shows one occurrence', async () => {
    const a = group('a');
    a.g.merge([makeItem(1, 1, { ...daily, start: '2026-12-17T10:00', end: '2026-12-17T10:15', rrule: 'FREQ=NOPE' })]);
    const cal = new CalendarStore([a.g], 'UTC');
    cal.watch();
    await cal.setRange(Temporal.PlainDate.from('2026-12-17'), Temporal.PlainDate.from('2026-12-19'));
    expect(get(cal.events).length).toBe(1);
  });
});

describe('CalendarStore answers', () => {
  it('an event I declined carries myStatus declined', async () => {
    const a = group('a');
    const event = makeItem(1, 1, ev('Review'));
    a.g.merge([event]);
    await a.g.respond(event, 'declined');
    const cal = new CalendarStore([a.g], 'UTC');
    cal.watch();
    await cal.setRange(Temporal.PlainDate.from('2026-12-16'), Temporal.PlainDate.from('2026-12-18'));
    const shown = get(cal.events);
    expect(shown.length).toBe(1);
    expect(shown[0].myStatus).toBe('declined');
    expect(a.fake.bucketReads).toContain(`response.${encodeHashToBase64(a.fake.myPubKey)}`);
  });
});

describe('CalendarStore invitations', () => {
  it('marks events where I am a participant and not the organizer', async () => {
    const a = group('a');
    const me = a.fake.myPubKey;
    const invitedItem = makeItem(5, 1, ev('Invited'));
    invitedItem.record.people = [me];
    const everyone = makeItem(2, 1, { ...ev('Everyone'), everyone: true });
    const other = makeItem(3, 1, ev('Not me'));
    const mine = makeItem(4, 1, { ...ev('Mine'), everyone: true });
    mine.record.creator = me;
    a.g.merge([invitedItem, everyone, other, mine]);
    const cal = new CalendarStore([a.g], 'UTC');
    cal.watch();
    await cal.setRange(Temporal.PlainDate.from('2026-12-16'), Temporal.PlainDate.from('2026-12-18'));
    const invited = Object.fromEntries(get(cal.events).map((ci) => [ci.event.title, ci.invited]));
    expect(invited).toEqual({ Invited: true, Everyone: true, 'Not me': false, Mine: false });
  });
});

describe('CalendarStore range at month edges', () => {
  it('also reads the next UTC month for a range that ends on the last day of a month', async () => {
    const a = group('a');
    const cal = new CalendarStore([a.g], 'America/New_York');
    cal.watch();
    await cal.setRange(Temporal.PlainDate.from('2027-01-25'), Temporal.PlainDate.from('2027-01-31'));
    expect(a.fake.bucketReads.slice(0, 3)).toEqual(['event.2027-01', 'event.2027-02', 'event.repeating']);
  });

  it('also reads the previous UTC month for a range that starts on the first day of a month', async () => {
    const a = group('a');
    const cal = new CalendarStore([a.g], 'Europe/Berlin');
    cal.watch();
    await cal.setRange(Temporal.PlainDate.from('2027-03-01'), Temporal.PlainDate.from('2027-03-07'));
    expect(a.fake.bucketReads.slice(0, 3)).toEqual(['event.2027-02', 'event.2027-03', 'event.repeating']);
  });
});
