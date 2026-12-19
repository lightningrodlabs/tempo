import type { Temporal } from 'temporal-polyfill';
import { encodeHashToBase64 } from '@holochain/client';
import type { CalendarItem } from '../event/schedulex';
import type { EventContent } from '../event/model';
import { parseEvent } from '../event/model';
import type { Item } from '../tempo/client';
import { eventBuckets } from '../store/group-store';

/** One entry per series, with the series content. Occurrences of a series and busy boxes add nothing. */
export function visibleEvents(items: CalendarItem[]): EventContent[] {
  const seen = new Set<string>();
  const out: EventContent[] = [];
  for (const i of items) {
    const key = `${i.groupId}/${encodeHashToBase64(i.item.root)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(i.series);
  }
  return out;
}

/** The uids of the live events among `items`. */
export function uidsIn(items: Iterable<Item>): Set<string> {
  const uids = new Set<string>();
  for (const item of items) {
    if (item.deleted || item.record.kind !== 'event') continue;
    const uid = parseEvent(item.record.content)?.uid;
    if (uid) uids.add(uid);
  }
  return uids;
}

/** The buckets that the events fall into, without repeats, and the repeating bucket. */
export function importBuckets(events: EventContent[]): string[] {
  const buckets = new Set<string>();
  for (const e of events) for (const b of eventBuckets(e)) buckets.add(b);
  buckets.add(eventBuckets({ rrule: 'FREQ=DAILY' } as EventContent)[0]);
  return [...buckets];
}

/** The name of an export file, such as `tempo-2027-03-01.ics`. */
export function fileName(today: Temporal.PlainDate): string {
  return `tempo-${today.toString()}.ics`;
}
