import { describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { encodeHashToBase64 } from '@holochain/client';
import { GroupStore } from './group-store';
import { FakeTempo, makeItem } from './fake';
import { CHANGED, needsScope, rebase, saveChange, type Change } from './save';
import type { EventContent } from '../event/model';

const meta = { id: 'g1', name: 'Devs', color: '#123456' };
const peer = new Uint8Array(39).fill(9);
const ev = (title: string, extra: Partial<EventContent> = {}): EventContent =>
  ({ v: 1, title, tags: [], start: '2026-12-17T10:00', end: '2026-12-17T11:00', tz: 'UTC', ...extra }) as EventContent;
const daily = (title: string) => ev(title, { rrule: 'FREQ=DAILY' });

function store() {
  const fake = new FakeTempo();
  const g = new GroupStore(meta, fake.asClient(), { members: async () => [peer, fake.myPubKey], nickname: async () => undefined });
  return { fake, g };
}

describe('saveChange', () => {
  it('a create returns the new item', async () => {
    const { g } = store();
    const created = await saveChange(g, { kind: 'create', event: ev('New'), edit: 'Anyone', people: [] });
    expect(created).toBeDefined();
    expect(JSON.parse(created!.record.content).title).toBe('New');
    // The root names the event in links, so the store must hold the created item under it.
    expect(created!.root).toBeInstanceOf(Uint8Array);
    expect(get(g.items).has(encodeHashToBase64(created!.root))).toBe(true);
  });

  it('a rule change replaces the record and keeps the series', async () => {
    const { fake, g } = store();
    const item = makeItem(1, 1, daily('Standup'));
    g.merge([item]);
    const c: Change = { kind: 'update', item, opened: item.latest, series: daily('Standup'), occurrence: '2026-12-17T10:00',
      event: daily('Standup'), edit: 'Creator', people: [] };
    expect(needsScope(c)).toBe(false);
    await saveChange(g, c);
    expect(fake.created.length).toBe(1);
    expect(fake.created[0].edit).toBe('Creator');
    expect(fake.deleted.length).toBe(1);
    expect(JSON.parse(fake.created[0].content).rrule).toBe('FREQ=DAILY');
  });

  it('a repeating update without a scope throws and writes nothing', async () => {
    const { fake, g } = store();
    const item = makeItem(1, 1, daily('Standup'));
    g.merge([item]);
    const c: Change = { kind: 'update', item, series: daily('Standup'), occurrence: '2026-12-17T10:00',
      event: daily('Changed'), edit: 'Anyone', people: [] };
    expect(needsScope(c)).toBe(true);
    await expect(saveChange(g, c)).rejects.toThrow('Choose which events to change');
    expect(fake.created.length + fake.updated.length + fake.deleted.length).toBe(0);
  });

  it('an update of a record that changed since it opened throws CHANGED and writes nothing', async () => {
    const { fake, g } = store();
    const item = makeItem(1, 1, ev('A'));
    const newer = { ...item, latest: new Uint8Array(39).fill(6) };
    g.merge([newer]);
    const c: Change = { kind: 'update', item, opened: item.latest, series: ev('A'), occurrence: '2026-12-17T10:00',
      event: ev('B'), edit: 'Anyone', people: [] };
    await expect(saveChange(g, c)).rejects.toThrow(CHANGED);
    expect(fake.created.length + fake.updated.length + fake.deleted.length).toBe(0);
  });

  it('a drag of a single event updates it', async () => {
    const { fake, g } = store();
    const item = makeItem(1, 1, ev('A'));
    g.merge([item]);
    const moved = ev('A', { start: '2026-12-17T12:00', end: '2026-12-17T13:00' });
    const c: Change = { kind: 'update', item, series: ev('A'), occurrence: '2026-12-17T10:00', event: moved, edit: 'Anyone', people: [] };
    expect(needsScope(c)).toBe(false);
    expect(await saveChange(g, c)).toBeUndefined();
    expect(fake.updated.length).toBe(1);
    expect(JSON.parse(fake.updated[0].content)).toMatchObject({ start: '2026-12-17T12:00', end: '2026-12-17T13:00' });
  });

  it('a delete of one occurrence applies an exdate', async () => {
    const { fake, g } = store();
    const item = makeItem(1, 1, daily('Standup'));
    g.merge([item]);
    const c: Change = { kind: 'delete', item, series: daily('Standup'), occurrence: '2026-12-18T10:00' };
    expect(needsScope(c)).toBe(true);
    await saveChange(g, c, 'this');
    expect(fake.updated.length).toBe(1);
    expect(JSON.parse(fake.updated[0].content).exdates).toContain('2026-12-18T10:00');
    expect(fake.deleted.length).toBe(0);
  });
});

describe('rebase', () => {
  it('moves an update onto the newer record, so it saves over it', async () => {
    const { fake, g } = store();
    const item = makeItem(1, 1, ev('A'));
    const newer = { ...item, latest: new Uint8Array(39).fill(6), record: { ...item.record, content: JSON.stringify(ev('Theirs')) } };
    g.merge([newer]);
    const c: Change = { kind: 'update', item, opened: item.latest, series: ev('A'), occurrence: '2026-12-17T10:00',
      event: ev('Mine'), edit: 'Anyone', people: [] };
    const r = rebase(c, newer)!;
    expect(r.kind === 'update' && r.opened).toEqual(newer.latest);
    await saveChange(g, r);
    expect(fake.updated.length).toBe(1);
  });
  it('plans a repeating change on the newer series', () => {
    const item = makeItem(1, 1, daily('A'));
    const newer = { ...item, latest: new Uint8Array(39).fill(6), record: { ...item.record, content: JSON.stringify(daily('Theirs')) } };
    const c: Change = { kind: 'update', item, opened: item.latest, series: daily('A'), occurrence: '2026-12-17T10:00',
      event: daily('Mine'), edit: 'Anyone', people: [] };
    const r = rebase(c, newer)!;
    expect(r.kind !== 'create' && r.series.title).toBe('Theirs');
  });
  it('gives nothing when the record was deleted', () => {
    const item = makeItem(1, 1, ev('A'));
    const c: Change = { kind: 'delete', item, opened: item.latest, series: ev('A'), occurrence: '2026-12-17T10:00' };
    expect(rebase(c, { ...item, deleted: true })).toBeUndefined();
  });
});
