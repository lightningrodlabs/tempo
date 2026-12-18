import 'temporal-polyfill/global';
import { describe, expect, it } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { encodeHashToBase64 } from '@holochain/client';
import { makeItem } from '../store/fake';
import type { Item } from '../tempo/client';
import { eventSpan, findBuckets, findPeople, freeSlots, laneLabel, MAX_SLOTS, pickTime, place, personSpans, slotAt, slotLabel, watchedBuckets, type Span } from './free';

const key = (n: number) => new Uint8Array(39).fill(n);
const ann = key(2);
const bo = key(3);
const tz = 'UTC';
const at = (s: string, zone = tz) => Temporal.PlainDateTime.from(s).toZonedDateTime(zone).toInstant();
const ms = (s: string, zone = tz) => at(s, zone).epochMilliseconds;
const day = Temporal.PlainDate.from('2027-03-01');
const from = at('2027-03-01T00:00');
const to = at('2027-03-04T00:00');
const timed = { start: '2027-03-01T10:00', end: '2027-03-01T11:00', tz };

function event(root: number, creator: Uint8Array, content: object, people: Uint8Array[] = []): Item {
  const item = makeItem(root, 1, { v: 1, title: 'E', tags: [], ...timed, ...content });
  item.record.creator = creator;
  item.record.people = people;
  return item;
}

function rec(kind: 'busy' | 'block', root: number, creator: Uint8Array, content: object): Item {
  const item = makeItem(root, 1, { v: 1, ...timed, ...content });
  item.record.kind = kind;
  item.record.creator = creator;
  return item;
}

function answer(root: number, agent: Uint8Array, to: Item, status: string): Item {
  const item = makeItem(root, 5, { v: 1, event: encodeHashToBase64(to.root), status });
  item.record.kind = 'response';
  item.record.creator = agent;
  item.author = agent;
  return item;
}

const show = (spans: Span[]) =>
  spans.map((s) => [
    Temporal.Instant.fromEpochMilliseconds(s.start).toZonedDateTimeISO(tz).toPlainDateTime().toString({ smallestUnit: 'minute' }),
    Temporal.Instant.fromEpochMilliseconds(s.end).toZonedDateTimeISO(tz).toPlainDateTime().toString({ smallestUnit: 'minute' }),
    s.level,
  ]);

describe('personSpans', () => {
  it('an event that the person created is absolute, one without an answer is tentative, a declined one is absent', () => {
    const own = event(10, ann, { start: '2027-03-01T09:00', end: '2027-03-01T10:00' });
    const invited = event(11, bo, { start: '2027-03-01T11:00', end: '2027-03-01T12:00' }, [ann]);
    const all = event(12, bo, { start: '2027-03-01T13:00', end: '2027-03-01T14:00', everyone: true });
    const accepted = event(13, bo, { start: '2027-03-01T15:00', end: '2027-03-01T16:00' }, [ann]);
    const declined = event(14, bo, { start: '2027-03-01T17:00', end: '2027-03-01T18:00' }, [ann]);
    const notMine = event(15, bo, { start: '2027-03-01T18:00', end: '2027-03-01T19:00' }, [bo]);
    const items = [own, invited, all, accepted, declined, notMine, answer(20, ann, accepted, 'accepted'), answer(21, ann, declined, 'declined')];
    expect(show(personSpans(items, ann, from, to, tz))).toEqual([
      ['2027-03-01T09:00', '2027-03-01T10:00', 'absolute'],
      ['2027-03-01T11:00', '2027-03-01T12:00', 'tentative'],
      ['2027-03-01T13:00', '2027-03-01T14:00', 'tentative'],
      ['2027-03-01T15:00', '2027-03-01T16:00', 'absolute'],
    ]);
  });

  it('an all-day event does not count, an all-day block covers the local day', () => {
    const zone = 'Europe/Berlin';
    const items = [
      event(10, ann, { start: '2027-03-02', end: '2027-03-03', allDay: true, tz: undefined }),
      rec('block', 11, ann, { start: '2027-03-02', end: '2027-03-03', allDay: true, tz: undefined, level: 'absolute', category: 'Trip' }),
    ];
    const spans = personSpans(items, ann, at('2027-03-01T00:00', zone), at('2027-03-04T00:00', zone), zone);
    expect(spans).toEqual([{ start: ms('2027-03-02T00:00', zone), end: ms('2027-03-03T00:00', zone), level: 'absolute' }]);
  });

  it('busy records and blocks count with their level', () => {
    const items = [
      rec('busy', 10, ann, { start: '2027-03-01T09:00', end: '2027-03-01T10:00', level: 'tentative', source: 's' }),
      rec('block', 11, ann, { start: '2027-03-01T12:00', end: '2027-03-01T13:00', level: 'prefer-not', category: 'Gym' }),
      rec('block', 12, ann, { start: '2027-03-01T14:00', end: '2027-03-01T15:00', level: 'odd', category: 'X' }),
      rec('block', 13, bo, { start: '2027-03-01T16:00', end: '2027-03-01T17:00', level: 'absolute', category: 'Bo' }),
    ];
    expect(show(personSpans(items, ann, from, to, tz))).toEqual([
      ['2027-03-01T09:00', '2027-03-01T10:00', 'tentative'],
      ['2027-03-01T12:00', '2027-03-01T13:00', 'prefer-not'],
      ['2027-03-01T14:00', '2027-03-01T15:00', 'absolute'],
    ]);
  });

  it('the time outside working hours is prefer-not, and a person without working hours has none', () => {
    const hours = { start: '2027-03-01T09:00', end: '2027-03-01T17:00', level: 'prefer-not', category: 'working-hours', rrule: 'FREQ=DAILY' };
    const items = [rec('block', 10, ann, hours)];
    const r = [at('2027-03-01T00:00'), at('2027-03-02T00:00')] as const;
    expect(show(personSpans(items, ann, r[0], r[1], tz))).toEqual([
      ['2027-03-01T00:00', '2027-03-01T09:00', 'prefer-not'],
      ['2027-03-01T17:00', '2027-03-02T00:00', 'prefer-not'],
    ]);
    expect(personSpans(items, bo, r[0], r[1], tz)).toEqual([]);
    const copy = rec('busy', 11, bo, { ...hours, category: undefined, source: 's', outside: true });
    expect(show(personSpans([copy], bo, r[0], r[1], tz))).toEqual([
      ['2027-03-01T00:00', '2027-03-01T09:00', 'prefer-not'],
      ['2027-03-01T17:00', '2027-03-02T00:00', 'prefer-not'],
    ]);
  });

  it('the event in the form does not count against itself', () => {
    const own = event(10, ann, {});
    const gone = { ...event(11, ann, { start: '2027-03-01T12:00', end: '2027-03-01T13:00' }), deleted: true };
    expect(personSpans([own, gone], ann, from, to, tz, encodeHashToBase64(own.root))).toEqual([]);
    expect(personSpans([own, gone], ann, from, to, tz)).toHaveLength(1);
  });

  it('a repeating event gives one span for each occurrence, and a declined occurrence is absent', () => {
    const daily = event(10, bo, { rrule: 'FREQ=DAILY' }, [ann]);
    const no = answer(20, ann, daily, 'declined');
    (no.record as any).content = JSON.stringify({ v: 1, event: encodeHashToBase64(daily.root), status: 'declined', occurrence: '2027-03-02T10:00' });
    expect(show(personSpans([daily, no], ann, from, to, tz))).toEqual([
      ['2027-03-01T10:00', '2027-03-01T11:00', 'tentative'],
      ['2027-03-03T10:00', '2027-03-03T11:00', 'tentative'],
    ]);
  });
});

const span = (start: string, end: string, level: Span['level']): Span => ({ start: ms(start), end: ms(end), level });
const early = at('2027-01-01T00:00');
const times = (slots: { start: Temporal.Instant; end: Temporal.Instant }[]) =>
  slots.map((s) => `${s.start.toZonedDateTimeISO(tz).toPlainDateTime().toString({ smallestUnit: 'minute' })}/${s.end.toZonedDateTimeISO(tz).toPlainTime().toString({ smallestUnit: 'minute' })}`);

describe('freeSlots', () => {
  it('a slot that touches absolute time in any lane is dropped', () => {
    const lanes = [[], [span('2027-03-01T08:00', '2027-03-01T09:15', 'absolute')]];
    const slots = freeSlots(lanes, day, tz, 60, early);
    expect(times(slots).slice(0, 2)).toEqual(['2027-03-01T09:30/10:30', '2027-03-01T10:00/11:00']);
  });

  it('clear slots come before slots that touch tentative time', () => {
    const lanes = [
      [span('2027-03-01T08:00', '2027-03-01T19:00', 'tentative')],
      [span('2027-03-01T19:00', '2027-03-04T00:00', 'absolute'), span('2027-03-01T08:00', '2027-03-01T08:30', 'absolute')],
    ];
    const slots = freeSlots(lanes, day, tz, 60, early);
    expect(slots.every((s) => !s.clear)).toBe(true);
    const lanes2 = [[span('2027-03-01T08:00', '2027-03-01T09:00', 'tentative')], [span('2027-03-01T11:00', '2027-03-04T00:00', 'absolute')]];
    const slots2 = freeSlots(lanes2, day, tz, 60, early);
    expect(times(slots2)).toEqual([
      '2027-03-01T09:00/10:00',
      '2027-03-01T09:30/10:30',
      '2027-03-01T10:00/11:00',
      '2027-03-01T08:00/09:00',
      '2027-03-01T08:30/09:30',
    ]);
    expect(slots2.map((s) => s.clear)).toEqual([true, true, true, false, false]);
  });

  it('slots stay inside 08:00 to 20:00, start after now, and at most 6 come back', () => {
    const zone = 'America/New_York';
    const now = at('2027-03-01T18:10', zone);
    const slots = freeSlots([[]], day, zone, 60, now);
    expect(slots).toHaveLength(MAX_SLOTS);
    const wall = (i: Temporal.Instant) => i.toZonedDateTimeISO(zone).toPlainDateTime().toString({ smallestUnit: 'minute' });
    expect(slots.map((s) => `${wall(s.start)}/${wall(s.end)}`)).toEqual([
      '2027-03-01T18:30/2027-03-01T19:30',
      '2027-03-01T19:00/2027-03-01T20:00',
      '2027-03-02T08:00/2027-03-02T09:00',
      '2027-03-02T08:30/2027-03-02T09:30',
      '2027-03-02T09:00/2027-03-02T10:00',
      '2027-03-02T09:30/2027-03-02T10:30',
    ]);
  });

  it('a 90 minute event gets 90 minute slots', () => {
    const slots = freeSlots([[span('2027-03-01T08:00', '2027-03-01T18:00', 'absolute')]], day, tz, 90, early);
    expect(times(slots).slice(0, 3)).toEqual(['2027-03-01T18:00/19:30', '2027-03-01T18:30/20:00', '2027-03-02T08:00/09:30']);
  });
});

describe('findBuckets', () => {
  it('findBuckets names the months, the repeating buckets and one response bucket for each person', () => {
    const out = findBuckets(Temporal.PlainDate.from('2027-03-30'), Temporal.PlainDate.from('2027-04-01'), [ann, bo]);
    expect(out).toEqual([
      'event.2027-03', 'event.2027-04', 'event.repeating',
      'busy.2027-03', 'busy.2027-04', 'busy.repeating',
      'block.2027-03', 'block.2027-04', 'block.repeating',
      `response.${encodeHashToBase64(ann)}`, `response.${encodeHashToBase64(bo)}`,
    ]);
  });
});

describe('lane helpers', () => {
  it('findPeople puts the viewer first, without repeats, and takes every member with everyone', () => {
    const me = key(1);
    expect(findPeople(me, [ann, me, ann], false, [bo])).toEqual([me, ann]);
    expect(findPeople(me, [ann], true, [bo, me, ann])).toEqual([me, bo, ann]);
  });

  it('place gives the position in percent of 08:00 to 20:00, clipped, or nothing outside', () => {
    expect(place(ms('2027-03-01T11:00'), ms('2027-03-01T14:00'), day, tz)).toEqual({ left: 25, width: 25 });
    expect(place(ms('2027-03-01T06:00'), ms('2027-03-01T09:12'), day, tz)).toEqual({ left: 0, width: 10 });
    expect(place(ms('2027-03-01T20:00'), ms('2027-03-01T21:00'), day, tz)).toBeUndefined();
  });

  it('slotAt snaps a position to 15 minutes and keeps the event inside 08:00 to 20:00', () => {
    const at = (f: number) => slotAt(day, tz, 60, f);
    expect(at(0.25).start.epochMilliseconds).toBe(ms('2027-03-01T11:00'));
    expect(at(0.25).end.epochMilliseconds).toBe(ms('2027-03-01T12:00'));
    expect(at(0.2535).start.epochMilliseconds).toBe(ms('2027-03-01T11:00'));
    expect(at(0.27).start.epochMilliseconds).toBe(ms('2027-03-01T11:15'));
    expect(at(-0.5).start.epochMilliseconds).toBe(ms('2027-03-01T08:00'));
    expect(at(0.99).end.epochMilliseconds).toBe(ms('2027-03-01T20:00'));
  });

  it('pickTime gives the wall times of a slot in the zone of the event', () => {
    const slot = { start: at('2027-03-01T14:00'), end: at('2027-03-01T15:30'), clear: true };
    expect(pickTime(slot, 'Europe/Berlin')).toEqual({ start: '2027-03-01T15:00', end: '2027-03-01T16:30' });
  });

  it('slotLabel gives the day and the time in the zone', () => {
    const slot = { start: at('2027-03-01T14:00'), end: at('2027-03-01T15:30'), clear: true };
    expect(slotLabel(slot, tz)).toBe('Mon 1 Mar, 14:00-15:30');
  });
});

describe('form helpers', () => {
  it('laneLabel marks the viewer and names an unknown person', () => {
    expect(laneLabel('Ann', true)).toBe('Ann (you)');
    expect(laneLabel(undefined, true)).toBe('You');
    expect(laneLabel(undefined, false)).toBe('Unknown');
  });

  it('eventSpan gives the length in minutes, and nothing for an all-day event', () => {
    const e = { v: 1 as const, title: '', tags: [], start: '2027-03-01T10:00', end: '2027-03-01T11:30', tz };
    expect(eventSpan(e)?.minutes).toBe(90);
    expect(eventSpan({ ...e, allDay: true, start: '2027-03-01', end: '2027-03-02' })).toBeUndefined();
  });

  it('watchedBuckets covers the shown day and the three slot days, with a margin', () => {
    const out = watchedBuckets(Temporal.PlainDate.from('2027-05-02'), Temporal.PlainDate.from('2027-04-28'), []);
    expect(out.filter((b) => b.startsWith('event.'))).toEqual(['event.2027-04', 'event.2027-05', 'event.repeating']);
  });
});
