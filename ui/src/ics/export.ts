import { Temporal } from 'temporal-polyfill';
import ICAL from 'ical.js';
import type { EventContent } from '../event/model';
import { occurrenceAt } from '../event/repeat';

const dateTime = (s: string) => ICAL.Time.fromDateTimeString(Temporal.PlainDateTime.from(s).toString({ smallestUnit: 'second' }));
const date = (s: string) => ICAL.Time.fromDateString(Temporal.PlainDate.from(s).toString());

/** Adds a date or date-time property for `value`, with TZID for timed events. */
function addTime(vevent: ICAL.Component, name: string, e: EventContent, value: string): void {
  const prop = new ICAL.Property(name);
  prop.setValue(e.allDay ? date(value) : dateTime(value));
  if (!e.allDay && e.tz) prop.setParameter('tzid', e.tz);
  vevent.addProperty(prop);
}

function toVevent(e: EventContent, uid: string, now: Temporal.Instant): ICAL.Component {
  const vevent = new ICAL.Component('vevent');
  vevent.addPropertyWithValue('uid', uid);
  vevent.addPropertyWithValue(
    'dtstamp',
    ICAL.Time.fromDateTimeString(now.toString({ smallestUnit: 'second' })),
  );
  addTime(vevent, 'dtstart', e, e.start);
  addTime(vevent, 'dtend', e, e.end);
  vevent.addPropertyWithValue('summary', e.title);
  if (e.location) vevent.addPropertyWithValue('location', e.location);
  if (e.description) vevent.addPropertyWithValue('description', e.description);
  if (e.tags?.length) {
    const categories = new ICAL.Property('categories');
    categories.setValues(e.tags);
    vevent.addProperty(categories);
  }
  if (e.rrule?.trim()) {
    vevent.addPropertyWithValue('rrule', ICAL.Recur.fromString(e.rrule.trim().replace(/^RRULE:/i, '')));
  }
  for (const x of e.exdates ?? []) {
    try {
      addTime(vevent, 'exdate', e, x);
    } catch {
      // A bad exdate is left out; the event is still written.
    }
  }
  return vevent;
}

/** A VEVENT for one changed occurrence: same UID, RECURRENCE-ID at the occurrence key. */
function toOverrideVevent(series: EventContent, key: string, uid: string, now: Temporal.Instant): ICAL.Component {
  const { event } = occurrenceAt(series, key);
  const { rrule, exdates, ...single } = event;
  const vevent = toVevent(single, uid, now);
  addTime(vevent, 'recurrence-id', series, key);
  return vevent;
}

const offset = (ns: number) => {
  const minutes = Math.round(ns / 60e9);
  const a = Math.abs(minutes);
  return `${minutes < 0 ? '-' : '+'}${String(Math.floor(a / 60)).padStart(2, '0')}${String(a % 60).padStart(2, '0')}`;
};

/** A local time of an observance, written as RFC 5545 wants it: without zone and with seconds. */
/**
 * A VTIMEZONE for `tz` with each change of clock between `from` and `to`, read from the zone
 * data of the browser. The first observance holds the offset at `from`.
 */
function vtimezone(tz: string, from: Temporal.Instant, to: Temporal.Instant): ICAL.Component {
  const zone = new ICAL.Component('vtimezone');
  zone.addPropertyWithValue('tzid', tz);
  const observance = (type: 'standard' | 'daylight', start: Temporal.PlainDateTime, fromNs: number, toNs: number) => {
    const o = new ICAL.Component(type);
    // DTSTART is a local time without zone; ical.js would turn a Time into a date-time with TZID.
    const dtstart = new ICAL.Property('dtstart');
    dtstart.setValue(ICAL.Time.fromDateTimeString(start.toString({ smallestUnit: 'second' })));
    o.addProperty(dtstart);
    o.addPropertyWithValue('tzoffsetfrom', ICAL.UtcOffset.fromString(offset(fromNs)));
    o.addPropertyWithValue('tzoffsetto', ICAL.UtcOffset.fromString(offset(toNs)));
    zone.addSubcomponent(o);
  };
  let at = from.toZonedDateTimeISO(tz);
  let current = at.offsetNanoseconds;
  observance('standard', at.toPlainDateTime().round({ smallestUnit: 'second', roundingMode: 'floor' }), current, current);
  for (;;) {
    const next = at.getTimeZoneTransition('next');
    if (!next || Temporal.Instant.compare(next.toInstant(), to) >= 0) break;
    // The local time at which the change happens, on the clock before it.
    const before = next.toInstant().toZonedDateTimeISO('UTC').toPlainDateTime().add({ nanoseconds: current });
    const after = next.offsetNanoseconds;
    observance(after > current ? 'daylight' : 'standard', before, current, after);
    current = after;
    at = next;
  }
  return zone;
}

/** The span the zones of `events` must cover: from the first start to ten years after the later of the last end and now. */
function zoneSpan(events: EventContent[], now: Temporal.Instant): { from: Temporal.Instant; to: Temporal.Instant } {
  let from = now;
  let to = now;
  for (const e of events) {
    if (e.allDay || !e.tz) continue;
    try {
      const s = Temporal.PlainDateTime.from(e.start).toZonedDateTime(e.tz).toInstant();
      const t = Temporal.PlainDateTime.from(e.end).toZonedDateTime(e.tz).toInstant();
      if (Temporal.Instant.compare(s, from) < 0) from = s;
      if (Temporal.Instant.compare(t, to) > 0) to = t;
    } catch {
      // An event whose times cannot be read is left out of the file, and of the span.
    }
  }
  return { from: from.subtract({ hours: 24 }), to: to.toZonedDateTimeISO('UTC').add({ years: 10 }).toInstant() };
}

/**
 * Writes events as an iCalendar (RFC 5545) document. Each zone that a timed event names gets a
 * VTIMEZONE, as some readers, such as Outlook, need one to place the times.
 */
export function toIcs(events: EventContent[], now: Temporal.Instant): string {
  const cal = new ICAL.Component('vcalendar');
  cal.addPropertyWithValue('version', '2.0');
  cal.addPropertyWithValue('prodid', '-//Tempo//Calendar//EN');
  const zones = new Set(events.filter((e) => !e.allDay && e.tz && e.tz !== 'UTC').map((e) => e.tz!));
  if (zones.size) {
    const span = zoneSpan(events, now);
    for (const tz of zones) {
      try {
        cal.addSubcomponent(vtimezone(tz, span.from, span.to));
      } catch {
        // A zone the browser cannot describe is left out; its events keep their TZID.
      }
    }
  }
  for (const e of events) {
    const uid = e.uid ?? crypto.randomUUID();
    try {
      cal.addSubcomponent(toVevent(e, uid, now));
    } catch {
      continue; // An event that cannot be written is left out.
    }
    if (!e.rrule?.trim()) continue;
    for (const key of Object.keys(e.overrides ?? {})) {
      if (e.exdates?.includes(key)) continue;
      try {
        cal.addSubcomponent(toOverrideVevent(e, key, uid, now));
      } catch {
        // A changed occurrence that cannot be written is left out.
      }
    }
  }
  // ical.js adds the leading space of a continuation line after it folds, which makes the line
  // one longer than RFC 5545 allows (75 octets). Folding one earlier keeps every line in limit.
  const fold = ICAL.foldLength;
  ICAL.foldLength = 74;
  try {
    return cal.toString();
  } finally {
    ICAL.foldLength = fold;
  }
}
