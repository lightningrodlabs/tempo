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

/** Adds the comma-separated tags in `text` to `tags`, trimmed, without empty or repeated ones. */
export function addTags(tags: string[], text: string): string[] {
  return [...new Set([...tags, ...tagsFrom(text)])];
}

/** People outside Moss from a text with one `Name <contact>` per line. */
export function externalFrom(text: string): { name: string; contact: string }[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      const m = /^(.*?)\s*<([^>]*)>\s*$/.exec(line);
      return m ? { name: m[1].trim(), contact: m[2].trim() } : { name: line, contact: '' };
    });
}

/** The text for `externalFrom`. */
export function externalText(list: { name: string; contact: string }[]): string {
  return list.map((p) => (p.contact ? `${p.name} <${p.contact}>` : p.name)).join('\n');
}

/** The most minutes a reminder can be before an event: 4 weeks. */
const MAX_REMINDER = 40320;

/** Reminder minutes from a comma-separated text: whole numbers from 0 to 4 weeks, sorted, no repeats. */
export function remindersFrom(text: string): number[] {
  const ok = text
    .split(',')
    .map((t) => t.trim())
    .filter((t) => /^\d+$/.test(t))
    .map(Number)
    .filter((n) => n <= MAX_REMINDER);
  return [...new Set(ok)].sort((a, b) => a - b);
}

export function remindersText(list: number[]): string {
  return list.join(', ');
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

/** A new untitled event of one hour in `tz`, from the next full hour after `now`. */
export function newEventDraft(tz: string, now: Temporal.Instant): EventContent {
  const start = now.toZonedDateTimeISO(tz).round({ smallestUnit: 'hour', roundingMode: 'ceil' });
  return newEvent({ dateTime: start.toPlainDateTime().toString(), tz });
}

/** A copy of `e` for a new event: without the identity fields, so `createEvent` gives it a new uid. */
export function duplicateOf(e: EventContent): EventContent {
  const { uid: _uid, replaces: _replaces, answerRoots: _answerRoots, splitFrom: _splitFrom, ...rest } = e;
  return rest;
}
