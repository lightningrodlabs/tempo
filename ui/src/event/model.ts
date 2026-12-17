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
  return validRange(event) ? event : undefined;
}

/** The JSON of `next`, keeping the fields of `previousJson` that `next` does not set. */
export function serializeEvent(next: EventContent, previousJson?: string): string {
  let previous: Record<string, unknown> = {};
  if (previousJson) {
    try {
      const p = JSON.parse(previousJson);
      if (p && typeof p === 'object') previous = p;
    } catch {
      // A previous content that is not JSON has nothing to keep.
    }
  }
  const out: Record<string, unknown> = { ...previous, ...next, v: 1 };
  if (out.allDay) delete out.tz;
  else delete out.allDay;
  return JSON.stringify(out);
}
