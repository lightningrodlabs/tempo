import { Temporal } from 'temporal-polyfill';
import { isValidZone } from './time';

/**
 * The content of a record of kind `event`, version 1.
 * Timed: `start`/`end` are wall times (`YYYY-MM-DDTHH:mm`) in `tz`.
 * All-day: `allDay` is true, `start`/`end` are dates and `end` is exclusive.
 */
export interface EventContent {
  v: 1;
  title: string;
  description?: string;
  location?: string;
  tags: string[];
  allDay?: boolean;
  start: string;
  end: string;
  tz?: string;
  /** An iCalendar RRULE without DTSTART, for example `FREQ=WEEKLY;BYDAY=MO`. */
  rrule?: string;
  /** Occurrence keys (original starts) that the series skips. */
  exdates?: string[];
  /** Changed fields of single occurrences, by occurrence key. */
  overrides?: Record<string, Partial<EventContent>>;
  /** Invited people outside Moss. */
  external?: { name: string; contact: string }[];
  /** Minutes before the start. The default is [10]. */
  reminders?: number[];
  /** Every member of the group is invited. */
  everyone?: boolean;
  /** The root (base64) of the series this one was split from by an edit of this and following. */
  splitFrom?: string;
  /** A stable key for matching outside Tempo (iCal UID, link context). No code finds a record by it. */
  uid?: string;
  /** The root (base64) of the record this one replaces. Its successor bucket links to this record. */
  replaces?: string;
  /** Roots (base64) of earlier records whose answers count for this one, nearest first, at most 50. */
  answerRoots?: string[];
  /** Moss assets attached to the event: stringified WALs. */
  assets?: { wal: string; [key: string]: unknown }[];
  [key: string]: unknown;
}

function validRange(e: EventContent): boolean {
  try {
    if (e.allDay) {
      return Temporal.PlainDate.compare(Temporal.PlainDate.from(e.end), Temporal.PlainDate.from(e.start)) > 0;
    }
    if (typeof e.tz !== 'string' || !isValidZone(e.tz)) return false;
    const start = Temporal.PlainDateTime.from(e.start).toZonedDateTime(e.tz);
    const end = Temporal.PlainDateTime.from(e.end).toZonedDateTime(e.tz);
    return Temporal.ZonedDateTime.compare(end, start) > 0;
  } catch {
    return false;
  }
}

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const isStrings = (x: unknown) => Array.isArray(x) && x.every((s) => typeof s === 'string');

/** Removes each optional field whose type is wrong, so one bad field does not hide the event. */
function dropBadFields(e: Record<string, unknown>): void {
  const ok: Record<string, (x: unknown) => boolean> = {
    rrule: (x) => typeof x === 'string',
    exdates: isStrings,
    overrides: (x) => isObject(x) && Object.values(x).every(isObject),
    external: (x) =>
      Array.isArray(x) && x.every((p) => isObject(p) && typeof p.name === 'string' && typeof p.contact === 'string'),
    reminders: (x) => Array.isArray(x) && x.every((m) => typeof m === 'number' && Number.isFinite(m)),
    everyone: (x) => typeof x === 'boolean',
    splitFrom: (x) => typeof x === 'string',
    uid: (x) => typeof x === 'string',
    replaces: (x) => typeof x === 'string',
    answerRoots: isStrings,
    assets: (x) => Array.isArray(x) && x.every((a) => isObject(a) && typeof a.wal === 'string'),
  };
  for (const [field, check] of Object.entries(ok)) {
    if (field in e && !check(e[field])) delete e[field];
  }
}

/** The event in `json`, or undefined if it is not a valid version 1 event. */
export function parseEvent(json: string): EventContent | undefined {
  let raw: any;
  try {
    raw = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (!raw || typeof raw !== 'object' || raw.v !== 1) return undefined;
  if (typeof raw.title !== 'string') return undefined;
  if (typeof raw.start !== 'string' || typeof raw.end !== 'string') return undefined;
  const tags = Array.isArray(raw.tags) ? raw.tags.filter((t: unknown) => typeof t === 'string') : [];
  const event: EventContent = { ...raw, tags };
  dropBadFields(event);
  return validRange(event) ? event : undefined;
}

/** The fields this version of Tempo knows. A field outside this list belongs to a newer client. */
const KNOWN = new Set([
  'v', 'title', 'description', 'location', 'tags', 'allDay', 'start', 'end', 'tz',
  'rrule', 'exdates', 'overrides', 'external', 'reminders', 'everyone', 'splitFrom',
  'uid', 'replaces', 'answerRoots', 'assets',
]);

/**
 * The JSON of `next`, keeping the fields of `previousJson` that this client does not know.
 * A known field that `next` leaves out is cleared.
 */
export function serializeEvent(next: EventContent, previousJson?: string): string {
  let previous: Record<string, unknown> = {};
  if (previousJson) {
    try {
      const p = JSON.parse(previousJson);
      if (p && typeof p === 'object') {
        previous = Object.fromEntries(Object.entries(p).filter(([k]) => !KNOWN.has(k)));
      }
    } catch {
      // A previous content that is not JSON has nothing to keep.
    }
  }
  const out: Record<string, unknown> = { ...previous, ...next, v: 1 };
  if (out.allDay) delete out.tz;
  else delete out.allDay;
  return JSON.stringify(out);
}
