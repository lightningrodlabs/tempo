import { Temporal } from 'temporal-polyfill';
import { encodeHashToBase64 } from '@holochain/client';
import type { CalendarItem } from '../event/schedulex';
import type { EventContent } from '../event/model';
import { parseEvent } from '../event/model';
import type { Item } from '../tempo/client';
import { eventBuckets, REPEATING_BUCKET } from '../store/group-store';
import { toViewer } from '../event/time';

/** Whether the occurrence `e` overlaps [from, to). All-day dates count as days in `viewerTz`. */
function overlaps(e: EventContent, range: { from: Temporal.Instant; to: Temporal.Instant }, viewerTz: string): boolean {
  const { start, end } = toViewer(e, viewerTz);
  if (start instanceof Temporal.PlainDate && end instanceof Temporal.PlainDate) {
    const first = range.from.toZonedDateTimeISO(viewerTz).toPlainDate();
    const last = range.to.toZonedDateTimeISO(viewerTz).toPlainDate();
    return Temporal.PlainDate.compare(start, last) < 0 && Temporal.PlainDate.compare(end, first) > 0;
  }
  const s = (start as Temporal.ZonedDateTime).toInstant();
  const t = (end as Temporal.ZonedDateTime).toInstant();
  return Temporal.Instant.compare(s, range.to) < 0 && Temporal.Instant.compare(t, range.from) > 0;
}

/**
 * One entry per series, with the series content. Occurrences of a series and busy boxes add
 * nothing. With `range`, only events with an occurrence in it. An event that two groups hold
 * is written once, as a file holds one event per uid.
 */
export function visibleEvents(
  items: CalendarItem[],
  range?: { from: Temporal.Instant; to: Temporal.Instant },
  viewerTz = 'UTC',
): EventContent[] {
  const seen = new Set<string>();
  const out: EventContent[] = [];
  for (const i of items) {
    if (range && !overlaps(i.event, range, viewerTz)) continue;
    const key = i.series.uid ? `uid/${i.series.uid}` : `${i.groupId}/${encodeHashToBase64(i.item.root)}`;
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
  buckets.add(REPEATING_BUCKET);
  return [...buckets];
}

/** The name of an export file, such as `tempo-2027-03-01.ics`. */
export function fileName(today: Temporal.PlainDate): string {
  return `tempo-${today.toString()}.ics`;
}
