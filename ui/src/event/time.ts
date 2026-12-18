import { Temporal } from 'temporal-polyfill';
import type { EventContent } from './model';

export type Point = Temporal.ZonedDateTime | Temporal.PlainDate;

export function isValidZone(tz: string): boolean {
  try {
    Temporal.Now.zonedDateTimeISO(tz);
    return true;
  } catch {
    return false;
  }
}

/** The event in its own zone, or as dates if it is all-day. End is exclusive. */
export function eventRange(e: EventContent): { start: Point; end: Point } {
  if (e.allDay) {
    return { start: Temporal.PlainDate.from(e.start), end: Temporal.PlainDate.from(e.end) };
  }
  const tz = e.tz!;
  return {
    start: Temporal.PlainDateTime.from(e.start).toZonedDateTime(tz),
    end: Temporal.PlainDateTime.from(e.end).toZonedDateTime(tz),
  };
}

/** The event as the viewer sees it. All-day events stay dates. */
export function toViewer(e: EventContent, viewerTz: string): { start: Point; end: Point } {
  const r = eventRange(e);
  if (e.allDay) return r;
  return {
    start: (r.start as Temporal.ZonedDateTime).withTimeZone(viewerTz),
    end: (r.end as Temporal.ZonedDateTime).withTimeZone(viewerTz),
  };
}

const monthKey = (kind: string, y: number, m: number) => `${kind}.${y}-${String(m).padStart(2, '0')}`;

function monthsBetween(kind: string, first: Temporal.PlainDate, last: Temporal.PlainDate): string[] {
  const out: string[] = [];
  let ym = Temporal.PlainYearMonth.from({ year: first.year, month: first.month });
  const end = Temporal.PlainYearMonth.from({ year: last.year, month: last.month });
  while (Temporal.PlainYearMonth.compare(ym, end) <= 0) {
    out.push(monthKey(kind, ym.year, ym.month));
    ym = ym.add({ months: 1 });
  }
  return out;
}

/** The `<kind>.<YYYY-MM>` buckets of each UTC month the event touches. The end is exclusive. */
export function bucketsFor(kind: string, e: EventContent): string[] {
  const r = eventRange(e);
  if (e.allDay) {
    const start = r.start as Temporal.PlainDate;
    const last = (r.end as Temporal.PlainDate).subtract({ days: 1 });
    return monthsBetween(kind, start, last);
  }
  const start = (r.start as Temporal.ZonedDateTime).withTimeZone('UTC');
  const last = (r.end as Temporal.ZonedDateTime).subtract({ nanoseconds: 1 }).withTimeZone('UTC');
  return monthsBetween(kind, start.toPlainDate(), last.toPlainDate());
}

/** The buckets of each month from `from` to `to`, both included. */
export function monthBuckets(kind: string, from: Temporal.PlainDate, to: Temporal.PlainDate): string[] {
  return monthsBetween(kind, from, to);
}

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** For example "Mon 4 Jan". */
export function dayLabel(d: Temporal.PlainDate): string {
  return `${DAYS[d.dayOfWeek - 1]} ${d.day} ${MONTHS[d.month - 1]}`;
}

const hhmm = (z: Temporal.ZonedDateTime) => z.toPlainTime().toString({ smallestUnit: 'minute' });

/** The time as the viewer sees it, or undefined if it reads the same or the event is all-day. */
export function yourTime(e: EventContent, viewerTz: string): string | undefined {
  if (e.allDay || !e.tz) return undefined;
  const r = eventRange(e) as { start: Temporal.ZonedDateTime; end: Temporal.ZonedDateTime };
  const v = toViewer(e, viewerTz) as { start: Temporal.ZonedDateTime; end: Temporal.ZonedDateTime };
  if (hhmm(r.start) === hhmm(v.start) && hhmm(r.end) === hhmm(v.end)) return undefined;
  const day = Temporal.PlainDate.compare(r.start.toPlainDate(), v.start.toPlainDate()) !== 0 ? `${dayLabel(v.start.toPlainDate())} ` : '';
  return `${day}${hhmm(v.start)}-${hhmm(v.end)} your time`;
}

/** The time of an event in its own zone, for example "Mon 4 Jan, 09:00-10:00" or "Mon 4 Jan, all day". */
export function whenText(e: EventContent): string {
  if (e.allDay) {
    const first = Temporal.PlainDate.from(e.start);
    const last = Temporal.PlainDate.from(e.end).subtract({ days: 1 });
    const days = Temporal.PlainDate.compare(last, first) > 0 ? `${dayLabel(first)} - ${dayLabel(last)}` : dayLabel(first);
    return `${days}, all day`;
  }
  const start = Temporal.PlainDateTime.from(e.start);
  const end = Temporal.PlainDateTime.from(e.end);
  const time = (p: Temporal.PlainDateTime) => p.toPlainTime().toString({ smallestUnit: 'minute' });
  if (Temporal.PlainDate.compare(start.toPlainDate(), end.toPlainDate()) === 0) {
    return `${dayLabel(start.toPlainDate())}, ${time(start)}-${time(end)}`;
  }
  return `${dayLabel(start.toPlainDate())} ${time(start)} - ${dayLabel(end.toPlainDate())} ${time(end)}`;
}
