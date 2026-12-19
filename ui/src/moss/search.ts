import { encodeHashToBase64, type DnaHash } from '@holochain/client';
import { snippetAround, type SearchHit, type SearchMatch, type SearchOptions } from '@theweave/api';
import { Temporal } from 'temporal-polyfill';
import { parseEvent } from '../event/model';
import { monthBuckets } from '../event/time';
import type { Item } from '../tempo/client';
import { eventAssetInfo } from './asset-info';
import { eventWal } from './links';

const KIND = 'event';

/** The event buckets from 12 months back to 12 months ahead, and the repeating bucket. */
export function searchBuckets(today: Temporal.PlainDate): string[] {
  return [...monthBuckets(KIND, today.subtract({ months: 12 }), today.add({ months: 12 })), `${KIND}.repeating`];
}

/** One item per root, in the order first seen. One item can be in several month buckets. */
export function uniqueItems(reads: Item[][]): Item[] {
  const items = new Map<string, Item>();
  for (const item of reads.flat()) if (!items.has(encodeHashToBase64(item.root))) items.set(encodeHashToBase64(item.root), item);
  return [...items.values()];
}

/** Events that contain `filter` in the title, location, description or a tag, newest first. */
export function matchEvents(items: Item[], dna: DnaHash, filter: string, options: SearchOptions): SearchHit[] {
  const needle = filter.trim();
  if (!needle) return [];
  const hits: { timestamp: number; hit: SearchHit }[] = [];
  for (const item of items) {
    if (item.deleted || item.record.kind !== KIND) continue;
    const event = parseEvent(item.record.content);
    if (!event) continue;
    const fields: [string, string | undefined][] = [
      ['Location', event.location],
      ['Description', event.description],
      ['Tags', event.tags?.join(', ')],
    ];
    const matches: SearchMatch[] = [];
    for (const [label, text] of fields) {
      const snippet = text ? snippetAround(text, needle) : undefined;
      if (snippet) matches.push({ label, snippet });
    }
    // The title matches by the same rule as the other fields. Moss shows it as the name of the hit.
    const inTitle = !!event.title && !!snippetAround(event.title, needle);
    if (!inTitle && matches.length === 0) continue;
    const hit: SearchHit = { wal: eventWal(dna, item.root), assetInfo: eventAssetInfo(event), lastModified: Math.floor(item.timestamp / 1000) };
    if (matches.length > 0) {
      hit.matches = matches.slice(0, options.maxMatchesPerHit);
      if (matches.length > hit.matches.length) hit.matchCount = matches.length;
    }
    hits.push({ timestamp: item.timestamp, hit });
  }
  return hits
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, options.limit)
    .map((h) => h.hit);
}
