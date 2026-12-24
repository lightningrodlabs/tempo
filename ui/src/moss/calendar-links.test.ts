import { describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { stringifyWal, type WAL } from '@theweave/api';
import { GroupStore } from '../store/group-store';
import { FakeTempo, makeItem } from '../store/fake';
import { LINKS_BUCKET, LINKS_KIND, linkItems, linksOf, saveLinks } from './calendar-links';

const wal = (n: number): WAL => ({ hrl: [new Uint8Array(39).fill(n), new Uint8Array(39).fill(n + 1)] });
const str = (n: number) => stringifyWal(wal(n));

function store() {
  const fake = new FakeTempo();
  const g = new GroupStore({ id: 'g', name: 'G', color: '#000' }, fake.asClient(), { members: async () => [], nickname: async () => undefined });
  return { fake, g };
}
function record(rootByte: number, wals: string[]) {
  const item = makeItem(rootByte, 1, { wals });
  item.record.kind = LINKS_KIND;
  return item;
}

describe('calendar links', () => {
  it('reads the union of the link records, and no other kind', () => {
    const { g } = store();
    g.merge([record(6, [str(1), str(2)]), record(5, [str(2), str(3)]), makeItem(7, 1, { wals: [str(4)] })]);
    const records = linkItems(get(g.items));
    expect(records.length).toBe(2);
    expect(linksOf(records).map((w) => stringifyWal(w))).toEqual([str(2), str(3), str(1)]);
  });

  it('skips content and links that do not decode', () => {
    const bad = record(5, ['not a link', str(1)]);
    const broken = record(6, []);
    broken.record.content = '{';
    expect(linksOf([bad, broken]).length).toBe(1);
  });

  it('creates the record for the first asset, which anyone may edit', async () => {
    const { fake, g } = store();
    await saveLinks(g, []);
    expect(fake.created.length).toBe(0);
    await saveLinks(g, [wal(1)]);
    expect(fake.created[0]).toMatchObject({ kind: LINKS_KIND, edit: 'Anyone', buckets: [LINKS_BUCKET], content: JSON.stringify({ wals: [str(1)] }) });
  });

  it('updates the one record after that', async () => {
    const { fake, g } = store();
    await saveLinks(g, [wal(1)]);
    await saveLinks(g, [wal(1), wal(2)]);
    expect(fake.created.length).toBe(1);
    expect(fake.updated[0].content).toBe(JSON.stringify({ wals: [str(1), str(2)] }));
    expect(linksOf(linkItems(get(g.items))).length).toBe(2);
  });

  it('writes the list to the first of several records and deletes the others', async () => {
    const { fake, g } = store();
    const records = [record(6, [str(1)]), record(5, [str(2)])];
    // The fake keeps the kind of the records it knows, as the zome does.
    fake.createdItems.push(...records);
    g.merge(records);
    await saveLinks(g, [wal(2)]);
    expect(fake.updated.length).toBe(1);
    expect(fake.updated[0].root[0]).toBe(5);
    expect(fake.deleted.length).toBe(1);
    expect(linksOf(linkItems(get(g.items))).map((w) => stringifyWal(w))).toEqual([str(2)]);
  });
});
