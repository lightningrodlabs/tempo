import { encodeHashToBase64, type AgentPubKey } from '@holochain/client';
import { Temporal } from 'temporal-polyfill';
import type { Item } from '../tempo/client';
import { parseEvent, type EventContent } from '../event/model';
import { isRepeating, occurrenceAt, occurrences } from '../event/repeat';
import { rootsOf, statusOf } from '../event/response';
import { WORKING_HOURS, parseBlock, parseBusy, type BusyContent, type TimeFields } from './model';

/** The confirmed items of one other group. */
export interface Source { groupId: string; groupName: string; items: Item[] }
/** One copy before its source is hashed. `key` is `<groupId>|<root>|<occurrence or empty>`. */
export interface Wanted { key: string; content: Omit<BusyContent, 'source'> }
export const HORIZON_DAYS = 90;

const sameKey = (a: Uint8Array, b: Uint8Array) => encodeHashToBase64(a) === encodeHashToBase64(b);

/** The time fields of `t`: `tz` for a timed record, `allDay` for an all-day one. */
function timeFields(t: TimeFields, exdates = t.exdates): TimeFields {
  const out: TimeFields = { start: t.start, end: t.end };
  if (t.allDay) out.allDay = true;
  else if (t.tz !== undefined) out.tz = t.tz;
  if (t.rrule !== undefined) out.rrule = t.rrule;
  if (exdates && exdates.length) out.exdates = exdates;
  return out;
}

/** Whether `e` ends after `from`. An all-day `e` ends after `today` if its exclusive end is later. */
function endsAfter(e: TimeFields, from: Temporal.Instant, today: Temporal.PlainDate): boolean {
  if (e.allDay) return Temporal.PlainDate.compare(Temporal.PlainDate.from(e.end), today) > 0;
  return Temporal.Instant.compare(Temporal.PlainDateTime.from(e.end).toZonedDateTime(e.tz!).toInstant(), from) > 0;
}

function overlaps(e: EventContent, from: Temporal.Instant, to: Temporal.Instant): boolean {
  try {
    const start = Temporal.PlainDateTime.from(e.start).toZonedDateTime(e.tz!).toInstant();
    const end = Temporal.PlainDateTime.from(e.end).toZonedDateTime(e.tz!).toInstant();
    return Temporal.Instant.compare(start, to) < 0 && Temporal.Instant.compare(end, from) > 0;
  } catch {
    return false;
  }
}

/** The occurrence keys whose override changes the start or the end. */
function movedKeys(e: EventContent): string[] {
  return Object.entries(e.overrides ?? {})
    .filter(([, o]) => 'start' in o || 'end' in o)
    .map(([k]) => k);
}

function eventCopies(item: Item, items: Item[], me: AgentPubKey, from: Temporal.Instant, to: Temporal.Instant): { occurrence: string; content: Omit<BusyContent, 'source'> }[] {
  const e = parseEvent(item.record.content);
  if (!e || e.allDay) return [];
  const created = sameKey(item.record.creator, me);
  const invited = !!e.everyone || item.record.people.some((p) => sameKey(p, me));
  if (!created && !invited) return [];
  const roots = rootsOf(item);
  const series = statusOf(items, roots, me);
  if (series === 'declined') return [];
  const level = created || series === 'accepted' ? 'absolute' : 'tentative';
  if (!isRepeating(e)) {
    if (!occurrences(e, from, to).length) return [];
    return [{ occurrence: '', content: { v: 1, level, ...timeFields(e) } }];
  }
  const inWindow = occurrences(e, from, to);
  if (!inWindow.length) return [];
  const moved = movedKeys(e);
  const own = new Set(e.exdates ?? []);
  const declined = inWindow.map((o) => o.key).filter((k) => statusOf(items, roots, me, k) === 'declined');
  const exdates = [...new Set([...own, ...declined, ...moved])].sort();
  const out: { occurrence: string; content: Omit<BusyContent, 'source'> }[] = [
    { occurrence: '', content: { v: 1, level, ...timeFields(e, exdates) } },
  ];
  for (const key of moved) {
    if (own.has(key) || statusOf(items, roots, me, key) === 'declined') continue;
    const o = occurrenceAt(e, key).event;
    if (o.allDay || !overlaps({ ...o, tz: e.tz }, from, to)) continue;
    out.push({ occurrence: key, content: { v: 1, level, start: o.start, end: o.end, tz: e.tz } });
  }
  return out;
}

function blockCopy(item: Item, me: AgentPubKey, from: Temporal.Instant, today: Temporal.PlainDate): Omit<BusyContent, 'source'> | undefined {
  if (!sameKey(item.record.creator, me)) return undefined;
  const b = parseBlock(item.record.content);
  if (!b) return undefined;
  if (!b.rrule && !endsAfter(b, from, today)) return undefined;
  const out: Omit<BusyContent, 'source'> = { v: 1, level: b.level, ...timeFields(b) };
  if (b.category === WORKING_HOURS) out.outside = true;
  return out;
}

/** The busy copies that one group needs, from the viewer's time in the `sources`. */
export function wantedBusy(sources: Source[], me: AgentPubKey, today: Temporal.PlainDate, tz: string, showGroup: boolean): Wanted[] {
  const from = today.toZonedDateTime(tz).toInstant();
  const to = today.add({ days: HORIZON_DAYS }).toZonedDateTime(tz).toInstant();
  const out: Wanted[] = [];
  for (const s of sources) {
    const add = (item: Item, occurrence: string, content: Omit<BusyContent, 'source'>) => {
      if (showGroup) content.group = s.groupName;
      out.push({ key: `${s.groupId}|${encodeHashToBase64(item.root)}|${occurrence}`, content });
    };
    for (const item of s.items) {
      if (item.deleted) continue;
      if (item.record.kind === 'event') {
        for (const c of eventCopies(item, s.items, me, from, to)) add(item, c.occurrence, c.content);
      } else if (item.record.kind === 'block') {
        const c = blockCopy(item, me, from, today);
        if (c) add(item, '', c);
      }
    }
  }
  return out;
}

/** SHA-256 of `salt|key`, as base64url, first 22 characters. */
export async function sourceId(salt: string, key: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}|${key}`)));
  let text = '';
  for (const b of digest) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '').slice(0, 22);
}

export interface Reconcile { create: BusyContent[]; update: { item: Item; content: BusyContent }[]; remove: Item[] }

const BUSY_FIELDS = ['v', 'start', 'end', 'tz', 'allDay', 'rrule', 'exdates', 'level', 'source', 'outside', 'group'];

/** The known fields of `c` as JSON with sorted keys and no undefined values. Unknown fields do not count. */
function canonical(c: BusyContent): string {
  const out: Record<string, unknown> = {};
  for (const k of [...BUSY_FIELDS].sort()) if (c[k] !== undefined) out[k] = c[k];
  return JSON.stringify(out);
}

/** `mine` are the viewer's own busy items of the target group. */
export function reconcile(wanted: BusyContent[], mine: Item[]): Reconcile {
  const result: Reconcile = { create: [], update: [], remove: [] };
  const bySource = new Map<string, { item: Item; content: BusyContent }[]>();
  for (const item of mine) {
    const content = parseBusy(item.record.content);
    if (!content) {
      result.remove.push(item);
      continue;
    }
    const list = bySource.get(content.source) ?? [];
    list.push({ item, content });
    bySource.set(content.source, list);
  }
  const kept = new Map<string, { item: Item; content: BusyContent }>();
  for (const [source, list] of bySource) {
    list.sort((a, b) => a.item.timestamp - b.item.timestamp || encodeHashToBase64(a.item.root).localeCompare(encodeHashToBase64(b.item.root)));
    kept.set(source, list[0]);
    result.remove.push(...list.slice(1).map((l) => l.item));
  }
  const wantedSources = new Set<string>();
  for (const w of wanted) {
    wantedSources.add(w.source);
    const have = kept.get(w.source);
    if (!have) result.create.push(w);
    else if (canonical(have.content) !== canonical(w)) result.update.push({ item: have.item, content: w });
  }
  for (const [source, have] of kept) if (!wantedSources.has(source)) result.remove.push(have.item);
  return result;
}
