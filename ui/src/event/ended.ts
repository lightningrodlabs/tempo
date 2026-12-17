import type { Temporal } from 'temporal-polyfill';
import { hasEnded, idOf, type CalendarItem } from './schedulex';

/** The ids of the occurrences that ended before `now`. */
export function endedIds(items: CalendarItem[], now: Temporal.Instant, tz: string): Set<string> {
  const ids = new Set<string>();
  for (const ci of items) {
    if (hasEnded(ci.event, now, tz)) ids.add(idOf(ci.groupId, ci.item.root, ci.occurrence));
  }
  return ids;
}

export function sameSet(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}
