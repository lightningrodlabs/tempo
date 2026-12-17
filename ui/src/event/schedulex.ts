import { encodeHashToBase64, type ActionHash } from '@holochain/client';
import { Temporal } from 'temporal-polyfill';
import type { EventContent } from './model';
import { toViewer, type Point } from './time';
import type { Item } from '../tempo/client';
import type { Status } from './response';

/** An event of one group, as the calendar shows it. */
export interface CalendarItem {
  groupId: string;
  item: Item;
  /** The occurrence as shown: its own start and end, with any override applied. */
  event: EventContent;
  /** The occurrence key: its original start. A non-repeating event has its start. */
  occurrence: string;
  /** The stored content of the record. */
  series: EventContent;
  /** The viewer's answer, if they answered. */
  myStatus?: Status;
  /** Whether the viewer is a participant and not the organizer, so their answer is asked for. */
  invited?: boolean;
}

export interface ScheduleXEvent {
  id: string;
  title: string;
  start: Point;
  end: Point;
  calendarId: string;
  location?: string;
  description?: string;
}

/** Schedule-X accepts only [a-zA-Z0-9_-] in ids, which base64url hashes already use. */
export function idOf(groupId: string, root: ActionHash, occurrence: string): string {
  return `${groupId}-${encodeHashToBase64(root)}-${occurrence.replace(/[^a-zA-Z0-9]/g, '')}`;
}

/** Schedule-X takes an inclusive end for all-day events, so the stored exclusive end loses a day. */
export function toScheduleX(ci: CalendarItem, viewerTz: string): ScheduleXEvent {
  const r = toViewer(ci.event, viewerTz);
  const end = ci.event.allDay ? (r.end as Temporal.PlainDate).subtract({ days: 1 }) : r.end;
  return {
    id: idOf(ci.groupId, ci.item.root, ci.occurrence),
    title: ci.event.title,
    start: r.start,
    end,
    calendarId: ci.groupId,
    location: ci.event.location,
    description: ci.event.description,
  };
}

const asDate = (p: Point) => (p instanceof Temporal.PlainDate ? p : p.toPlainDate());
const wall = (z: Temporal.ZonedDateTime) => z.toPlainDateTime().toString({ smallestUnit: 'minute' });

/** The event after a drag or resize in Schedule-X. A timed event keeps its own zone. */
export function fromScheduleX(original: EventContent, moved: { start: Point; end: Point }): EventContent {
  if (original.allDay || moved.start instanceof Temporal.PlainDate) {
    const { tz, ...rest } = original;
    return {
      ...rest,
      allDay: true,
      start: asDate(moved.start).toString(),
      end: asDate(moved.end).add({ days: 1 }).toString(),
    };
  }
  const tz = original.tz!;
  return {
    ...original,
    start: wall((moved.start as Temporal.ZonedDateTime).withTimeZone(tz)),
    end: wall((moved.end as Temporal.ZonedDateTime).withTimeZone(tz)),
  };
}

/**
 * Whether the occurrence `e` ended before `now`. A timed event ends at its end in its own zone.
 * An all-day event ends at the start of its end date in `viewerTz`.
 */
export function hasEnded(e: EventContent, now: Temporal.Instant, viewerTz = 'UTC'): boolean {
  try {
    const end = e.allDay
      ? Temporal.PlainDate.from(e.end).toZonedDateTime({ timeZone: viewerTz }).toInstant()
      : Temporal.PlainDateTime.from(e.end).toZonedDateTime(e.tz ?? viewerTz).toInstant();
    return Temporal.Instant.compare(end, now) <= 0;
  } catch {
    return false;
  }
}
