import { encodeHashToBase64, type AgentPubKey } from '@holochain/client';
import { Temporal } from 'temporal-polyfill';
import { levelOf, parseBlock, parseBusy, timeOf, WORKING_HOURS, type Level, type TimeFields } from '../busy/model';
import { outsideHours } from '../busy/view';
import { parseEvent, type EventContent } from '../event/model';
import { occurrences } from '../event/repeat';
import { rootsOf, statusOf } from '../event/response';
import { dayLabel, monthBuckets } from '../event/time';
import type { Item } from '../tempo/client';

/** Epoch milliseconds. The end is exclusive. */
export interface Span { start: number; end: number; level: Level }
export interface Slot { start: Temporal.Instant; end: Temporal.Instant; clear: boolean }
export const MAX_SLOTS = 6;
export const MAX_LANES = 20;
/** The hours of a day that the lanes show and the slots use. */
export const DAY_START = 8;
export const DAY_END = 20;
const STEP_MINUTES = 30;
const DAYS = 3;

/** The instants of a timed occurrence, or of an all-day one as its local days in `tz`. */
function spanOf(e: EventContent, tz: string): { start: number; end: number } {
  const at = (s: string) =>
    e.allDay
      ? Temporal.PlainDate.from(s).toZonedDateTime(tz).epochMilliseconds
      : Temporal.PlainDateTime.from(s).toZonedDateTime(e.tz!).epochMilliseconds;
  return { start: at(e.start), end: at(e.end) };
}

/** The time of `agent` in one group between `from` and `to`. `skipRoot` is the event in the form. */
export function personSpans(items: Iterable<Item>, agent: AgentPubKey, from: Temporal.Instant, to: Temporal.Instant, tz: string, skipRoot?: string): Span[] {
  const me = encodeHashToBase64(agent);
  const list = [...items];
  const out: Span[] = [];
  const push = (e: EventContent, level: Level) => {
    const s = spanOf(e, tz);
    const start = Math.max(s.start, from.epochMilliseconds);
    const end = Math.min(s.end, to.epochMilliseconds);
    if (start < end) out.push({ start, end, level });
  };
  for (const item of list) {
    if (item.deleted || encodeHashToBase64(item.root) === skipRoot) continue;
    const own = encodeHashToBase64(item.record.creator) === me;
    const kind = item.record.kind;
    if (kind === 'event') {
      const e = parseEvent(item.record.content);
      if (!e || e.allDay) continue;
      const invited = item.record.people.some((p) => encodeHashToBase64(p) === me);
      if (!own && !invited && !e.everyone) continue;
      const roots = rootsOf(item);
      for (const o of occurrences(e, from, to)) {
        if (o.event.allDay) continue;
        const status = own ? 'accepted' : statusOf(list, roots, agent, o.key);
        if (status === 'declined') continue;
        push(o.event, status === 'accepted' ? 'absolute' : 'tentative');
      }
    } else if ((kind === 'block' || kind === 'busy') && own) {
      const b = kind === 'block' ? parseBlock(item.record.content) : parseBusy(item.record.content);
      if (!b) continue;
      const hours = 'category' in b ? b.category === WORKING_HOURS : b.outside === true;
      if (hours) continue;
      for (const o of occurrences(timeOf(b as TimeFields), from, to)) push(o.event, levelOf(b.level));
    }
  }
  for (const r of outsideHours(list, agent, { from, to }, true)) {
    if (Temporal.Instant.compare(r.from, r.to) < 0) out.push({ start: r.from.epochMilliseconds, end: r.to.epochMilliseconds, level: 'prefer-not' });
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end);
}

const atHour = (day: Temporal.PlainDate, tz: string, hour: number) =>
  day.toPlainDateTime(Temporal.PlainTime.from({ hour })).toZonedDateTime(tz).toInstant();

/** Slots in the three days from `day`. */
export function freeSlots(lanes: Span[][], day: Temporal.PlainDate, tz: string, minutes: number, now: Temporal.Instant): Slot[] {
  const spans = lanes.flat();
  const clear: Slot[] = [];
  const others: Slot[] = [];
  for (let d = 0; d < DAYS; d++) {
    const date = day.add({ days: d });
    const close = atHour(date, tz, DAY_END).epochMilliseconds;
    let wall = date.toPlainDateTime(Temporal.PlainTime.from({ hour: DAY_START }));
    for (;;) {
      const start = wall.toZonedDateTime(tz).toInstant();
      const end = start.add({ minutes });
      wall = wall.add({ minutes: STEP_MINUTES });
      if (end.epochMilliseconds > close) break;
      if (Temporal.Instant.compare(start, now) < 0) continue;
      const touched = spans.filter((s) => s.start < end.epochMilliseconds && s.end > start.epochMilliseconds);
      if (touched.some((s) => s.level === 'absolute')) continue;
      (touched.length === 0 ? clear : others).push({ start, end, clear: touched.length === 0 });
    }
  }
  return [...clear, ...others].slice(0, MAX_SLOTS);
}

/** The buckets to watch: the event, busy and block months of the days, the three repeating buckets, and `response.<agent>` for each person. */
export function findBuckets(from: Temporal.PlainDate, to: Temporal.PlainDate, people: AgentPubKey[]): string[] {
  const kinds = ['event', 'busy', 'block'].flatMap((k) => [...monthBuckets(k, from, to), `${k}.repeating`]);
  return [...kinds, ...people.map((p) => `response.${encodeHashToBase64(p)}`)];
}

/** The people of the lanes: the viewer first, then the invited people, or every member with `everyone`. Without repeats. */
export function findPeople(me: AgentPubKey, people: AgentPubKey[], everyone: boolean, members: AgentPubKey[]): AgentPubKey[] {
  const seen = new Set<string>();
  return [me, ...(everyone ? members : people)].filter((a) => {
    const k = encodeHashToBase64(a);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** The position of [start, end) in percent of 08:00 to 20:00 of `day` in `tz`, clipped. Undefined if it is outside. */
export function place(start: number, end: number, day: Temporal.PlainDate, tz: string): { left: number; width: number } | undefined {
  const open = atHour(day, tz, DAY_START).epochMilliseconds;
  const close = atHour(day, tz, DAY_END).epochMilliseconds;
  const a = Math.max(start, open);
  const b = Math.min(end, close);
  if (a >= b) return undefined;
  const pct = (t: number) => Math.round(((t - open) / (close - open)) * 10000) / 100;
  return { left: pct(a), width: pct(b) - pct(a) };
}

const SNAP_MINUTES = 15;

/** The event of `minutes` placed at `fraction` of 08:00 to 20:00 of `day` in `tz`, snapped to 15 minutes, kept inside the hours. */
export function slotAt(day: Temporal.PlainDate, tz: string, minutes: number, fraction: number): Slot {
  const total = (DAY_END - DAY_START) * 60;
  const snapped = Math.round((fraction * total) / SNAP_MINUTES) * SNAP_MINUTES;
  const offset = Math.max(0, Math.min(snapped, total - minutes));
  const start = atHour(day, tz, DAY_START).add({ minutes: offset });
  return { start, end: start.add({ minutes }), clear: false };
}

const wall = (i: Temporal.Instant, tz: string) => i.toZonedDateTimeISO(tz).toPlainDateTime().toString({ smallestUnit: 'minute' });

/** The start and end of a slot as wall times in the zone of the event. */
export function pickTime(slot: Slot, tz: string): { start: string; end: string } {
  return { start: wall(slot.start, tz), end: wall(slot.end, tz) };
}

/** For example "Mon 1 Mar, 14:00-15:30", in `tz`. */
export function slotLabel(slot: Slot, tz: string): string {
  const s = slot.start.toZonedDateTimeISO(tz);
  const e = slot.end.toZonedDateTimeISO(tz);
  const hm = (z: Temporal.ZonedDateTime) => z.toPlainTime().toString({ smallestUnit: 'minute' });
  return `${dayLabel(s.toPlainDate())}, ${hm(s)}-${hm(e)}`;
}

/** The name of a lane: the viewer's name with " (you)", or "You" without a name. Others without a name are "Unknown". */
export function laneLabel(name: string | undefined, isMe: boolean): string {
  if (isMe) return name ? `${name} (you)` : 'You';
  return name ?? 'Unknown';
}

/** The event's instants and its length in minutes. Undefined for an all-day event or one that does not parse. */
export function eventSpan(e: EventContent): { start: Temporal.Instant; end: Temporal.Instant; minutes: number } | undefined {
  if (e.allDay || !e.tz) return undefined;
  try {
    const start = Temporal.PlainDateTime.from(e.start).toZonedDateTime(e.tz).toInstant();
    const end = Temporal.PlainDateTime.from(e.end).toZonedDateTime(e.tz).toInstant();
    const minutes = Math.round((end.epochMilliseconds - start.epochMilliseconds) / 60000);
    return minutes > 0 ? { start, end, minutes } : undefined;
  } catch {
    return undefined;
  }
}

/** The instants from the start of `first` to the end of `last`, in `tz`. */
export function daysRange(first: Temporal.PlainDate, last: Temporal.PlainDate, tz: string): { from: Temporal.Instant; to: Temporal.Instant } {
  return { from: first.toZonedDateTime(tz).toInstant(), to: last.add({ days: 1 }).toZonedDateTime(tz).toInstant() };
}

/** The buckets for the shown day and the three days of the slots, with one day of margin each side for UTC months. */
export function watchedBuckets(shown: Temporal.PlainDate, slotsFrom: Temporal.PlainDate, people: AgentPubKey[]): string[] {
  const first = Temporal.PlainDate.compare(shown, slotsFrom) < 0 ? shown : slotsFrom;
  const lastSlot = slotsFrom.add({ days: DAYS - 1 });
  const last = Temporal.PlainDate.compare(shown, lastSlot) > 0 ? shown : lastSlot;
  return findBuckets(first.subtract({ days: 1 }), last.add({ days: 1 }), people);
}
