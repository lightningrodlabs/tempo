import { encodeHashToBase64, type AgentPubKey } from '@holochain/client';
import { parseEvent, serializeEvent, type EventContent } from '../event/model';
import { isRepeating } from '../event/repeat';
import { bucketsFor } from '../event/time';

export type Level = 'absolute' | 'tentative' | 'prefer-not';
export const WORKING_HOURS = 'working-hours';

/** The time fields of an event. */
export interface TimeFields { start: string; end: string; tz?: string; allDay?: boolean; rrule?: string; exdates?: string[] }
export interface BlockContent extends TimeFields { v: 1; level: string; category: string; [key: string]: unknown }
export interface BusyContent extends TimeFields { v: 1; level: string; source: string; outside?: boolean; group?: string; [key: string]: unknown }

/** The time fields as an event with an empty title, for `occurrences()`. */
export function timeOf(t: TimeFields): EventContent {
  const e: EventContent = { v: 1, title: '', tags: [], start: t.start, end: t.end };
  if (t.tz !== undefined) e.tz = t.tz;
  if (t.allDay !== undefined) e.allDay = t.allDay;
  if (t.rrule !== undefined) e.rrule = t.rrule;
  if (t.exdates !== undefined) e.exdates = t.exdates;
  return e;
}

function parseTimed(json: string, texts: string[]): Record<string, unknown> | undefined {
  let raw: any;
  try {
    raw = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (!raw || typeof raw !== 'object' || raw.v !== 1) return undefined;
  if (texts.some((f) => typeof raw[f] !== 'string')) return undefined;
  const checked = parseEvent(JSON.stringify(timeOf(raw)));
  if (!checked) return undefined;
  const out: Record<string, unknown> = { ...raw };
  for (const f of ['rrule', 'exdates']) {
    if (f in checked) out[f] = checked[f];
    else delete out[f];
  }
  return out;
}

export function parseBlock(json: string): BlockContent | undefined {
  return parseTimed(json, ['level', 'category']) as BlockContent | undefined;
}

export function parseBusy(json: string): BusyContent | undefined {
  return parseTimed(json, ['level', 'source']) as BusyContent | undefined;
}

const TIME_KNOWN = new Set(['v', 'start', 'end', 'tz', 'allDay', 'rrule', 'exdates']);
const KNOWN = {
  block: new Set([...TIME_KNOWN, 'level', 'category']),
  busy: new Set([...TIME_KNOWN, 'level', 'source', 'outside', 'group']),
};

/** The JSON of `next`, with the unknown fields of `previousJson`. */
export function serializeTimed(next: BlockContent | BusyContent, previousJson?: string): string {
  const known = 'category' in next ? KNOWN.block : KNOWN.busy;
  let kept: Record<string, unknown> = {};
  if (previousJson) {
    try {
      const p = JSON.parse(previousJson);
      if (p && typeof p === 'object') kept = Object.fromEntries(Object.entries(p).filter(([k]) => !known.has(k)));
    } catch {
      // Nothing to keep.
    }
  }
  const out: Record<string, unknown> = { ...kept, ...next, v: 1 };
  if (out.allDay) delete out.tz;
  else delete out.allDay;
  return JSON.stringify(out);
}

/** A level that this client does not know counts as 'absolute'. */
export function levelOf(level: string): Level {
  return level === 'tentative' || level === 'prefer-not' ? level : 'absolute';
}

/** `<kind>.repeating` or the month buckets, plus `<kind>.<agent>`. */
export function recordBuckets(kind: 'block' | 'busy', t: TimeFields, author: AgentPubKey): string[] {
  const e = timeOf(t);
  const time = isRepeating(e) ? [`${kind}.repeating`] : bucketsFor(kind, e);
  return [...time, `${kind}.${encodeHashToBase64(author)}`];
}

/** A new block with the time fields of `e`, the level 'absolute' and an empty category. */
export function newBlock(e: EventContent): BlockContent {
  const b: BlockContent = { v: 1, level: 'absolute', category: '', start: e.start, end: e.end };
  if (e.tz !== undefined) b.tz = e.tz;
  if (e.allDay) b.allDay = true;
  if (e.rrule !== undefined) b.rrule = e.rrule;
  if (e.exdates !== undefined) b.exdates = e.exdates;
  return b;
}
