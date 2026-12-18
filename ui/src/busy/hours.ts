import type { Item } from '../tempo/client';
import { WORKING_HOURS, type BlockContent } from './model';

export interface DayHours { on: boolean; start: string; end: string }
/** Seven days, Monday first. */
export type WeekHours = DayHours[];

/** Every day off, 09:00 to 17:00. */
export const DEFAULT_HOURS: WeekHours = Array.from({ length: 7 }, () => ({ on: false, start: '09:00', end: '17:00' }));

export interface Stored { item: Item; block: BlockContent }

const DAY_CODES = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];

/** The weekday index (Monday 0) of the rule `FREQ=WEEKLY;BYDAY=XX`, or -1. */
function dayOf(block: BlockContent): number {
  const m = /BYDAY=([A-Z]{2})/.exec(block.rrule ?? '');
  return m ? DAY_CODES.indexOf(m[1]) : -1;
}

const timeOf = (s: string) => s.slice(11, 16);

export function hoursFrom(stored: Stored[]): WeekHours {
  const week = DEFAULT_HOURS.map((d) => ({ ...d }));
  const seen = new Set<number>();
  for (const { block } of stored) {
    const i = dayOf(block);
    if (i < 0 || seen.has(i)) continue;
    seen.add(i);
    week[i] = { on: true, start: timeOf(block.start), end: timeOf(block.end) };
  }
  return week;
}

/** Each day that is on ends after it starts. */
export function validHours(week: WeekHours): boolean {
  return week.every((d) => !d.on || d.end > d.start);
}

export interface HoursPlan { create: BlockContent[]; update: { item: Item; content: BlockContent }[]; remove: Item[] }

function recordFor(i: number, day: DayHours, tz: string): BlockContent {
  const date = `2024-01-0${i + 1}`;
  return {
    v: 1, level: 'prefer-not', category: WORKING_HOURS,
    start: `${date}T${day.start}`, end: `${date}T${day.end}`, tz, rrule: `FREQ=WEEKLY;BYDAY=${DAY_CODES[i]}`,
  };
}

export function planHours(week: WeekHours, tz: string, stored: Stored[]): HoursPlan {
  const plan: HoursPlan = { create: [], update: [], remove: [] };
  week.forEach((day, i) => {
    const mine = stored.filter((s) => dayOf(s.block) === i);
    const [first, ...extra] = mine;
    plan.remove.push(...extra.map((s) => s.item));
    if (!day.on) {
      if (first) plan.remove.push(first.item);
      return;
    }
    if (!first) {
      plan.create.push(recordFor(i, day, tz));
      return;
    }
    const b = first.block;
    if (timeOf(b.start) === day.start && timeOf(b.end) === day.end && b.tz === tz) return;
    plan.update.push({ item: first.item, content: { ...b, start: `${b.start.slice(0, 11)}${day.start}`, end: `${b.end.slice(0, 11)}${day.end}`, tz } });
  });
  return plan;
}
