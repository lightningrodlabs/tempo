import { Temporal } from 'temporal-polyfill';
import ICAL from 'ical.js';
import { parseEvent, type EventContent } from '../event/model';
import { isRepeating, makeRule, occurrenceAt } from '../event/repeat';
import { isValidZone } from '../event/time';

/** A time property read as a wall time (`YYYY-MM-DDTHH:mm`, or a date) with its zone. */
interface Wall {
  value: string;
  tz?: string;
  allDay: boolean;
}

const two = (n: number) => String(n).padStart(2, '0');

function wallOf(t: ICAL.Time, prop: ICAL.Property, deviceTz: string): Wall | undefined {
  const date = `${String(t.year).padStart(4, '0')}-${two(t.month)}-${two(t.day)}`;
  if (t.isDate) return { value: date, allDay: true };
  const value = `${date}T${two(t.hour)}:${two(t.minute)}`;
  if (t.zone === ICAL.Timezone.utcTimezone) return { value, tz: 'UTC', allDay: false };
  const tzid = prop.getParameter('tzid');
  const tz = typeof tzid === 'string' ? tzid : deviceTz;
  return isValidZone(tz) ? { value, tz, allDay: false } : undefined;
}

/** The times of every `name` property. A value that cannot be read throws. */
const wallsOf = (vevent: ICAL.Component, name: string, deviceTz: string): Wall[] =>
  vevent.getAllProperties(name).flatMap((prop) =>
    prop.getValues().map((v: unknown) => {
      const wall = v instanceof ICAL.Time ? wallOf(v, prop, deviceTz) : undefined;
      if (!wall) throw new Error(`Unusable ${name}`);
      return wall;
    }),
  );

/** `wall` as a wall time in `tz`. */
function inZone(wall: Wall, tz: string): string {
  if (wall.tz === tz) return wall.value;
  return Temporal.PlainDateTime.from(wall.value).toZonedDateTime(wall.tz!).withTimeZone(tz).toPlainDateTime().toString({ smallestUnit: 'minute' });
}

/** The end of the event: DTEND, else DTSTART plus DURATION, else one day (all-day) or one hour. */
function endOf(vevent: ICAL.Component, start: Wall, deviceTz: string): string | undefined {
  const [dtend] = wallsOf(vevent, 'dtend', deviceTz);
  if (dtend) {
    if (dtend.allDay !== start.allDay) return undefined;
    return start.allDay ? dtend.value : inZone(dtend, start.tz!);
  }
  const duration = vevent.getFirstPropertyValue('duration');
  const d = duration instanceof ICAL.Duration ? duration : undefined;
  if (start.allDay) {
    const days = d === undefined ? 1 : Math.ceil(d.toSeconds() / 86400);
    return Temporal.PlainDate.from(start.value).add({ days }).toString();
  }
  if (!d) return Temporal.PlainDateTime.from(start.value).add({ hours: 1 }).toString({ smallestUnit: 'minute' });
  // RFC 5545: weeks and days are calendar days, hours, minutes and seconds are exact time.
  const sign = d.isNegative ? -1 : 1;
  return Temporal.PlainDateTime.from(start.value)
    .toZonedDateTime(start.tz!)
    .add({
      days: sign * (d.weeks * 7 + d.days),
      hours: sign * d.hours,
      minutes: sign * d.minutes,
      seconds: sign * d.seconds,
    })
    .toPlainDateTime()
    .toString({ smallestUnit: 'minute' });
}

function tagsOf(vevent: ICAL.Component): string[] {
  return vevent.getAllProperties('categories').flatMap((p) => p.getValues().map(String)).filter((t) => t);
}

const str = (vevent: ICAL.Component, name: string): string | undefined => {
  const v = vevent.getFirstPropertyValue(name);
  return typeof v === 'string' && v ? v : undefined;
};

/**
 * A uid for an event without UID, the same on each import of the same event, so that a second
 * import finds it. Made from the title, the start and the rule.
 */
function stableUid(vevent: ICAL.Component): string {
  const key = ['summary', 'dtstart', 'rrule'].map((n) => vevent.getFirstProperty(n)?.toICALString() ?? '').join('\n');
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193) >>> 0;
  return `tempo-import-${h.toString(16).padStart(8, '0')}`;
}

function toEvent(vevent: ICAL.Component, deviceTz: string): EventContent | undefined {
  const [start] = wallsOf(vevent, 'dtstart', deviceTz);
  if (!start) return undefined;
  const end = endOf(vevent, start, deviceTz);
  if (!end) return undefined;
  const e: EventContent = {
    v: 1,
    title: str(vevent, 'summary') ?? '',
    tags: tagsOf(vevent),
    start: start.value,
    end,
    uid: str(vevent, 'uid') ?? stableUid(vevent),
  };
  if (start.allDay) e.allDay = true;
  else e.tz = start.tz;
  const location = str(vevent, 'location');
  if (location) e.location = location;
  const description = str(vevent, 'description');
  if (description) e.description = description;
  const rrule = vevent.getFirstPropertyValue('rrule');
  if (rrule) {
    e.rrule = rrule.toString();
    if (!isRepeating(e)) return undefined;
    try {
      makeRule(e);
    } catch {
      return undefined;
    }
    const exdates = wallsOf(vevent, 'exdate', deviceTz)
      .filter((w) => w.allDay === !!start.allDay)
      .map((w) => (start.allDay ? w.value : inZone(w, start.tz!)));
    if (exdates.length) e.exdates = exdates;
  }
  return e;
}

/** `e` with its times as wall times in the zone of `series`. */
function inSeriesZone(e: EventContent, series: EventContent): EventContent {
  if (e.allDay || !e.tz || e.tz === series.tz) return e;
  const move = (v: string) => inZone({ value: v, tz: e.tz, allDay: false }, series.tz!);
  return { ...e, start: move(e.start), end: move(e.end), tz: series.tz };
}

/** The fields of `changed` that differ from `base`. A field the override lacks is cleared with null. */
function diff(base: EventContent, changed: EventContent): Partial<EventContent> | undefined {
  const out: Record<string, unknown> = {};
  for (const f of ['start', 'end', 'title'] as const) if (changed[f] !== base[f]) out[f] = changed[f];
  for (const f of ['location', 'description'] as const) {
    if (changed[f] !== base[f]) out[f] = changed[f] ?? null;
  }
  if (JSON.stringify(changed.tags) !== JSON.stringify(base.tags)) out.tags = changed.tags;
  return Object.keys(out).length ? out : undefined;
}

/** Reads the events of an iCalendar document. `skipped` counts the VEVENTs that cannot be used. */
export function fromIcs(
  text: string,
  deviceTz: string = Intl.DateTimeFormat().resolvedOptions().timeZone,
): { events: EventContent[]; skipped: number } {
  if (!/^BEGIN:VCALENDAR/im.test(text)) throw new Error('Not an iCalendar file');
  // Each VEVENT is parsed alone, so that one malformed event (such as a bad RRULE) skips only itself.
  const blocks = text.match(/^BEGIN:VEVENT[\s\S]*?^END:VEVENT/gim) ?? [];
  const vevents: ICAL.Component[] = [];
  let skipped = 0;
  for (const block of blocks) {
    try {
      const root = new ICAL.Component(ICAL.parse(`BEGIN:VCALENDAR\r\n${block}\r\nEND:VCALENDAR`));
      vevents.push(root.getFirstSubcomponent('vevent')!);
    } catch {
      skipped++;
    }
  }
  const events: EventContent[] = [];
  const changes: ICAL.Component[] = [];
  for (const vevent of vevents) {
    if (vevent.hasProperty('recurrence-id')) {
      changes.push(vevent);
      continue;
    }
    try {
      const e = toEvent(vevent, deviceTz);
      // Two events with one uid in a file: the first is kept, as the uid names one event.
      if (e && !events.some((x) => x.uid === e.uid)) events.push(e);
      else skipped++;
    } catch {
      skipped++;
    }
  }
  for (const vevent of changes) {
    try {
      const uid = str(vevent, 'uid');
      const series = events.find((e) => e.uid === uid && isRepeating(e));
      // A change without its series is dropped, as the file holds nothing it could change.
      if (!series) continue;
      // Tempo holds a change of one occurrence only, of the same kind as the series.
      const range = vevent.getFirstProperty('recurrence-id')?.getParameter('range');
      const changed = toEvent(vevent, deviceTz);
      const [id] = wallsOf(vevent, 'recurrence-id', deviceTz);
      if (range || !changed || !id || id.allDay !== !!series.allDay || !!changed.allDay !== !!series.allDay) {
        skipped++;
        continue;
      }
      const key = series.allDay ? id.value : inZone(id, series.tz!);
      const base = occurrenceAt(series, key).event;
      const override = diff(base, inSeriesZone(changed, series));
      if (override) series.overrides = { ...series.overrides, [key]: override };
    } catch {
      skipped++;
    }
  }
  const valid: EventContent[] = [];
  for (const e of events) {
    const checked = parseEvent(JSON.stringify(e));
    if (checked) valid.push(checked);
    else skipped++;
  }
  return { events: valid, skipped };
}

/** The events whose uid is not in `existingUids`. */
export function newOnly(events: EventContent[], existingUids: Set<string>): EventContent[] {
  return events.filter((e) => !e.uid || !existingUids.has(e.uid));
}
