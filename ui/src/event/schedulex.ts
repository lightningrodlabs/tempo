import { encodeHashToBase64, type ActionHash } from '@holochain/client';
import { Temporal } from 'temporal-polyfill';
import type { EventContent } from './model';
import { toViewer, type Point } from './time';
import type { Item } from '../tempo/client';

/** An event of one group, as the calendar shows it. */
export interface CalendarItem {
  groupId: string;
  item: Item;
  event: EventContent;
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

export function idOf(groupId: string, root: ActionHash): string {
  return `${groupId}|${encodeHashToBase64(root)}`;
}

export function parseId(id: string): { groupId: string; root: string } {
  const at = id.lastIndexOf('|');
  return { groupId: id.slice(0, at), root: id.slice(at + 1) };
}

/** Schedule-X takes an inclusive end for all-day events, so the stored exclusive end loses a day. */
export function toScheduleX(ci: CalendarItem, viewerTz: string): ScheduleXEvent {
  const r = toViewer(ci.event, viewerTz);
  const end = ci.event.allDay ? (r.end as Temporal.PlainDate).subtract({ days: 1 }) : r.end;
  return {
    id: idOf(ci.groupId, ci.item.root),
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
