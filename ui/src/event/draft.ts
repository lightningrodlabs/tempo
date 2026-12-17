import { Temporal } from 'temporal-polyfill';
import type { EventContent } from './model';

/** Switches an event between timed and all-day. A new timed event runs 09:00 to 10:00 in `tz`. */
export function toggleAllDay(e: EventContent, allDay: boolean, tz = 'UTC'): EventContent {
  const { tz: _tz, allDay: _allDay, ...rest } = e;
  const startDate = Temporal.PlainDate.from(e.start.slice(0, 10));
  if (allDay) {
    let endDate = Temporal.PlainDate.from(e.end.slice(0, 10));
    if (!e.allDay) endDate = endDate.add({ days: 1 });
    if (Temporal.PlainDate.compare(endDate, startDate) <= 0) endDate = startDate.add({ days: 1 });
    return { ...rest, allDay: true, start: startDate.toString(), end: endDate.toString() };
  }
  return { ...rest, start: `${startDate}T09:00`, end: `${startDate}T10:00`, tz };
}

/** The tags in a comma-separated text: trimmed, without empty or repeated ones. */
export function tagsFrom(text: string): string[] {
  return [...new Set(text.split(',').map((t) => t.trim()).filter((t) => t.length > 0))];
}

/** A new untitled event: one hour at `dateTime` in `tz`, or all day on `date`. */
export function newEvent(at: { dateTime: string; tz: string } | { date: string }): EventContent {
  if ('date' in at) {
    const d = Temporal.PlainDate.from(at.date);
    return { v: 1, title: '', tags: [], allDay: true, start: d.toString(), end: d.add({ days: 1 }).toString() };
  }
  const start = Temporal.PlainDateTime.from(at.dateTime);
  const fmt = (p: Temporal.PlainDateTime) => p.toString({ smallestUnit: 'minute' });
  return { v: 1, title: '', tags: [], start: fmt(start), end: fmt(start.add({ hours: 1 })), tz: at.tz };
}
