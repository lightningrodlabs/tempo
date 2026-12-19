import { afterEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { encodeHashToBase64 } from '@holochain/client';
import { GroupStore, changedSince, currentItem } from './group-store';
import { FakeTempo, makeItem } from './fake';
import { rootsOf, statusOf } from '../event/response';
import type { EventContent } from '../event/model';

const meta = { id: 'g1', name: 'Devs', color: '#123456' };
const ev = (title: string): EventContent => ({ v: 1, title, tags: [], start: '2026-12-17T10:00', end: '2026-12-17T11:00', tz: 'UTC' });
const peer = new Uint8Array(39).fill(9);

const titles = (g: GroupStore) => [...get(g.items).values()].map((i) => JSON.parse(i.record.content).title);

function store() {
  const fake = new FakeTempo();
  const g = new GroupStore(meta, fake.asClient(), { members: async () => [peer, fake.myPubKey], nickname: async () => undefined });
  return { fake, g };
}
const b64 = (a: Uint8Array) => encodeHashToBase64(a);
const carol = new Uint8Array(39).fill(8);

describe('GroupStore', () => {
  it('never drops an item that a bucket read does not return', async () => {
    const { fake, g } = store();
    g.merge([makeItem(5, 1, ev('a'))]);
    fake.buckets.set('event.2026-12', []);
    await g.loadMonths(['event.2026-12']);
    expect(get(g.items).size).toBe(1);
  });

  it('takes the revision a read returns, even if it is older (creator wins a fork)', async () => {
    const { fake, g } = store();
    g.merge([makeItem(5, 5, ev('B by non-creator'))]);
    fake.buckets.set('event.2026-12', [makeItem(5, 4, ev('A by creator'))]);
    await g.loadMonths(['event.2026-12']);
    expect(titles(g)).toEqual(['A by creator']);
  });

  it('shows a signal item until a read catches up with it', async () => {
    const { fake, g } = store();
    const newer = { ...makeItem(5, 2, ev('new')), latest: new Uint8Array(39).fill(6) };
    g.mergeSignal([newer]);
    fake.buckets.set('event.2026-12', [makeItem(5, 1, ev('old'))]);
    await g.loadMonths(['event.2026-12']);
    expect(titles(g)).toEqual(['new']);
    fake.buckets.set('event.2026-12', [newer]);
    await g.loadMonths(['event.2026-12']);
    fake.buckets.set('event.2026-12', [makeItem(5, 1, ev('old'))]);
    await g.loadMonths(['event.2026-12']);
    expect(titles(g)).toEqual(['old']);
  });

  it('a signal item stays provisional up to the read that includes it', async () => {
    const { fake, g } = store();
    const newer = { ...makeItem(5, 2, ev('new')), latest: new Uint8Array(39).fill(6) };
    g.mergeSignal([newer]);
    expect([...get(g.items).values()][0].provisional).toBe(true);
    expect(newer.provisional).toBeUndefined();
    fake.buckets.set('event.2026-12', [makeItem(5, 1, ev('old'))]);
    await g.loadMonths(['event.2026-12']);
    expect([...get(g.items).values()][0].provisional).toBe(true);
    fake.buckets.set('event.2026-12', [newer]);
    await g.loadMonths(['event.2026-12']);
    expect([...get(g.items).values()][0].provisional).toBeUndefined();
  });

  it('a provisional item that becomes confirmed is reported as editable', async () => {
    const { fake, g } = store();
    const newer = { ...makeItem(5, 2, ev('new')), latest: new Uint8Array(39).fill(6) };
    g.mergeSignal([newer]);
    const opened = currentItem(get(g.items), newer);
    expect(opened.provisional).toBe(true);
    fake.buckets.set('event.2026-12', [newer]);
    await g.loadMonths(['event.2026-12']);
    const now = currentItem(get(g.items), opened);
    expect(now.provisional).toBeUndefined();
    expect(now.latest).toEqual(newer.latest);
    expect(currentItem(new Map(), opened)).toBe(opened);
  });

  it('a signal item written by someone other than the sender is dropped', () => {
    const { g } = store();
    const sender = new Uint8Array(39).fill(7);
    g.mergeSignal([makeItem(5, 1, ev('forged')), makeItem(7, 1, ev('honest'))], sender);
    expect(titles(g)).toEqual(['honest']);
  });

  it('keeps a deleted signal item even if the sender did not write it', () => {
    const { g } = store();
    const sender = new Uint8Array(39).fill(7);
    g.mergeSignal([makeItem(5, 1, ev('gone'), true)], sender);
    expect(get(g.items).size).toBe(1);
  });

  it('drops a signal item that no read confirms within 60 s', async () => {
    const { fake, g } = store();
    let now = 1000;
    g.now = () => now;
    g.mergeSignal([makeItem(5, 9, ev('forked'))]);
    now += 61_000;
    fake.buckets.set('event.2026-12', [makeItem(5, 4, ev('winner'))]);
    await g.loadMonths(['event.2026-12']);
    expect(titles(g)).toEqual(['winner']);
  });

  it('prefers a delete at an equal timestamp', () => {
    const { g } = store();
    g.merge([makeItem(5, 2, ev('a'))]);
    g.merge([makeItem(5, 2, ev('a'), true)]);
    expect([...get(g.items).values()][0].deleted).toBe(true);
  });

  it('creates with the buckets of the event and notifies peers', async () => {
    const { fake, g } = store();
    await g.createEvent(ev('Standup'));
    expect(fake.created[0]).toMatchObject({ kind: 'event', edit: 'Anyone', buckets: ['event.2026-12'] });
    expect(fake.notified[0].peers).toEqual([peer]);
    expect(fake.notified[0].signal.type).toBe('Changed');
    expect(get(g.items).size).toBe(1);
  });

  it('adds only the new buckets on update', async () => {
    const { fake, g } = store();
    const item = await g.createEvent(ev('Standup'));
    await g.updateEvent(item, { ...ev('Moved'), start: '2026-12-31T23:00', end: '2027-01-01T01:00' });
    expect(fake.updated[0].add_buckets).toEqual(['event.2027-01']);
    expect(fake.updated[0].previous).toEqual(item.latest);
  });

  it('a repeating event goes to the repeating bucket', async () => {
    const { fake, g } = store();
    await g.createEvent({ ...ev('Standup'), rrule: 'FREQ=DAILY' });
    expect(fake.created[0].buckets).toEqual(['event.repeating']);
  });

  it('create keeps the chosen edit rule and people', async () => {
    const { fake, g } = store();
    await g.createEvent(ev('Standup'), { edit: 'People', people: [peer] });
    expect(fake.created[0]).toMatchObject({ edit: 'People', people: [peer] });
  });

  it('apply writes an update and a create for following', async () => {
    const { fake, g } = store();
    const item = await g.createEvent({ ...ev('Standup'), rrule: 'FREQ=DAILY' }, { edit: 'People', people: [peer] });
    await g.apply(item, { update: { ...ev('Standup'), rrule: 'FREQ=DAILY;UNTIL=20261219T000000Z' }, create: { ...ev('New'), rrule: 'FREQ=DAILY' } });
    expect(fake.updated.length).toBe(1);
    expect(fake.updated[0].root).toEqual(item.root);
    expect(fake.created.length).toBe(2);
    expect(fake.created[1]).toMatchObject({ edit: 'People', people: [peer] });
    expect(JSON.parse(fake.created[1].content).title).toBe('New');
  });

  it('apply sends one signal with both items', async () => {
    const { fake, g } = store();
    const item = await g.createEvent({ ...ev('Standup'), rrule: 'FREQ=DAILY' });
    fake.notified.length = 0;
    await g.apply(item, { update: { ...ev('Standup'), rrule: 'FREQ=DAILY;COUNT=2' }, create: { ...ev('New'), rrule: 'FREQ=DAILY' } });
    expect(fake.notified.length).toBe(1);
    expect(fake.notified[0].signal.items.length).toBe(2);
  });

  it('a batch whose signal fails keeps its writes and does not throw', async () => {
    const { fake, g } = store();
    fake.notify = async () => {
      throw new Error('down');
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(g.batch(async () => { await g.createEvent(ev('a')); await g.createEvent(ev('b')); })).resolves.toBeUndefined();
    expect(titles(g).sort()).toEqual(['a', 'b']);
    warn.mockRestore();
  });

  it('a batch that throws still signals the writes that succeeded', async () => {
    const { fake, g } = store();
    await expect(g.batch(async () => { await g.createEvent(ev('a')); throw new Error('boom'); })).rejects.toThrow('boom');
    expect(fake.notified.length).toBe(1);
    expect(fake.notified[0].signal.items.length).toBe(1);
  });

  it('a nested batch joins the outer one', async () => {
    const { fake, g } = store();
    await g.batch(async () => {
      await g.batch(async () => { await g.createEvent(ev('a')); });
      expect(fake.notified.length).toBe(0);
      await g.createEvent(ev('b'));
    });
    expect(fake.notified.length).toBe(1);
    expect(fake.notified[0].signal.items.length).toBe(2);
  });

  it('a batch of more than 20 items goes out in chunks of 20', async () => {
    const { fake, g } = store();
    await g.batch(async () => { for (let i = 0; i < 45; i++) await g.createEvent(ev(`e${i}`)); });
    expect(fake.notified.map((n) => n.signal.items.length)).toEqual([20, 20, 5]);
  });

  it('with known statuses, signals go only to online peers', async () => {
    const fake = new FakeTempo();
    const statuses = { [b64(peer)]: { status: 'offline' }, [b64(carol)]: { status: 'online' } };
    const g = new GroupStore(meta, fake.asClient(), {
      members: async () => [peer, carol, fake.myPubKey],
      nickname: async () => undefined,
      online: () => statuses,
    });
    await g.createEvent(ev('a'));
    expect(fake.notified[0].peers).toEqual([carol]);
  });

  it('apply passes new people to the update and the new series', async () => {
    const { fake, g } = store();
    const item = await g.createEvent({ ...ev('Standup'), rrule: 'FREQ=DAILY' }, { people: [peer] });
    await g.apply(item, { update: { ...ev('Standup'), rrule: 'FREQ=DAILY;COUNT=2' }, create: { ...ev('New'), rrule: 'FREQ=DAILY' } }, [peer, carol]);
    expect(fake.updated[0].people).toEqual([peer, carol]);
    expect(fake.created[1].people).toEqual([peer, carol]);
  });

  it('apply marks a split-off series with the series it came from', async () => {
    const { fake, g } = store();
    const item = await g.createEvent({ ...ev('Standup'), rrule: 'FREQ=DAILY' });
    await g.apply(item, { update: { ...ev('Standup'), rrule: 'FREQ=DAILY;COUNT=2' }, create: { ...ev('New'), rrule: 'FREQ=DAILY' } });
    expect(JSON.parse(fake.created[1].content).splitFrom).toBe(b64(item.root));
    const second = fake.createdItems[1];
    await g.apply(second, { update: { ...ev('New'), rrule: 'FREQ=DAILY;COUNT=2' }, create: { ...ev('Newer'), rrule: 'FREQ=DAILY', splitFrom: b64(item.root) } });
    expect(JSON.parse(fake.created[2].content).splitFrom).toBe(b64(item.root));
  });

  it('create gives the event a uid, or keeps the one it has', async () => {
    const { fake, g } = store();
    await g.createEvent(ev('a'));
    await g.createEvent({ ...ev('b'), uid: 'given' });
    expect(typeof JSON.parse(fake.created[0].content).uid).toBe('string');
    expect(JSON.parse(fake.created[1].content).uid).toBe('given');
  });

  it('update keeps the uid and replaces when the new content leaves them out', async () => {
    const { fake, g } = store();
    const item = await g.createEvent({ ...ev('a'), uid: 'u1', replaces: 'r1' });
    await g.updateEvent(item, ev('b'));
    expect(JSON.parse(fake.updated[0].content)).toMatchObject({ uid: 'u1', replaces: 'r1', title: 'b' });
  });

  it('a split series gets replaces, a new uid and the successor bucket', async () => {
    const { fake, g } = store();
    const item = await g.createEvent({ ...ev('Standup'), rrule: 'FREQ=DAILY' });
    const uid = JSON.parse(fake.created[0].content).uid;
    await g.apply(item, { update: { ...ev('Standup'), uid, rrule: 'FREQ=DAILY;COUNT=2' }, create: { ...ev('New'), uid, rrule: 'FREQ=DAILY' } });
    const split = JSON.parse(fake.created[1].content);
    expect(split.replaces).toBe(b64(item.root));
    expect(split.splitFrom).toBe(b64(item.root));
    expect(typeof split.uid).toBe('string');
    expect(split.uid).not.toBe(uid);
    expect(fake.created[1].buckets).toContain(`successor.${b64(item.root)}`);
    expect(JSON.parse(fake.updated[0].content).uid).toBe(uid);
  });

  it('replace keeps the uid, carries the answers and deletes the old record', async () => {
    const { fake, g } = store();
    const first = await g.createEvent({ ...ev('Standup'), rrule: 'FREQ=DAILY' }, { edit: 'Anyone', people: [peer] });
    const oldRoot = b64(first.root);
    const uid = JSON.parse(fake.created[0].content).uid;
    fake.notified.length = 0;
    const next = await g.replace(first, { ...ev('Standup'), rrule: 'FREQ=DAILY' }, { edit: 'Creator', people: [peer, carol] });
    const input = fake.created[1];
    const content = JSON.parse(input.content);
    expect(input.edit).toBe('Creator');
    expect(input.people).toEqual([peer, carol]);
    expect(input.buckets).toEqual(expect.arrayContaining(['event.repeating', `successor.${oldRoot}`, `invited.${b64(peer)}`, `invited.${b64(carol)}`]));
    expect(content).toMatchObject({ uid, replaces: oldRoot, splitFrom: oldRoot });
    expect(fake.deleted).toEqual([first.latest]);
    expect(get(g.items).get(oldRoot)?.deleted).toBe(true);
    expect(fake.notified.length).toBe(1);
    expect(fake.notified[0].signal.items.length).toBe(2);
    expect(content.answerRoots).toEqual([oldRoot]);
    // A second replace counts the answers to both earlier records, nearest first.
    await g.replace(next, { ...ev('Standup'), rrule: 'FREQ=DAILY' }, { edit: 'People', people: [peer] });
    const again = JSON.parse(fake.created[2].content);
    expect(again).toMatchObject({ uid, replaces: b64(next.root), splitFrom: oldRoot, answerRoots: [b64(next.root), oldRoot] });
  });

  it('an answer to an intermediate record shows on its replacement', async () => {
    const { g, fake } = store();
    const a = await g.createEvent(ev('Standup'));
    const b = await g.replace(a, ev('Standup'), { edit: 'Creator', people: [] });
    await g.respond(b, 'accepted');
    const c = await g.replace(b, ev('Standup'), { edit: 'People', people: [] });
    expect(statusOf(get(g.items).values(), rootsOf(c), fake.myPubKey)).toBe('accepted');
  });

  it('a split series carries the answer roots of the series it came from', async () => {
    const { fake, g } = store();
    const a = await g.createEvent({ ...ev('Standup'), rrule: 'FREQ=DAILY' });
    const b = await g.replace(a, { ...ev('Standup'), rrule: 'FREQ=DAILY' }, { edit: 'Creator', people: [] });
    await g.apply(b, { update: { ...ev('Standup'), rrule: 'FREQ=DAILY;COUNT=2' }, create: { ...ev('New'), rrule: 'FREQ=DAILY' } });
    expect(JSON.parse(fake.created[2].content).answerRoots).toEqual([b64(b.root), b64(a.root)]);
  });

  it('replace after a failed delete reuses the new record and only retries the delete', async () => {
    const { fake, g } = store();
    const a = await g.createEvent(ev('Standup'));
    const realDelete = fake.deleteRecord.bind(fake);
    let fails = 1;
    fake.deleteRecord = async (h) => {
      if (fails-- > 0) throw new Error('offline');
      return realDelete(h);
    };
    await expect(g.replace(a, ev('Standup'), { edit: 'Creator', people: [] })).rejects.toThrow('offline');
    expect(fake.created.length).toBe(2);
    // The new record is in the successor bucket, as a local read would find it.
    fake.buckets.set(`successor.${b64(a.root)}`, [fake.createdItems[1]]);
    const again = await g.replace(a, ev('Standup'), { edit: 'Creator', people: [] });
    expect(fake.created.length).toBe(2);
    expect(b64(again.root)).toBe(b64(fake.createdItems[1].root));
    expect(fake.deleted).toEqual([a.latest]);
    expect(fake.updated.length).toBe(0);
  });

  it('replace does not take a split-off series for its own replacement', async () => {
    const { fake, g } = store();
    const a = await g.createEvent({ ...ev('Standup'), rrule: 'FREQ=DAILY' });
    const uid = JSON.parse(fake.created[0].content).uid;
    await g.apply(a, { update: { ...ev('Standup'), uid, rrule: 'FREQ=DAILY;COUNT=2' }, create: { ...ev('New'), rrule: 'FREQ=DAILY' } });
    const b = fake.createdItems[1];
    fake.buckets.set(`successor.${b64(a.root)}`, [b]);
    const updates = fake.updated.length;
    const aNow = currentItem(get(g.items), a);
    const next = await g.replace(aNow, { ...ev('Standup'), uid, rrule: 'FREQ=DAILY;COUNT=2' }, { edit: 'Creator', people: [] });
    expect(fake.created.length).toBe(3);
    expect(b64(next.root)).toBe(b64(fake.createdItems[2].root));
    expect(JSON.parse(fake.created[2].content).uid).toBe(uid);
    expect(fake.updated.length).toBe(updates);
    expect(fake.deleted).toEqual([aNow.latest]);
  });

  it('a retry with a changed title ends with the new title', async () => {
    const { fake, g } = store();
    const a = await g.createEvent(ev('Standup'));
    const realDelete = fake.deleteRecord.bind(fake);
    let fails = 1;
    fake.deleteRecord = async (h) => {
      if (fails-- > 0) throw new Error('offline');
      return realDelete(h);
    };
    await expect(g.replace(a, ev('Standup'), { edit: 'Creator', people: [] })).rejects.toThrow('offline');
    fake.buckets.set(`successor.${b64(a.root)}`, [fake.createdItems[1]]);
    const again = await g.replace(a, ev('Daily'), { edit: 'Creator', people: [peer] });
    expect(fake.created.length).toBe(2);
    expect(fake.updated.length).toBe(1);
    expect(fake.updated[0].people).toEqual([peer]);
    expect(JSON.parse(fake.updated[0].content)).toMatchObject({ title: 'Daily', replaces: b64(a.root) });
    expect(JSON.parse(again.record.content).title).toBe('Daily');
    expect(JSON.parse(get(g.items).get(b64(again.root))!.record.content).title).toBe('Daily');
  });

  it('replace refuses a record that someone else created', async () => {
    const { g } = store();
    await expect(g.replace(makeItem(5, 1, ev('theirs')), ev('mine'), { edit: 'Creator', people: [] })).rejects.toThrow();
  });

  it('current follows the successor buckets with local reads', async () => {
    const { fake, g } = store();
    const a = makeItem(2, 1, { ...ev('a'), rrule: 'FREQ=DAILY' });
    const b = makeItem(3, 2, { ...ev('b'), start: '2026-12-20T10:00', end: '2026-12-20T11:00', rrule: 'FREQ=DAILY' });
    fake.items.set(b64(a.root), a);
    fake.buckets.set(`successor.${b64(a.root)}`, [b]);
    expect(b64(await g.current(a.root))).toBe(b64(b.root));
    expect(b64(await g.current(a.root, '2026-12-18T10:00'))).toBe(b64(a.root));
    expect(fake.bucketReads).toContain(`successor.${b64(a.root)}`);
  });

  it('current moves on from a deleted record for any occurrence', async () => {
    const { fake, g } = store();
    const a = makeItem(2, 1, { ...ev('a'), rrule: 'FREQ=DAILY' }, true);
    const b = makeItem(3, 2, { ...ev('b'), start: '2026-12-20T10:00', end: '2026-12-20T11:00', rrule: 'FREQ=DAILY' });
    fake.items.set(b64(a.root), a);
    fake.buckets.set(`successor.${b64(a.root)}`, [b]);
    expect(b64(await g.current(a.root, '2026-12-18T10:00'))).toBe(b64(b.root));
  });

  it('apply removes', async () => {
    const { fake, g } = store();
    const item = await g.createEvent(ev('Standup'));
    await g.apply(item, { remove: true });
    expect(fake.deleted).toEqual([item.latest]);
  });

  it('create invites each person', async () => {
    const { fake, g } = store();
    await g.createEvent(ev('Review'), { edit: 'People', people: [peer, carol] });
    expect(fake.created[0].buckets).toEqual(['event.2026-12', `invited.${b64(peer)}`, `invited.${b64(carol)}`]);
  });

  it('update invites only new people', async () => {
    const { fake, g } = store();
    const item = await g.createEvent(ev('Review'), { people: [peer] });
    await g.updateEvent(item, ev('Review'), [peer, carol]);
    expect(fake.updated[0].add_buckets).toEqual([`invited.${b64(carol)}`]);
    expect(fake.updated[0].people).toEqual([peer, carol]);
  });

  it('update keeps the people by default', async () => {
    const { fake, g } = store();
    const item = await g.createEvent(ev('Review'), { people: [peer] });
    await g.updateEvent(item, ev('Moved'));
    expect(fake.updated[0].people).toEqual([peer]);
    expect(fake.updated[0].add_buckets).toEqual([]);
  });

  it('everyone adds no invited buckets', async () => {
    const { fake, g } = store();
    await g.createEvent({ ...ev('Standup'), everyone: true }, { people: [peer] });
    expect(fake.created[0].buckets).toEqual(['event.2026-12']);
  });

  it('peers come from the directory without me', async () => {
    const { fake, g } = store();
    await g.createEvent(ev('Standup'));
    expect(fake.notified[0].peers).toEqual([peer]);
  });

  it('respond creates once, then updates', async () => {
    const { fake, g } = store();
    const event = makeItem(3, 1, ev('Review'));
    await g.respond(event, 'accepted');
    expect(fake.created[0]).toMatchObject({
      kind: 'response', edit: 'Creator', related_to: [event.root], buckets: [`response.${b64(fake.myPubKey)}`],
    });
    expect(JSON.parse(fake.created[0].content)).toEqual({ v: 1, event: b64(event.root), status: 'accepted' });
    await g.respond(event, 'declined');
    expect(fake.created.length).toBe(1);
    expect(fake.updated.length).toBe(1);
    expect(fake.updated[0].root).toEqual(fake.createdItems[0].root);
    expect(JSON.parse(fake.updated[0].content).status).toBe('declined');
    expect(fake.notified.length).toBe(2);
  });

  it('respond for an occurrence creates a separate response', async () => {
    const { fake, g } = store();
    const event = makeItem(3, 1, ev('Review'));
    await g.respond(event, 'accepted');
    await g.respond(event, 'declined', '2026-12-18T10:00');
    expect(fake.created.length).toBe(2);
    expect(JSON.parse(fake.created[1].content).occurrence).toBe('2026-12-18T10:00');
  });

  it('loadResponses reads the related responses', async () => {
    const { fake, g } = store();
    await g.loadResponses(new Uint8Array(39).fill(3));
    expect(fake.relatedReads).toEqual([[b64(new Uint8Array(39).fill(3)), 'response']]);
  });

  it('loadItem reads one item locally and shows it', async () => {
    const { fake, g } = store();
    const item = makeItem(4, 1, ev('Linked'));
    fake.items.set(b64(item.root), item);
    expect(await g.loadItem(item.root)).toEqual(item);
    expect(fake.itemReads).toEqual([b64(item.root)]);
    expect(titles(g)).toEqual(['Linked']);
  });

  it('loadItem shows nothing for a missing item', async () => {
    const { g } = store();
    expect(await g.loadItem(new Uint8Array(39).fill(5))).toBeNull();
    expect(get(g.items).size).toBe(0);
  });

  it('marks a deleted item and notifies', async () => {
    const { fake, g } = store();
    const item = await g.createEvent(ev('Standup'));
    await g.deleteEvent(item);
    expect(fake.deleted[0]).toEqual(item.latest);
    expect([...get(g.items).values()][0].deleted).toBe(true);
    expect(fake.notified.length).toBe(2);
  });

  it('merges the items of a signal', () => {
    const { fake, g } = store();
    g.watch(() => []);
    fake.emit({ type: 'Changed', items: [makeItem(6, 1, ev('from peer'))] });
    expect(titles(g)).toEqual(['from peer']);
  });

  it('reads a signaled record until a read confirms it, so it stays after 60 s', async () => {
    vi.useFakeTimers();
    try {
      const { fake, g } = store();
      g.watch(() => []);
      const item = makeItem(6, 1, ev('from peer'));
      fake.emit({ type: 'Changed', items: [item] });
      // Gossip brings the record a few seconds later.
      await vi.advanceTimersByTimeAsync(5_000);
      fake.items.set(b64(item.root), item);
      await vi.advanceTimersByTimeAsync(70_000);
      expect(titles(g)).toEqual(['from peer']);
      expect(fake.itemReads.length).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a write when notify fails', async () => {
    const { fake, g } = store();
    fake.notify = async () => {
      throw new Error('offline');
    };
    await g.createEvent(ev('Standup'));
    expect(get(g.items).size).toBe(1);
  });
});

describe('final review fixes', () => {
  it('changedSince sees a new revision or a delete, not a provisional item that a read confirms', async () => {
    const { fake, g } = store();
    const newer = { ...makeItem(5, 2, ev('new')), latest: new Uint8Array(39).fill(6) };
    g.mergeSignal([newer]);
    const opened = currentItem(get(g.items), newer);
    expect(changedSince(opened.latest, opened)).toBe(false);
    fake.buckets.set('event.2026-12', [newer]);
    await g.loadMonths(['event.2026-12']);
    expect(changedSince(opened.latest, currentItem(get(g.items), opened))).toBe(false);
    const edited = { ...newer, latest: new Uint8Array(39).fill(7), revisions: [newer.latest] };
    g.merge([edited]);
    expect(changedSince(opened.latest, currentItem(get(g.items), opened))).toBe(true);
    expect(changedSince(opened.latest, { ...newer, deleted: true })).toBe(true);
  });

  it('a replace retry deletes a stale own replacement with another rule before it creates the new one', async () => {
    const { fake, g } = store();
    const a = await g.createEvent(ev('Standup'));
    const realDelete = fake.deleteRecord.bind(fake);
    let fails = 1;
    fake.deleteRecord = async (h) => {
      if (fails-- > 0) throw new Error('offline');
      return realDelete(h);
    };
    await expect(g.replace(a, ev('Standup'), { edit: 'Creator', people: [] })).rejects.toThrow('offline');
    const stale = fake.createdItems[1];
    fake.buckets.set(`successor.${b64(a.root)}`, [stale]);
    const next = await g.replace(a, ev('Standup'), { edit: 'People', people: [] });
    expect(fake.created.length).toBe(3);
    expect(b64(next.root)).toBe(b64(fake.createdItems[2].root));
    expect(fake.deleted.map(b64)).toEqual([b64(stale.latest), b64(a.latest)]);
    expect(get(g.items).get(b64(stale.root))!.deleted).toBe(true);
  });

  it('confirm reads only the signal items that mergeSignal keeps', async () => {
    vi.useFakeTimers();
    try {
      const { fake, g } = store();
      g.watch(() => []);
      const sender = new Uint8Array(39).fill(7);
      const known = makeItem(7, 1, ev('known'));
      g.merge([known]);
      const fresh = makeItem(7, 1, ev('fresh'));
      fresh.root = new Uint8Array(39).fill(12);
      fresh.latest = fresh.root;
      fake.emit({ type: 'Changed', from: sender, items: [makeItem(5, 1, ev('forged')), known, fresh] });
      await vi.advanceTimersByTimeAsync(3_000);
      expect(fake.itemReads).toEqual([b64(fresh.root)]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('takes at most 100 items from one signal', () => {
    const { g } = store();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const items = Array.from({ length: 120 }, (_, i) => {
      const it = makeItem(7, 1, ev(`e${i}`));
      it.root = new Uint8Array(39).fill(0);
      it.root[0] = 200;
      it.root[1] = i;
      it.latest = it.root;
      return it;
    });
    expect(g.mergeSignal(items).length).toBe(100);
    expect(get(g.items).size).toBe(100);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('a split whose create fails leaves the old series unchanged', async () => {
    const { fake, g } = store();
    const item = await g.createEvent({ ...ev('Standup'), rrule: 'FREQ=DAILY' });
    fake.createRecord = async () => {
      throw new Error('offline');
    };
    await expect(
      g.apply(item, { update: { ...ev('Standup'), rrule: 'FREQ=DAILY;COUNT=2' }, create: { ...ev('New'), rrule: 'FREQ=DAILY' } }),
    ).rejects.toThrow('offline');
    expect(fake.updated.length).toBe(0);
    expect(JSON.parse(get(g.items).get(b64(item.root))!.record.content).rrule).toBe('FREQ=DAILY');
  });
});

describe('GroupStore revisions', () => {
  const h = (b: number) => new Uint8Array(39).fill(b);
  const shown = (g: GroupStore) => [...get(g.items).values()];

  it('a delete signal hides the event', () => {
    const { g } = store();
    const item = makeItem(5, 3, ev('a'));
    g.merge([item]);
    g.mergeSignal([{ ...item, deleted: true }]);
    expect(shown(g)[0].deleted).toBe(true);
  });

  it('a late edit signal after a delete signal does not bring the event back', () => {
    const { g } = store();
    const item = makeItem(5, 3, ev('a'));
    g.merge([item]);
    const edit = { ...item, latest: h(20), timestamp: 4 };
    g.mergeSignal([{ ...edit, latest: h(21), deleted: true, revisions: [h(5), h(20), h(21)] }]);
    g.mergeSignal([edit]);
    expect(shown(g)[0].deleted).toBe(true);
  });

  it('a newer revision with an older timestamp is shown', () => {
    const { g } = store();
    const a = { ...makeItem(5, 9, ev('A')), latest: h(30) };
    g.merge([a]);
    const b = { ...makeItem(5, 2, ev('B')), latest: h(31), revisions: [h(30), h(31)] };
    g.mergeSignal([b]);
    expect(shown(g)[0].latest).toEqual(h(31));
  });

  it('a read that began before an own write does not undo it', async () => {
    const { fake, g } = store();
    const created = await g.createEvent(ev('first'));
    const old = { ...created };
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    fake.getBucket = async () => {
      await gate;
      return [old];
    };
    const load = g.loadMonths(['event.2026-12']);
    const updated = await g.updateEvent(created, ev('second'));
    release();
    await load;
    expect(shown(g)[0].latest).toEqual(updated.latest);
  });

  it('a signal item that no read includes disappears after 60 s', () => {
    vi.useFakeTimers();
    try {
      const { g } = store();
      g.mergeSignal([makeItem(5, 2, ev('x'))]);
      expect(get(g.items).size).toBe(1);
      vi.advanceTimersByTime(61_000);
      expect(get(g.items).size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('GroupStore sync', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('refresh reads the union of interests once', async () => {
    const { fake, g } = store();
    g.watch(() => ['event.2026-12', 'event.repeating']);
    g.watch(() => ['event.2026-12', 'event.2027-01']);
    await g.refresh();
    expect([...fake.bucketReads].sort()).toEqual(
      ['event.2026-12', 'event.2027-01', 'event.repeating', `response.${b64(fake.myPubKey)}`].sort(),
    );
  });

  it('a hidden page reads every 120 s, and at once when it shows again', async () => {
    vi.useFakeTimers();
    const doc = new EventTarget();
    vi.stubGlobal('document', doc);
    const { fake, g } = store();
    g.visible = () => false;
    const stop = g.watch(() => ['event.2026-12']);
    const reads = () => fake.bucketReads.filter((b) => b === 'event.2026-12').length;
    await vi.advanceTimersByTimeAsync(90_000);
    expect(reads()).toBe(0);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(reads()).toBe(1);
    g.visible = () => true;
    doc.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(reads()).toBe(2);
    stop();
  });

  it('a signal received while hidden starts a read', async () => {
    vi.useFakeTimers();
    const { fake, g } = store();
    g.visible = () => false;
    const stop = g.watch(() => ['event.2026-12']);
    fake.emit({ type: 'Changed', items: [makeItem(6, 1, ev('one'))] });
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.bucketReads).toContain('event.2026-12');
    stop();
  });

  it('stopping during an in-flight confirm read leaves no timer', async () => {
    vi.useFakeTimers();
    const { fake, g } = store();
    const stop = g.watch(() => []);
    let release!: () => void;
    fake.getItem = async () => {
      await new Promise<void>((r) => (release = r));
      return null;
    };
    fake.emit({ type: 'Changed', items: [makeItem(6, 1, ev('one'))] });
    await vi.advanceTimersByTimeAsync(2_000);
    stop();
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('many refreshes during a read all resolve and none are left pending', async () => {
    const { g } = store();
    const stop = g.watch(() => ['event.2026-12']);
    await Promise.all([g.refresh(), g.refresh(), g.refresh(), g.refresh()]);
    expect(g['pending']).toHaveLength(0);
    stop();
  });

  it('reads on a timer while the page is visible', async () => {
    vi.useFakeTimers();
    const { fake, g } = store();
    g.visible = () => true;
    const stop = g.watch(() => ['event.2026-12']);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fake.bucketReads).toContain('event.2026-12');
    stop();
  });

  it('the last unwatch stops the signal subscription', () => {
    const { fake, g } = store();
    const a = g.watch(() => []);
    const b = g.watch(() => []);
    a();
    fake.emit({ type: 'Changed', items: [makeItem(6, 1, ev('one'))] });
    expect(titles(g)).toEqual(['one']);
    b();
    fake.emit({ type: 'Changed', items: [makeItem(7, 1, ev('two'))] });
    expect(titles(g)).toEqual(['one']);
  });

  it('two watchers subscribe to the signal once', () => {
    const { fake, g } = store();
    g.watch(() => []);
    g.watch(() => []);
    let publishes = 0;
    g.items.subscribe(() => publishes++)();
    publishes = 0;
    const unsub = g.items.subscribe(() => publishes++);
    publishes = 0;
    fake.emit({ type: 'Changed', items: [makeItem(6, 1, ev('one'))] });
    unsub();
    expect(publishes).toBe(1);
  });

  it('after the last unwatch no timer fires a publish', async () => {
    vi.useFakeTimers();
    const { fake, g } = store();
    const stop = g.watch(() => []);
    fake.emit({ type: 'Changed', items: [makeItem(6, 1, ev('one'))] });
    stop();
    let publishes = 0;
    const unsub = g.items.subscribe(() => publishes++);
    publishes = 0;
    await vi.advanceTimersByTimeAsync(120_000);
    unsub();
    expect(publishes).toBe(0);
    expect(fake.itemReads).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a replaced overlay keeps one expiry timer', () => {
    vi.useFakeTimers();
    const { g } = store();
    g.watch(() => []);
    const first = makeItem(6, 1, ev('one'));
    const second = { ...first, latest: new Uint8Array(39).fill(40), timestamp: 2 };
    const before = vi.getTimerCount();
    g.mergeSignal([first]);
    g.mergeSignal([second]);
    expect(vi.getTimerCount() - before).toBe(1);
  });

  it('confirmed holds reads and own writes, not signal items', async () => {
    const { fake, g } = store();
    g.merge([makeItem(5, 1, ev('read'))]);
    g.mergeSignal([makeItem(6, 1, ev('signal'))]);
    expect(get(g.confirmed).size).toBe(1);
    expect(get(g.items).size).toBe(2);
  });
});

describe('GroupStore writes of any kind', () => {
  it('createOther writes the kind with the rule Creator, links the buckets and signals', async () => {
    const { fake, g } = store();
    const item = await g.createOther('block', '{"v":1}', ['block.2026-12']);
    expect(fake.created[0]).toMatchObject({ kind: 'block', edit: 'Creator', people: [], content: '{"v":1}', buckets: ['block.2026-12'] });
    expect(fake.notified[0].signal.type).toBe('Changed');
    expect(get(g.items).size).toBe(1);
    expect(item.record.kind).toBe('block');
  });

  it('updateOther points at the latest revision and adds the buckets', async () => {
    const { fake, g } = store();
    const item = await g.createOther('busy', '{"v":1}', ['busy.2026-12']);
    await g.updateOther(item, '{"v":1,"a":1}', ['busy.2027-01']);
    expect(fake.updated[0]).toMatchObject({ root: item.root, previous: item.latest, content: '{"v":1,"a":1}', add_buckets: ['busy.2027-01'] });
    expect(fake.notified.length).toBe(2);
  });
});

describe('GroupStore between windows', () => {
  /** Two windows of one person: two stores on one node, both watching. */
  function twoWindows() {
    const fake = new FakeTempo();
    const directory = { members: async () => [peer, fake.myPubKey], nickname: async () => undefined };
    const a = new GroupStore(meta, fake.asClient(), directory);
    const b = new GroupStore(meta, fake.asClient(), directory);
    a.watch(() => []);
    b.watch(() => []);
    return { fake, a, b };
  }

  it('shows a write of one window in the other window at once, as confirmed', async () => {
    const { fake, a, b } = twoWindows();
    const created = await a.createEvent(ev('From A'), { edit: 'Anyone', people: [] });
    expect(fake.announced).toHaveLength(1);
    expect(titles(b)).toEqual(['From A']);
    expect(get(b.items).get(b64(created.root))!.provisional).toBeFalsy();
  });

  it('shows a delete of one window in the other window', async () => {
    const { a, b } = twoWindows();
    const created = await a.createEvent(ev('Gone'), { edit: 'Anyone', people: [] });
    await a.deleteEvent(currentItem(get(a.items), created));
    expect(get(b.items).get(b64(created.root))?.deleted).toBe(true);
  });

  it('announces the writes of a batch once, at its end', async () => {
    const { fake, a, b } = twoWindows();
    await a.batch(async () => {
      await a.createEvent(ev('One'), { edit: 'Anyone', people: [] });
      await a.createEvent(ev('Two'), { edit: 'Anyone', people: [] });
      expect(titles(b)).toEqual([]);
    });
    expect(fake.announced).toHaveLength(1);
    expect(titles(b).sort()).toEqual(['One', 'Two']);
  });
});
