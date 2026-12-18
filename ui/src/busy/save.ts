import type { EventContent } from '../event/model';
import type { GroupStore } from '../store/group-store';
import type { Item } from '../tempo/client';
import { parseBlock, recordBuckets, serializeTimed, timeOf, type BlockContent } from './model';

/** Creates the block, or updates `item`. Adds the buckets that a moved block needs. */
export async function saveBlock(group: GroupStore, block: BlockContent, item?: Item): Promise<Item> {
  const me = group.client.myPubKey;
  const wanted = recordBuckets('block', block, me);
  if (!item) return group.createOther('block', serializeTimed(block), wanted);
  const old = parseBlock(item.record.content);
  const had = new Set(old ? recordBuckets('block', old, me) : []);
  return group.updateOther(item, serializeTimed(block, item.record.content), wanted.filter((b) => !had.has(b)));
}

/** An event with the time fields of the block and its category as the title. */
export function eventFrom(block: BlockContent, tz: string): EventContent {
  const e = timeOf(block);
  e.title = block.category;
  if (!block.allDay && e.tz === undefined) e.tz = tz;
  return e;
}

/** The level text to store. A level that this client does not know stays unless the person chose another. */
export function levelToSave(stored: string, chosen: string | undefined): string {
  return chosen ?? stored;
}
