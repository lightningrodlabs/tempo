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

/** Writes events as an iCalendar (RFC 5545) document. No VTIMEZONE is included. */
export function toIcs(events: EventContent[], now: Temporal.Instant): string {
  const cal = new ICAL.Component('vcalendar');
  cal.addPropertyWithValue('version', '2.0');
  cal.addPropertyWithValue('prodid', '-//Tempo//Calendar//EN');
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
  return cal.toString();
}
