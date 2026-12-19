import { Temporal } from 'temporal-polyfill';
import { RRuleTemporal } from 'rrule-temporal';
import type { EventContent } from './model';

/** One occurrence of an event. `key` is its original start, in the event's own format. */
export interface Occurrence {
  key: string;
  /** The occurrence with its own start and end and any override applied, without repeat fields. */
  event: EventContent;
}

/** The most occurrences one call returns, so that a rule like FREQ=MINUTELY cannot flood the view. */
const MAX_OCCURRENCES = 1000;

export function isRepeating(e: EventContent): boolean {
  return typeof e.rrule === 'string' && e.rrule.trim().length > 0;
}

const minute = (p: Temporal.PlainDateTime) => p.toString({ smallestUnit: 'minute' });
const ruleText = (rrule: string) => rrule.trim().replace(/^RRULE:/i, '');

export function makeRule(e: EventContent): RRuleTemporal {
  const dtstart = e.allDay
    ? Temporal.PlainDate.from(e.start).toZonedDateTime('UTC')
    : Temporal.PlainDateTime.from(e.start).toZonedDateTime(e.tz!);
  return new RRuleTemporal({
    rruleString: ruleText(e.rrule!),
    dtstart: dtstart as any,
    allDay: !!e.allDay,
    temporal: Temporal as any,
  } as any);
}

/**
 * The occurrence at `key`: the series' fields with the occurrence's start and end, then the
 * override. A `null` in the override clears that field.
 */
export function occurrenceAt(e: EventContent, key: string): Occurrence {
  const { rrule, exdates, overrides, ...base } = e;
  let start: string;
  let end: string;
  if (e.allDay) {
    const days = Temporal.PlainDate.from(e.start).until(Temporal.PlainDate.from(e.end)).days;
    start = key;
    end = Temporal.PlainDate.from(key).add({ days }).toString();
  } else {
    const length = Temporal.PlainDateTime.from(e.start).until(Temporal.PlainDateTime.from(e.end), { largestUnit: 'day' });
    start = key;
    end = minute(Temporal.PlainDateTime.from(key).add(length));
  }
  const override = overrides?.[key] ?? {};
  const event: Record<string, unknown> = { ...base, start, end, ...override };
  for (const [k, v] of Object.entries(event)) if (v === null) delete event[k];
  return { key, event: event as EventContent };
}

/** Whether `event` overlaps [from, to). All-day dates count as UTC days, padded by one day each side. */
function overlaps(event: EventContent, from: Temporal.Instant, to: Temporal.Instant): boolean {
  try {
    if (event.allDay) {
      const first = from.toZonedDateTimeISO('UTC').toPlainDate().subtract({ days: 1 });
      const last = to.toZonedDateTimeISO('UTC').toPlainDate().add({ days: 1 });
      return (
        Temporal.PlainDate.compare(Temporal.PlainDate.from(event.start), last) < 0 &&
        Temporal.PlainDate.compare(Temporal.PlainDate.from(event.end), first) > 0
      );
    }
    const start = Temporal.PlainDateTime.from(event.start).toZonedDateTime(event.tz!).toInstant();
    const end = Temporal.PlainDateTime.from(event.end).toZonedDateTime(event.tz!).toInstant();
    return Temporal.Instant.compare(start, to) < 0 && Temporal.Instant.compare(end, from) > 0;
  } catch {
    return false;
  }
}

function keyOf(e: EventContent, z: Temporal.ZonedDateTime): string {
  return e.allDay ? z.toPlainDate().toString() : minute(z.withTimeZone(e.tz!).toPlainDateTime());
}

/** The occurrences of `e` that overlap [from, to). A rule that does not parse gives the first one only. */
export function occurrences(e: EventContent, from: Temporal.Instant, to: Temporal.Instant): Occurrence[] {
  const keep = (list: Occurrence[]) => list.filter((o) => overlaps(o.event, from, to));
  if (!isRepeating(e)) return keep([occurrenceAt(e, e.start)]);
  let found: Temporal.ZonedDateTime[];
  try {
    const rule = makeRule(e);
    // Widen the window by the event's length, so an occurrence that began before `from` still counts.
    const first = occurrenceAt(e, e.start).event;
    const zone = e.allDay ? 'UTC' : e.tz!;
    const span = e.allDay
      ? Temporal.Duration.from({ days: Temporal.PlainDate.from(first.start).until(Temporal.PlainDate.from(first.end)).days + 1 })
      : Temporal.PlainDateTime.from(first.start).until(Temporal.PlainDateTime.from(first.end), { largestUnit: 'hour' });
    const after = from.toZonedDateTimeISO(zone).subtract(span).subtract({ days: e.allDay ? 1 : 0 });
    const before = to.toZonedDateTimeISO(zone).add({ days: e.allDay ? 1 : 0 });
    found = (rule.between(after as any, before as any, true) as unknown as Temporal.ZonedDateTime[]).slice(0, MAX_OCCURRENCES);
  } catch {
    return keep([occurrenceAt({ ...e, rrule: undefined, overrides: undefined }, e.start)]);
  }
  const skip = new Set(e.exdates ?? []);
  return keep(found.map((z) => keyOf(e, z)).filter((k) => !skip.has(k)).map((k) => occurrenceAt(e, k)));
}

const two = (n: number) => String(n).padStart(2, '0');

/** The rule of `e` without COUNT, and with UNTIL just before the occurrence at `key`. */
export function untilBefore(e: EventContent, key: string): string {
  let until: string;
  if (e.allDay) {
    const d = Temporal.PlainDate.from(key).subtract({ days: 1 });
    until = `${d.year}${two(d.month)}${two(d.day)}`;
  } else {
    const u = Temporal.PlainDateTime.from(key).toZonedDateTime(e.tz!).subtract({ seconds: 1 }).withTimeZone('UTC');
    until = `${u.year}${two(u.month)}${two(u.day)}T${two(u.hour)}${two(u.minute)}${two(u.second)}Z`;
  }
  const parts = ruleText(e.rrule ?? '')
    .split(';')
    .filter((p) => p && !/^(COUNT|UNTIL)=/i.test(p));
  return [...parts, `UNTIL=${until}`].join(';');
}

/** How many occurrences of the rule come before `key`. Exdates count, as RFC 5545 COUNT does. */
export function countBefore(e: EventContent, key: string): number {
  const rule = makeRule(e);
  const at = e.allDay
    ? Temporal.PlainDate.from(key).toZonedDateTime('UTC')
    : Temporal.PlainDateTime.from(key).toZonedDateTime(e.tz!);
  const start = e.allDay
    ? Temporal.PlainDate.from(e.start).toZonedDateTime('UTC')
    : Temporal.PlainDateTime.from(e.start).toZonedDateTime(e.tz!);
  const found = rule.between(start as any, at as any, true) as unknown as Temporal.ZonedDateTime[];
  return found.filter((z) => Temporal.ZonedDateTime.compare(z, at) < 0).length;
}
