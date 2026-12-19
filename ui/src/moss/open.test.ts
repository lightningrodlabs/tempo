import { describe, expect, it } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import type { GroupStore } from '../store/group-store';
import type { EventContent } from '../event/model';
import { makeItem } from '../store/fake';
import { writable } from 'svelte/store';
import { encodeHashToBase64 } from '@holochain/client';
import type { Item } from '../tempo/client';
import { linkedEvent, linkGroup, openAt, pocketGroup, pocketOccurrence, toolId, openGroupMain, eventLink, latestOnly, whenItem } from './open';

const today = Temporal.PlainDate.from('2027-03-10');
const root = new Uint8Array(39).fill(2);

function group(id: string, dnaByte: number): GroupStore {
  return { meta: { id }, dnaHash: async () => new Uint8Array(39).fill(dnaByte) } as unknown as GroupStore;
}

const single: EventContent = { v: 1, title: 'Talk', tags: [], start: '2027-03-01T23:30', end: '2027-03-02T00:30', tz: 'UTC' };
const weekly: EventContent = {
  v: 1,
  title: 'Standup',
  tags: [],
  start: '2027-03-01T10:00',
  end: '2027-03-01T10:30',
  tz: 'UTC',
  rrule: 'FREQ=WEEKLY',
  exdates: ['2027-03-15T10:00'],
  overrides: { '2027-03-08T10:00': { title: 'Long standup' } },
};

describe('openAt', () => {
  it('opens a view link at its view and date', () => {
    expect(openAt({ kind: 'view', view: '4days', date: '2027-03-01' }, today)).toEqual({
      view: '4days',
      date: Temporal.PlainDate.from('2027-03-01'),
    });
  });


  it('opens an event link at the week of today', () => {
    expect(openAt({ kind: 'event', root }, today)).toEqual({ view: 'week', date: today });
  });
});

describe('pocketGroup', () => {
  const a = group('a', 1);
  const b = group('b', 2);

  it('gives the home group when the list holds it', () => {
    expect(pocketGroup([a, b], 'b')).toBe(b);
  });

  it('gives the first group otherwise', () => {
    expect(pocketGroup([a, b], 'c')).toBe(a);
    expect(pocketGroup([a, b], undefined)).toBe(a);
  });
});

describe('linkGroup', () => {
  const a = group('a', 1);
  const b = group('b', 2);

  it('gives undefined without groups', async () => {
    expect(await linkGroup([], new Uint8Array(39).fill(1))).toBeUndefined();
    expect(await linkGroup([], undefined)).toBeUndefined();
  });

  it('gives the group with the link DNA', async () => {
    expect(await linkGroup([a, b], new Uint8Array(39).fill(2))).toBe(b);
  });

  it('gives the first group when none has the link DNA', async () => {
    expect(await linkGroup([a, b], new Uint8Array(39).fill(7))).toBe(a);
    expect(await linkGroup([a, b], undefined)).toBe(a);
  });
});

describe('linkedEvent', () => {
  it('opens a single event at its start, on its date in the viewer zone', () => {
    const found = linkedEvent(makeItem(2, 1, single), undefined, 'Asia/Tokyo')!;
    expect(found.occurrence).toBe('2027-03-01T23:30');
    expect(found.event).toEqual(single);
    expect(found.series).toEqual(single);
    expect(found.date.toString()).toBe('2027-03-02');
  });

  it('ignores an occurrence on a single event', () => {
    expect(linkedEvent(makeItem(2, 1, single), '2027-04-01T23:30', 'UTC')!.occurrence).toBe('2027-03-01T23:30');
  });

  it('opens the chosen occurrence of a repeating event, with its override', () => {
    const found = linkedEvent(makeItem(2, 1, weekly), '2027-03-08T10:00', 'UTC')!;
    expect(found.occurrence).toBe('2027-03-08T10:00');
    expect(found.event.title).toBe('Long standup');
    expect(found.event.start).toBe('2027-03-08T10:00');
    expect(found.event.rrule).toBeUndefined();
    expect(found.series).toEqual(weekly);
    expect(found.date.toString()).toBe('2027-03-08');
  });

  it('opens the first occurrence without a chosen one', () => {
    const found = linkedEvent(makeItem(2, 1, weekly), undefined, 'UTC')!;
    expect(found.occurrence).toBe('2027-03-01T10:00');
    expect(found.event.rrule).toBeUndefined();
  });

  it('opens the first occurrence when the chosen one is removed, off the rule or broken', () => {
    for (const key of ['2027-03-15T10:00', '2027-03-09T10:00', 'soon']) {
      expect(linkedEvent(makeItem(2, 1, weekly), key, 'UTC')!.occurrence).toBe('2027-03-01T10:00');
    }
  });

  it('opens an all-day event on its own date', () => {
    const day: EventContent = { v: 1, title: 'Holiday', tags: [], allDay: true, start: '2027-03-05', end: '2027-03-06' };
    const found = linkedEvent(makeItem(2, 1, day), undefined, 'Pacific/Honolulu')!;
    expect(found.date.toString()).toBe('2027-03-05');
  });

  it('opens nothing for a deleted item, another kind, or content that does not parse', () => {
    expect(linkedEvent(makeItem(2, 1, single, true), undefined, 'UTC')).toBeUndefined();
    const busy = makeItem(2, 1, single);
    busy.record.kind = 'busy';
    expect(linkedEvent(busy, undefined, 'UTC')).toBeUndefined();
    expect(linkedEvent(makeItem(2, 1, { title: 'no times' }), undefined, 'UTC')).toBeUndefined();
  });
});

describe('pocketOccurrence', () => {
  it('gives the occurrence of a repeating event only', () => {
    expect(pocketOccurrence(weekly, '2027-03-08T10:00')).toBe('2027-03-08T10:00');
    expect(pocketOccurrence(single, '2027-03-01T23:30')).toBeUndefined();
    expect(pocketOccurrence(undefined, '2027-03-01T23:30')).toBeUndefined();
  });
});

describe('whenItem', () => {
  const key = encodeHashToBase64(root);
  const item = makeItem(2, 1, single);
  const other = makeItem(3, 1, single);

  it('calls back once, when the item arrives', () => {
    const items = writable(new Map<string, Item>([[encodeHashToBase64(other.root), other]]));
    const seen: Item[] = [];
    whenItem(items, root, (i) => seen.push(i));
    expect(seen).toEqual([]);
    items.set(new Map([[key, item]]));
    items.set(new Map([[key, { ...item, timestamp: 2 }]]));
    expect(seen).toEqual([item]);
  });

  it('calls back at once when the store already holds the item', () => {
    const seen: Item[] = [];
    whenItem(writable(new Map([[key, item]])), root, (i) => seen.push(i));
    expect(seen).toEqual([item]);
  });

  it('never calls back after it is stopped', () => {
    const items = writable(new Map<string, Item>());
    const seen: Item[] = [];
    whenItem(items, root, (i) => seen.push(i))();
    items.set(new Map([[key, item]]));
    expect(seen).toEqual([]);
  });
});

describe('toolId', () => {
  const hash = new Uint8Array(39).fill(7);
  it('reads the tool id of this calendar in a group view', async () => {
    const weave: any = {
      renderInfo: { type: 'applet-view', appletHash: hash },
      appletInfo: async (h: Uint8Array) => (h === hash ? { appletBundleId: 'tool-x' } : undefined),
    };
    expect(await toolId(weave)).toBe('tool-x');
  });
  it('prefers toolCompatibilityId, which newer Moss versions send', async () => {
    const weave: any = {
      renderInfo: { type: 'applet-view', appletHash: hash },
      appletInfo: async () => ({ toolCompatibilityId: 'tool-new', appletBundleId: 'tool-old' }),
    };
    expect(await toolId(weave)).toBe('tool-new');
  });
  it('gives nothing in the merged view', async () => {
    const weave: any = { renderInfo: { type: 'cross-group-view' }, appletInfo: async () => ({ appletBundleId: 'tool-x' }) };
    expect(await toolId(weave)).toBeUndefined();
  });
  it('gives nothing when Moss cannot read the applet', async () => {
    const weave: any = {
      renderInfo: { type: 'applet-view', appletHash: hash },
      appletInfo: async () => {
        throw new Error('no');
      },
    };
    expect(await toolId(weave)).toBeUndefined();
  });
});

describe('openGroupMain', () => {
  it('opens the calendar of the group with its applet hash', async () => {
    const hash = new Uint8Array(39).fill(9);
    let opened: Uint8Array | undefined;
    const weave: any = { openAppletMain: async (h: Uint8Array) => { opened = h; } };
    await openGroupMain(weave, encodeHashToBase64(hash));
    expect(opened).toEqual(hash);
  });
});

describe('eventLink', () => {
  it('links to the event in the group DNA, with the occurrence of a repeating event', async () => {
    const it2 = makeItem(2, 1, weekly);
    const wal = await eventLink(group('g', 5), it2, weekly, '2027-03-08T10:00');
    expect(wal.hrl[0]).toEqual(new Uint8Array(39).fill(5));
    expect(wal.hrl[1]).toEqual(it2.root);
    expect(wal.context).toEqual({ occurrence: '2027-03-08T10:00' });
  });
  it('links to a single event without an occurrence', async () => {
    const wal = await eventLink(group('g', 5), makeItem(2, 1, single), single, '2027-03-01T23:30');
    expect(wal.context).toBeUndefined();
  });
});

describe('latestOnly', () => {
  it('drops a result that arrives after a newer call', async () => {
    const got: string[] = [];
    const latest = latestOnly<string>((v) => got.push(v));
    let first!: (v: string) => void;
    latest(new Promise<string>((r) => (first = r)));
    latest(Promise.resolve('second'));
    await Promise.resolve();
    first('first');
    await new Promise((r) => setTimeout(r, 0));
    expect(got).toEqual(['second']);
  });
});
