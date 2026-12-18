import 'temporal-polyfill/global';
import { describe, expect, it } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { encodeHashToBase64 } from '@holochain/client';
import type { Item } from '../tempo/client';
import type { EventContent } from '../event/model';
import { planNotifications } from './plan';

const me = new Uint8Array(39).fill(1);
const alice = new Uint8Array(39).fill(2);
let n = 100;

function event(content: Partial<EventContent>, opts: { creator?: Uint8Array; people?: Uint8Array[] } = {}): Item {
  const root = new Uint8Array(39).fill(n++);
  const creator = opts.creator ?? alice;
  const full = { v: 1, title: 'Review', tags: [], start: '2027-01-04T10:00', end: '2027-01-04T11:00', tz: 'UTC', ...content };
  return {
    root, latest: root, author: creator, timestamp: 1_700_000_000_000_000, deleted: false,
    record: { kind: 'event', creator, edit: 'Anyone', people: opts.people ?? [me], content: JSON.stringify(full) },
  };
}

function response(to: Item, status: string, occurrence?: string): Item {
  const root = new Uint8Array(39).fill(n++);
  return {
    root, latest: root, author: me, timestamp: 2, deleted: false,
    record: { kind: 'response', creator: me, edit: 'Creator', people: [], content: JSON.stringify({ v: 1, event: encodeHashToBase64(to.root), status, occurrence }) },
  };
}

const at = (s: string) => Temporal.Instant.from(s);
const plan = (items: Item[], now: string, sent: string[] = []) =>
  planNotifications({ items, me, now: at(now), sent: { has: (k) => sent.includes(k) }, groupName: 'Devs', tz: 'Europe/Berlin' });
const DAY_BEFORE = '2027-01-03T12:00:00Z';

describe('invitations', () => {
  it('an invitation is planned once', () => {
    const e = event({});
    const first = plan([e], DAY_BEFORE);
    expect(first.map((p) => p.key)).toEqual([`invite.${encodeHashToBase64(e.root)}`]);
    expect(first[0].notification).toMatchObject({
      title: 'You are scheduled',
      body: 'Review · Mon 4 Jan 11:00 · Devs',
      notification_type: 'scheduled',
      urgency: 'high',
      // The time it is seen, so Moss treats it as fresh and shows an OS notification.
      timestamp: Temporal.Instant.from(DAY_BEFORE).epochMilliseconds,
    });
    expect(plan([e], DAY_BEFORE, [first[0].key])).toEqual([]);
  });

  it('no invitation for my own event', () => {
    expect(plan([event({}, { creator: me })], DAY_BEFORE)).toEqual([]);
  });

  it('no invitation when I am not invited', () => {
    expect(plan([event({}, { people: [alice] })], DAY_BEFORE)).toEqual([]);
  });

  it('no invitation for an ended event', () => {
    expect(plan([event({})], '2027-01-05T00:00:00Z')).toEqual([]);
  });

  it('an invitation for a repeating event that still runs', () => {
    expect(plan([event({ rrule: 'FREQ=WEEKLY' })], '2027-02-01T00:00:00Z').length).toBe(1);
  });

  it('no invitation after I answered', () => {
    const e = event({});
    expect(plan([e, response(e, 'accepted')], DAY_BEFORE)).toEqual([]);
  });

  it('no invitation for a split-off series when I answered the original', () => {
    const original = event({});
    const split = event({ splitFrom: encodeHashToBase64(original.root) });
    expect(plan([split, response(original, 'declined')], DAY_BEFORE)).toEqual([]);
  });

  it('everyone counts as invited', () => {
    expect(plan([event({ everyone: true }, { people: [] })], DAY_BEFORE).length).toBe(1);
  });

  it('a deleted event gives nothing', () => {
    expect(plan([{ ...event({}), deleted: true }], DAY_BEFORE)).toEqual([]);
  });
});

describe('reminders', () => {
  const mine = () => event({}, { creator: me });

  it('a reminder is due 10 minutes before', () => {
    const e = mine();
    const due = plan([e], '2027-01-04T09:50:00Z');
    expect(due.map((p) => p.key)).toEqual([`remind.${encodeHashToBase64(e.root)}.2027-01-04T10:00.10`]);
    expect(due[0].notification).toMatchObject({ title: 'In 10 min: Review', notification_type: 'reminder', urgency: 'high' });
    expect(plan([e], '2027-01-04T09:59:00Z').length).toBe(1);
  });

  it('no reminder 11 minutes before or after the start', () => {
    expect(plan([mine()], '2027-01-04T09:49:00Z')).toEqual([]);
    expect(plan([mine()], '2027-01-04T10:00:00Z')).toEqual([]);
  });

  it('custom reminders each fire', () => {
    const e = event({ reminders: [5, 60] }, { creator: me });
    expect(plan([e], '2027-01-04T09:00:00Z').map((p) => p.key.split('.').pop())).toEqual(['60']);
    expect(plan([e], '2027-01-04T09:56:00Z').map((p) => p.key.split('.').pop())).toEqual(['5', '60']);
  });

  it('an invited event reminds too', () => {
    const e = event({});
    const keys = plan([e, response(e, 'accepted')], '2027-01-04T09:55:00Z').map((p) => p.key);
    expect(keys).toEqual([`remind.${encodeHashToBase64(e.root)}.2027-01-04T10:00.10`]);
  });

  it('no reminder for a declined event', () => {
    const e = event({});
    expect(plan([e, response(e, 'declined')], '2027-01-04T09:55:00Z')).toEqual([]);
  });

  it('no reminder for an event I am not part of', () => {
    expect(plan([event({}, { people: [alice] })], '2027-01-04T09:55:00Z')).toEqual([]);
  });

  it('no reminder for an all-day event', () => {
    expect(plan([event({ allDay: true, start: '2027-01-04', end: '2027-01-05', tz: undefined }, { creator: me })], '2027-01-03T23:55:00Z')).toEqual([]);
  });

  it('a repeating event reminds for today\'s occurrence', () => {
    const e = event({ rrule: 'FREQ=DAILY' }, { creator: me });
    expect(plan([e], '2027-01-09T09:55:00Z').map((p) => p.key)).toEqual([`remind.${encodeHashToBase64(e.root)}.2027-01-09T10:00.10`]);
  });

  it('a declined occurrence does not remind, the others do', () => {
    const e = event({ rrule: 'FREQ=DAILY' });
    const list = [e, response(e, 'accepted'), response(e, 'declined', '2027-01-09T10:00')];
    expect(plan(list, '2027-01-09T09:55:00Z')).toEqual([]);
    expect(plan(list, '2027-01-10T09:55:00Z').length).toBe(1);
  });
});

describe('replacements', () => {
  it('an invitation already notified on A is not notified again on its replacement C', () => {
    const a = event({});
    const c = event({ replaces: encodeHashToBase64(a.root), answerRoots: [encodeHashToBase64(a.root)] });
    expect(plan([c], DAY_BEFORE, [`invite.${encodeHashToBase64(a.root)}`])).toEqual([]);
  });

  it('an invitation already notified on A is not notified again on a series split from A', () => {
    const a = event({});
    const c = event({ splitFrom: encodeHashToBase64(a.root) });
    expect(plan([c], DAY_BEFORE, [`invite.${encodeHashToBase64(a.root)}`])).toEqual([]);
  });

  it('a split part carries the keys of its earlier roots, so the old series does not notify later', () => {
    const a = event({});
    const c = event({ splitFrom: encodeHashToBase64(a.root), answerRoots: [encodeHashToBase64(a.root)] });
    expect(plan([c], DAY_BEFORE)[0].keys).toEqual([`invite.${encodeHashToBase64(c.root)}`, `invite.${encodeHashToBase64(a.root)}`]);
  });

  it('a reminder already sent for A is not sent again for its replacement C', () => {
    const a = event({}, { creator: me });
    const c = event({ answerRoots: [encodeHashToBase64(a.root)] }, { creator: me });
    expect(plan([c], '2027-01-04T09:50:00Z', [`remind.${encodeHashToBase64(a.root)}.2027-01-04T10:00.10`])).toEqual([]);
  });
});
