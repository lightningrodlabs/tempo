import { encodeHashToBase64, type AgentPubKey } from '@holochain/client';
import { Temporal } from 'temporal-polyfill';
import type { EventContent } from '../event/model';
import { occurrences } from '../event/repeat';
import type { Item } from '../tempo/client';
import type { Hidden } from '../settings';
import { levelOf, parseBlock, parseBusy, timeOf, WORKING_HOURS, type BlockContent, type Level, type TimeFields } from './model';

/** One occurrence of a block or a busy record, as the calendar draws it. */
export interface TimeBox { groupId: string; item: Item; occurrence: string; time: EventContent; level: Level; label?: string }
export interface Range { from: Temporal.Instant; to: Temporal.Instant }

/** A live block or busy record, decoded. */
interface Timed { item: Item; mine: boolean; content: TimeFields & { level: string }; label?: string; hours: boolean; copy: boolean }

function timedOf(items: Iterable<Item>, me: AgentPubKey): Timed[] {
  const mine = encodeHashToBase64(me);
  const out: Timed[] = [];
  for (const item of items) {
    if (item.deleted) continue;
    const own = encodeHashToBase64(item.record.creator) === mine;
    if (item.record.kind === 'block') {
      const b = parseBlock(item.record.content);
      if (b) out.push({ item, mine: own, content: b, label: b.category, hours: b.category === WORKING_HOURS, copy: false });
    } else if (item.record.kind === 'busy') {
      const b = parseBusy(item.record.content);
      if (b) out.push({ item, mine: own, content: b, label: b.group, hours: b.outside === true, copy: true });
    }
  }
  return out;
}

/** The viewer's live blocks that decode, with their items. */
export function ownBlocks(items: Iterable<Item>, me: AgentPubKey): { item: Item; block: BlockContent }[] {
  return timedOf(items, me)
    .filter((t) => t.mine && !t.copy)
    .map((t) => ({ item: t.item, block: t.content as BlockContent }));
}

function boxesOf(groupId: string, list: Timed[], range: Range, label: (t: Timed) => string | undefined): TimeBox[] {
  return list.flatMap((t) =>
    occurrences(timeOf(t.content), range.from, range.to).map((o) => {
      const box: TimeBox = { groupId, item: t.item, occurrence: o.key, time: o.event, level: levelOf(t.content.level) };
      const l = label(t);
      if (l !== undefined) box.label = l;
      return box;
    }),
  );
}

/** Busy records and blocks of other people. Without working hours and `outside` records. `label` is the busy `group`. */
export function othersBoxes(groupId: string, items: Iterable<Item>, me: AgentPubKey, range: Range): TimeBox[] {
  const list = timedOf(items, me).filter((t) => !t.mine && !t.hours);
  return boxesOf(groupId, list, range, (t) => (t.copy ? t.label : undefined));
}

/** The viewer's blocks, and with `withCopies` also their busy copies. Without working hours. `label` is the category. */
export function ownBands(groupId: string, items: Iterable<Item>, me: AgentPubKey, range: Range, withCopies: boolean): TimeBox[] {
  const list = timedOf(items, me).filter((t) => t.mine && !t.hours && (withCopies || !t.copy));
  return boxesOf(groupId, list, range, (t) => t.label);
}

/** The instants of an occurrence. An all-day occurrence counts as UTC days, as it has no zone. */
function instantsOf(e: EventContent): Range {
  const at = (s: string) =>
    e.allDay
      ? Temporal.PlainDate.from(s).toZonedDateTime('UTC').toInstant()
      : Temporal.PlainDateTime.from(s).toZonedDateTime(e.tz!).toInstant();
  return { from: at(e.start), to: at(e.end) };
}

const before = (a: Temporal.Instant, b: Temporal.Instant) => Temporal.Instant.compare(a, b) < 0;

/** The time in `range` outside the viewer's working hours. Empty when the viewer has none. */
export function outsideHours(items: Iterable<Item>, me: AgentPubKey, range: Range, withCopies: boolean): Range[] {
  const hours = timedOf(items, me).filter((t) => t.mine && t.hours && (withCopies || !t.copy));
  if (hours.length === 0) return [];
  const spans = hours
    .flatMap((t) => occurrences(timeOf(t.content), range.from, range.to).map((o) => instantsOf(o.event)))
    .sort((a, b) => Temporal.Instant.compare(a.from, b.from));
  const out: Range[] = [];
  let cursor = range.from;
  for (const s of spans) {
    if (before(cursor, s.from)) out.push({ from: cursor, to: before(s.from, range.to) ? s.from : range.to });
    if (before(cursor, s.to)) cursor = s.to;
    if (!before(cursor, range.to)) return out;
  }
  out.push({ from: cursor, to: range.to });
  return out;
}

/** Without the items of hidden groups and of hidden creators. */
export function visible<T extends { groupId: string; item: Item }>(list: T[], hidden: Hidden): T[] {
  if (hidden.groups.length === 0 && hidden.people.length === 0) return list;
  const groups = new Set(hidden.groups);
  const people = new Set(hidden.people);
  return list.filter((x) => !groups.has(x.groupId) && !people.has(encodeHashToBase64(x.item.record.creator)));
}
