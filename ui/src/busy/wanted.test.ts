import { describe, expect, it } from 'vitest';
import { encodeHashToBase64 } from '@holochain/client';
import { Temporal } from 'temporal-polyfill';
import { makeItem } from '../store/fake';
import type { Item } from '../tempo/client';
import { HORIZON_DAYS, reconcile, sourceId, wantedBusy, type Source } from './wanted';
import type { BusyContent } from './model';

const me = new Uint8Array(39).fill(1);
const other = new Uint8Array(39).fill(2);
const today = Temporal.PlainDate.from('2027-03-01');
const tz = 'Europe/Berlin';

function record(root: number, kind: string, content: object, creator: Uint8Array, people: Uint8Array[] = [], timestamp = 1): Item {
  const item = makeItem(root, timestamp, content);
  return { ...item, author: creator, record: { ...item.record, kind, creator, people } };
}
const event = (root: number, fields: object, creator = me, people: Uint8Array[] = []) =>
  record(root, 'event', { v: 1, title: 'T', tags: [], start: '2027-03-02T10:00', end: '2027-03-02T11:00', tz, ...fields }, creator, people);
const answer = (root: number, eventItem: Item, status: string, occurrence?: string, timestamp = 5) =>
  record(root, 'response', { v: 1, event: encodeHashToBase64(eventItem.root), status, ...(occurrence ? { occurrence } : {}) }, me, [], timestamp);
const source = (items: Item[]): Source => ({ groupId: 'g1', groupName: 'Choir', items });
const run = (items: Item[], showGroup = false) => wantedBusy([source(items)], me, today, tz, showGroup);

describe('wantedBusy', () => {
  it('copies an event I created as absolute, and an event without my answer as tentative', () => {
    const mine = event(10, {});
    const invited = event(11, { start: '2027-03-03T10:00', end: '2027-03-03T11:00' }, other, [me]);
    const everyone = event(12, { start: '2027-03-04T10:00', end: '2027-03-04T11:00', everyone: true }, other);
    const accepted = event(13, { start: '2027-03-05T10:00', end: '2027-03-05T11:00' }, other, [me]);
    const out = run([mine, invited, everyone, accepted, answer(50, accepted, 'accepted')]);
    const root = (i: Item) => `g1|${encodeHashToBase64(i.root)}|`;
    expect(out).toEqual([
      { key: root(mine), content: { v: 1, level: 'absolute', start: '2027-03-02T10:00', end: '2027-03-02T11:00', tz } },
      { key: root(invited), content: { v: 1, level: 'tentative', start: '2027-03-03T10:00', end: '2027-03-03T11:00', tz } },
      { key: root(everyone), content: { v: 1, level: 'tentative', start: '2027-03-04T10:00', end: '2027-03-04T11:00', tz } },
      { key: root(accepted), content: { v: 1, level: 'absolute', start: '2027-03-05T10:00', end: '2027-03-05T11:00', tz } },
    ]);
  });

  it('skips a declined event, an all-day event, a past event and an event of other people', () => {
    const declined = event(10, {}, other, [me]);
    const allDay = event(11, { start: '2027-03-02', end: '2027-03-03', allDay: true, tz: undefined });
    const past = event(12, { start: '2027-02-27T10:00', end: '2027-02-27T11:00' });
    const later = event(13, { start: '2027-06-10T10:00', end: '2027-06-10T11:00' });
    const others = event(14, {}, other, []);
    const deleted = { ...event(15, {}), deleted: true };
    expect(run([declined, answer(50, declined, 'declined'), allDay, past, later, others, deleted])).toEqual([]);
    expect(HORIZON_DAYS).toBe(90);
  });

  it('copies a repeating event once, with its rule', () => {
    const weekly = event(10, { start: '2027-02-01T10:00', end: '2027-02-01T11:00', rrule: 'FREQ=WEEKLY', exdates: ['2027-02-08T10:00'] }, other, [me]);
    const out = run([weekly, answer(50, weekly, 'maybe')]);
    expect(out).toEqual([
      {
        key: `g1|${encodeHashToBase64(weekly.root)}|`,
        content: { v: 1, level: 'tentative', start: '2027-02-01T10:00', end: '2027-02-01T11:00', tz, rrule: 'FREQ=WEEKLY', exdates: ['2027-02-08T10:00'] },
      },
    ]);
    // A declined series gives nothing.
    expect(run([weekly, answer(51, weekly, 'declined')])).toEqual([]);
  });

  it('a declined occurrence becomes an exdate', () => {
    const weekly = event(10, { start: '2027-03-01T10:00', end: '2027-03-01T11:00', rrule: 'FREQ=WEEKLY' }, other, [me]);
    const out = run([weekly, answer(50, weekly, 'accepted'), answer(51, weekly, 'declined', '2027-03-15T10:00', 6)]);
    expect(out).toHaveLength(1);
    expect(out[0].content.level).toBe('absolute');
    expect(out[0].content.exdates).toEqual(['2027-03-15T10:00']);
  });

  it('a moved occurrence becomes an exdate and a single copy at the new time', () => {
    const weekly = event(10, {
      start: '2027-03-01T10:00', end: '2027-03-01T11:00', rrule: 'FREQ=WEEKLY', exdates: ['2027-03-29T10:00'],
      overrides: {
        '2027-03-08T10:00': { start: '2027-03-09T14:00', end: '2027-03-09T15:00' },
        '2027-03-22T10:00': { start: '2027-03-22T09:00' },
        '2027-03-15T10:00': { title: 'Renamed' },
        '2027-01-04T10:00': { start: '2027-01-05T10:00', end: '2027-01-05T11:00' },
      },
    });
    const out = run([weekly, answer(50, weekly, 'declined', '2027-03-22T10:00')]);
    const root = encodeHashToBase64(weekly.root);
    expect(out).toEqual([
      {
        key: `g1|${root}|`,
        content: {
          v: 1, level: 'absolute', start: '2027-03-01T10:00', end: '2027-03-01T11:00', tz, rrule: 'FREQ=WEEKLY',
          exdates: ['2027-01-04T10:00', '2027-03-08T10:00', '2027-03-22T10:00', '2027-03-29T10:00'],
        },
      },
      { key: `g1|${root}|2027-03-08T10:00`, content: { v: 1, level: 'absolute', start: '2027-03-09T14:00', end: '2027-03-09T15:00', tz } },
    ]);
  });

  it('copies a block with its level and without its category, and working hours as outside', () => {
    const trip = record(10, 'block', { v: 1, level: 'prefer-not', category: 'Trip', start: '2027-03-05', end: '2027-03-07', allDay: true }, me);
    const hours = record(11, 'block', { v: 1, level: 'absolute', category: 'working-hours', start: '2027-01-04T09:00', end: '2027-01-04T17:00', tz, rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR' }, me);
    const old = record(12, 'block', { v: 1, level: 'absolute', category: '', start: '2027-02-27', end: '2027-03-01', allDay: true }, me);
    const theirs = record(13, 'block', { v: 1, level: 'absolute', category: '', start: '2027-03-05T09:00', end: '2027-03-05T10:00', tz }, other);
    const out = run([trip, hours, old, theirs]);
    expect(out).toEqual([
      { key: `g1|${encodeHashToBase64(trip.root)}|`, content: { v: 1, level: 'prefer-not', start: '2027-03-05', end: '2027-03-07', allDay: true } },
      {
        key: `g1|${encodeHashToBase64(hours.root)}|`,
        content: { v: 1, level: 'absolute', start: '2027-01-04T09:00', end: '2027-01-04T17:00', tz, rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', outside: true },
      },
    ]);
  });

  it('adds the group name only with the setting on', () => {
    const items = [event(10, {}), record(11, 'block', { v: 1, level: 'absolute', category: '', start: '2027-03-05T09:00', end: '2027-03-05T10:00', tz }, me)];
    expect(run(items, true).map((w) => w.content.group)).toEqual(['Choir', 'Choir']);
    expect(run(items, false).every((w) => !('group' in w.content))).toBe(true);
  });
});

describe('sourceId', () => {
  it('sourceId is stable for one salt and differs for another salt', async () => {
    const a = await sourceId('salt-a', 'g1|root|');
    expect(a).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(await sourceId('salt-a', 'g1|root|')).toBe(a);
    expect(await sourceId('salt-b', 'g1|root|')).not.toBe(a);
  });
});

describe('reconcile', () => {
  const busy = (src: string, fields: object = {}): BusyContent =>
    ({ v: 1, level: 'absolute', source: src, start: '2027-03-02T10:00', end: '2027-03-02T11:00', tz, ...fields }) as BusyContent;
  const busyItem = (root: number, content: object | string, timestamp = 1) => {
    const item = record(root, 'busy', {}, me, [], timestamp);
    return { ...item, record: { ...item.record, content: typeof content === 'string' ? content : JSON.stringify(content) } };
  };

  it('reconcile creates, updates and removes by source', () => {
    const same = busyItem(10, busy('a'));
    const changed = busyItem(11, busy('b'));
    const gone = busyItem(12, busy('c'));
    const broken = busyItem(13, '{not json');
    const out = reconcile([busy('a'), busy('b', { level: 'tentative' }), busy('d')], [same, changed, gone, broken]);
    expect(out.create).toEqual([busy('d')]);
    expect(out.update).toEqual([{ item: changed, content: busy('b', { level: 'tentative' }) }]);
    expect(out.remove).toEqual(expect.arrayContaining([gone, broken]));
    expect(out.remove).toHaveLength(2);
  });

  it('reconcile keeps the oldest of two items with one source', () => {
    const newer = busyItem(10, busy('a'), 9);
    const older = busyItem(11, busy('a', { level: 'tentative' }), 3);
    const out = reconcile([busy('a')], [newer, older]);
    expect(out.remove).toEqual([newer]);
    expect(out.update).toEqual([{ item: older, content: busy('a') }]);
    expect(out.create).toEqual([]);
  });

  it('reconcile makes no change for equal content with another key order', () => {
    const stored = busyItem(10, { tz, end: '2027-03-02T11:00', start: '2027-03-02T10:00', source: 'a', level: 'absolute', v: 1 });
    expect(reconcile([busy('a')], [stored])).toEqual({ create: [], update: [], remove: [] });
  });
});
