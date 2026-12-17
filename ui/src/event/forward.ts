import { encodeHashToBase64 } from '@holochain/client';
import type { Item } from '../tempo/client';
import { parseEvent } from './model';

/** The most successor links that `followForward` follows. */
export const MAX_STEPS = 50;

/** The successor bucket of the record `root` (base64): the records that replace it link there. */
export const successorBucket = (root: string) => `successor.${root}`;

const newest = (items: Item[]) => items.reduce<Item | undefined>((a, b) => (!a || b.timestamp > a.timestamp ? b : a), undefined);

/**
 * The root (base64) that an old link to `root` should open now. It follows the records that
 * replace each record, as `successors` returns them. A deleted record always moves on. Without an
 * occurrence it moves to the newest successor. With an occurrence key before the successor's
 * start, it stays, because that occurrence belongs to the earlier part of a split series.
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
    const next = newest(await successors(current));
    if (!next) break;
    const start = parseEvent(next.record.content)?.start;
    if (!gone && occurrence !== undefined && start !== undefined && occurrence < start) break;
    const key = encodeHashToBase64(next.root);
    if (seen.has(key)) break;
    seen.add(key);
    current = key;
    gone = next.deleted;
  }
  return current;
}
