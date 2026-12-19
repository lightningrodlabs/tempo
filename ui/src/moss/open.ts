import { decodeHashFromBase64, encodeHashToBase64, type ActionHash, type DnaHash } from '@holochain/client';
import type { WAL, WeaveClient } from '@theweave/api';
import type { Readable } from 'svelte/store';
import { Temporal } from 'temporal-polyfill';
import type { GroupStore } from '../store/group-store';
import type { Item } from '../tempo/client';
import { parseEvent, type EventContent } from '../event/model';
import { isRepeating, occurrenceAt, occurrences } from '../event/repeat';
import { toViewer } from '../event/time';
import { eventWal, type Link, type ViewName } from './links';

/** The view and date a link opens. An event link opens the week of today until the event is read. */
export function openAt(link: Link, today: Temporal.PlainDate): { view: ViewName; date: Temporal.PlainDate } {
  if (link.kind === 'event') return { view: 'week', date: today };
  return { view: link.view, date: Temporal.PlainDate.from(link.date) };
}

/** The group that a view link from the toolbar points to: the home group, else the first. */
export function pocketGroup(groups: GroupStore[], homeGroup: string | undefined): GroupStore {
  return groups.find((g) => g.meta.id === homeGroup) ?? groups[0];
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

/** The group whose DNA is the link's DNA, else the first group. Undefined without groups. */
export async function linkGroup(groups: GroupStore[], dna: DnaHash | undefined): Promise<GroupStore | undefined> {
  if (dna) {
    const hashes = await Promise.all(groups.map((g) => g.dnaHash().catch(() => undefined)));
    const i = hashes.findIndex((h) => !!h && sameBytes(h, dna));
    if (i >= 0) return groups[i];
  }
  return groups[0];
}

/** Whether `key` is an occurrence of the repeating event `e`: on its rule and not removed. */
function isOccurrence(e: EventContent, key: string): boolean {
  try {
    const at = e.allDay
      ? Temporal.PlainDate.from(key).toZonedDateTime('UTC').toInstant()
      : Temporal.PlainDateTime.from(key).toZonedDateTime(e.tz!).toInstant();
    const day = { hours: 24 };
    return occurrences(e, at.subtract(day), at.add(day)).some((o) => o.key === key);
  } catch {
    return false;
  }
}

/**
 * The occurrence of a linked event to open: the chosen one of a repeating event, else the first.
 * `date` is its start date in the viewer's zone. Undefined for a deleted item or one that is not an event.
 */
export function linkedEvent(
  item: Item,
  occurrence: string | undefined,
  viewerTz: string,
): { series: EventContent; event: EventContent; occurrence: string; date: Temporal.PlainDate } | undefined {
  if (item.deleted || item.record.kind !== 'event') return undefined;
  const series = parseEvent(item.record.content);
  if (!series) return undefined;
  let key = series.start;
  let event = series;
  if (isRepeating(series)) {
    if (occurrence !== undefined && isOccurrence(series, occurrence)) key = occurrence;
    event = occurrenceAt(series, key).event;
  }
  const start = toViewer(event, viewerTz).start;
  const date = start instanceof Temporal.PlainDate ? start : start.toPlainDate();
  return { series, event, occurrence: key, date };
}

/** The occurrence that an event link names: only a repeating event has one. */
export function pocketOccurrence(series: EventContent | undefined, occurrence: string | undefined): string | undefined {
  return series && isRepeating(series) ? occurrence : undefined;
}

/**
 * Calls `fn` once, with the item `root` the first time `items` holds it. Returns the function
 * that stops waiting.
 */
export function whenItem(items: Readable<Map<string, Item>>, root: ActionHash, fn: (item: Item) => void): () => void {
  const key = encodeHashToBase64(root);
  let done = false;
  let stop: (() => void) | undefined;
  stop = items.subscribe((map) => {
    const item = map.get(key);
    if (done || !item) return;
    done = true;
    stop?.();
    fn(item);
  });
  if (done) stop();
  return () => {
    done = true;
    stop?.();
  };
}

/**
 * The tool id that opens the merged view, read inside one group's calendar. Newer Moss versions
 * send `toolCompatibilityId`. Older ones send the same value as `appletBundleId`. Undefined in
 * the merged view, or when Moss cannot read the applet.
 */
export async function toolId(weave: WeaveClient): Promise<string | undefined> {
  const info = weave.renderInfo as { type: string; appletHash?: Uint8Array };
  if (info.type !== 'applet-view' || !info.appletHash) return undefined;
  try {
    const applet = (await weave.appletInfo(info.appletHash)) as { toolCompatibilityId?: string; appletBundleId?: string } | undefined;
    return applet?.toolCompatibilityId ?? applet?.appletBundleId;
  } catch {
    return undefined;
  }
}

/** Opens one group's own calendar from the merged view. A group's id there is its applet hash. */
export function openGroupMain(weave: WeaveClient, groupId: string): Promise<void> {
  return weave.openAppletMain(decodeHashFromBase64(groupId));
}

/** The pocket link to an event, or to the clicked occurrence of a repeating event. */
export async function eventLink(group: GroupStore, item: Item, series: EventContent | undefined, occurrence: string | undefined): Promise<WAL> {
  return eventWal(await group.dnaHash(), item.root, pocketOccurrence(series, occurrence));
}

/**
 * A setter for a value that arrives later. A result that arrives after a newer call has started is
 * dropped, so a slow first read cannot overwrite a newer value.
 */
export function latestOnly<T>(set: (value: T) => void): (value: Promise<T>) => Promise<void> {
  let calls = 0;
  return async (value) => {
    const call = ++calls;
    const v = await value;
    if (call === calls) set(v);
  };
}
