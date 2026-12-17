import { encodeHashToBase64 } from '@holochain/client';
import type { Item } from '../tempo/client';
import { parseEvent } from './model';

/** The most successor links that `followForward` follows. */
export const MAX_STEPS = 50;

/** The successor bucket of the record `root` (base64): the records that replace it link there. */
export const successorBucket = (root: string) => `successor.${root}`;

const newest = (items: Item[]) => items.reduce<Item | undefined>((a, b) => (!a || b.timestamp > a.timestamp ? b : a), undefined);
const day = (key: string) => key.slice(0, 10);

/**
 * The successor that holds `occurrence`: among those whose start date is not after the
 * occurrence's date, the one with the latest start, the newest on a tie.
 */
function holding(items: Item[], occurrence: string): Item | undefined {
  let best: { item: Item; start: string } | undefined;
  for (const item of items) {
    const start = parseEvent(item.record.content)?.start;
    if (start === undefined || day(start) > day(occurrence)) continue;
    if (!best || start > best.start || (start === best.start && item.timestamp > best.item.timestamp)) best = { item, start };
  }
  return best?.item;
}

/**
 * The root (base64) that an old link to `root` should open now. It follows the records that
 * replace each record, as `successors` returns them. Without an occurrence it moves to the newest
 * successor. With an occurrence it compares dates only: it moves to the successor that holds the
 * occurrence (see `holding`). If none does, it stays, unless the record is deleted, which moves to
 * the newest successor.
 * `deleted` tells whether `root` itself is deleted. The successors carry their own flag.
 * It stops at a record without a successor, at a root it has seen, or after 50 steps.
 */
export async function followForward(
  root: string,
  successors: (root: string) => Promise<Item[]>,
  occurrence?: string,
  deleted?: (root: string) => Promise<boolean>,
): Promise<string> {
  let current = root;
  let gone = deleted ? await deleted(root) : false;
  const seen = new Set([root]);
  for (let step = 0; step < MAX_STEPS; step++) {
    const list = await successors(current);
    const next = occurrence === undefined ? newest(list) : holding(list, occurrence) ?? (gone ? newest(list) : undefined);
    if (!next) break;
    const key = encodeHashToBase64(next.root);
    if (seen.has(key)) break;
    seen.add(key);
    current = key;
    gone = next.deleted;
  }
  return current;
}
