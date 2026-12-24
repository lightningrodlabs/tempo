import { get } from 'svelte/store';
import { deStringifyWal, stringifyWal, type WAL } from '@theweave/api';
import type { GroupStore } from '../store/group-store';
import type { Item } from '../tempo/client';

/**
 * The assets attached to a group's calendar. They are one record of the group, which any member
 * may change. Two members who add the first asset at the same time make two records: all of
 * them are shown, and the next save leaves one.
 */
export const LINKS_KIND = 'links';
/** The one bucket of the record, so every member finds it with one read. */
export const LINKS_BUCKET = 'links';

/** The link records among `items`, in the same order for every member. */
export function linkItems(items: Map<string, Item>): Item[] {
  return [...items.entries()]
    .filter(([, i]) => !i.deleted && i.record.kind === LINKS_KIND)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, i]) => i);
}

/** The link strings of all `records`, each one time. Content that does not parse gives none. */
function stringsOf(records: Item[]): string[] {
  const out = new Set<string>();
  for (const r of records) {
    try {
      const wals = JSON.parse(r.record.content)?.wals;
      if (Array.isArray(wals)) for (const w of wals) if (typeof w === 'string') out.add(w);
    } catch {
      // A record that does not parse holds no links.
    }
  }
  return [...out];
}

/** The assets of `records`, skipping links that do not decode. */
export function linksOf(records: Item[]): WAL[] {
  const wals: WAL[] = [];
  for (const s of stringsOf(records)) {
    try {
      wals.push(deStringifyWal(s));
    } catch {
      // A link that does not decode is skipped.
    }
  }
  return wals;
}

/** Makes `wals` the assets of the group's calendar: the first record holds them, the others go. */
export async function saveLinks(group: GroupStore, wals: WAL[]): Promise<void> {
  const records = linkItems(get(group.items));
  const content = JSON.stringify({ wals: [...new Set(wals.map((w) => stringifyWal(w)))] });
  await group.batch(async () => {
    if (records.length === 0) {
      if (wals.length > 0) await group.createOther(LINKS_KIND, content, [LINKS_BUCKET], 'Anyone');
      return;
    }
    if (records.length > 1 || records[0].record.content !== content) await group.updateOther(records[0], content, []);
    for (const extra of records.slice(1)) await group.deleteEvent(extra);
  });
}
