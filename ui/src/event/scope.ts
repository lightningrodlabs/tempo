import { Temporal } from 'temporal-polyfill';
import type { EventContent } from './model';
import { countBefore, occurrenceAt, untilBefore } from './repeat';

/** Which occurrences of a repeating event an edit or delete changes. */
export type Scope = 'this' | 'following' | 'all';

/** What to write for the series record. */
export interface Plan {
  /** The new content of the series record. */
  update?: EventContent;
  /** A new series record. */
  create?: EventContent;
  /** Delete the series record. */
  remove?: true;
}

const minute = (p: Temporal.PlainDateTime) => p.toString({ smallestUnit: 'minute' });

/** The fields of an occurrence that are not its time or the series' repeat fields. */
function details(next: EventContent): Partial<EventContent> {
  const { rrule, exdates, overrides, start, end, tz, allDay, ...rest } = next;
  return rest;
}

const ruleOf = (series: EventContent, next: EventContent) => ('rrule' in next ? next.rrule : series.rrule);

/** The occurrence at `key` as the calendar shows it, with its override. */
const shownAt = (series: EventContent, key: string) => occurrenceAt(series, key).event;

const dateOf = (s: string) => Temporal.PlainDate.from(s.slice(0, 10));

/** The number of days from the date of `from` to the date of `to`. */
const daysBetween = (from: string, to: string) => dateOf(from).until(dateOf(to)).days;

/**
 * Moves a key of `series` by the same amount that the occurrence at `key` moved, from where it
 * shows to `next.start`. A switch between timed and all day keeps the date move and takes the new time.
 */
function keyShifter(series: EventContent, key: string, next: EventContent): (k: string) => string {
  const shown = shownAt(series, key);
  const days = daysBetween(shown.start, next.start);
  if (next.allDay) return (k) => dateOf(k).add({ days }).toString();
  if (series.allDay) return (k) => `${dateOf(k).add({ days }).toString()}T${next.start.slice(11, 16)}`;
  const delta = Temporal.PlainDateTime.from(shown.start).until(Temporal.PlainDateTime.from(next.start), { largestUnit: 'hour' });
  return (k) => minute(Temporal.PlainDateTime.from(k).add(delta));
}

/** `next`'s start and end moved to the first occurrence of the series. */
function seriesTime(series: EventContent, key: string, next: EventContent): Pick<EventContent, 'start' | 'end' | 'tz' | 'allDay'> {
  const start = keyShifter(series, key, next)(series.start);
  if (next.allDay) {
    const days = Temporal.PlainDate.from(next.start).until(Temporal.PlainDate.from(next.end)).days;
    return { start, end: Temporal.PlainDate.from(start).add({ days }).toString(), allDay: true };
  }
  const length = Temporal.PlainDateTime.from(next.start).until(Temporal.PlainDateTime.from(next.end), { largestUnit: 'hour' });
  return { start, end: minute(Temporal.PlainDateTime.from(start).add(length)), tz: next.tz ?? series.tz };
}

/** The fields of the series, with only the fields that `next` changed from the occurrence at `key`. */
function changedDetails(series: EventContent, key: string, next: EventContent): Record<string, unknown> {
  const out = details(series) as Record<string, unknown>;
  const before = details(shownAt(series, key)) as Record<string, unknown>;
  const after = details(next) as Record<string, unknown>;
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (JSON.stringify(before[k]) === JSON.stringify(after[k])) continue;
    if (after[k] === undefined) delete out[k];
    else out[k] = after[k];
  }
  return out;
}

const WEEKDAY_CODES = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];

/** `rrule` with its BYDAY weekdays and BYMONTHDAY days moved by `days`. A day out of range is dropped. */
export function shiftRule(rrule: string, days: number): string {
  if (days === 0) return rrule;
  let out = rrule.replace(/(^|;|:)BYDAY=([^;]*)/i, (_m, pre: string, list: string) => {
    const moved = list.split(',').map((d) => {
      const m = /^([+-]?\d*)([A-Z]{2})$/i.exec(d.trim());
      const i = m ? WEEKDAY_CODES.indexOf(m[2].toUpperCase()) : -1;
      return i < 0 ? d : m![1] + WEEKDAY_CODES[(((i + days) % 7) + 7) % 7];
    });
    return `${pre}BYDAY=${moved.join(',')}`;
  });
  out = out.replace(/(^|;|:)BYMONTHDAY=([^;]*)/i, (_m, pre: string, list: string) => {
    const moved = list
      .split(',')
      .map(Number)
      .map((n) => n + days)
      .filter((n) => Number.isInteger(n) && n !== 0 && n >= -31 && n <= 31 && (n > 0) === (n - days > 0));
    return moved.length ? `${pre}BYMONTHDAY=${moved.join(',')}` : pre === ';' ? '' : pre;
  });
  return out.replace(/;;+/g, ';').replace(/;$/, '');
}

/** The rule for the edited series: when the person kept the rule, it moves with the occurrence. */
function movedRule(series: EventContent, key: string, next: EventContent, rrule: string | undefined): string | undefined {
  if (!rrule || rrule !== series.rrule) return rrule;
  return shiftRule(rrule, daysBetween(shownAt(series, key).start, next.start));
}

function moveKeys(series: EventContent, pick: (k: string) => boolean, shift: (k: string) => string) {
  const exdates = (series.exdates ?? []).filter(pick).map(shift).filter((k): k is string => !!k);
  const overrides: Record<string, Partial<EventContent>> = {};
  for (const [k, v] of Object.entries(series.overrides ?? {})) {
    const moved = pick(k) ? shift(k) : undefined;
    if (moved) overrides[moved] = v;
  }
  return { exdates, overrides };
}

const isFirst = (series: EventContent, key: string) => {
  try {
    return countBefore(series, key) === 0;
  } catch {
    return true;
  }
};

/** The repeat fields of `series` before `key`, and the rule that ends just before it. */
function endBefore(series: EventContent, key: string): EventContent {
  return { ...series, rrule: untilBefore(series, key), ...moveKeys(series, (k) => k < key, (k) => k) };
}

function editThis(series: EventContent, key: string, next: EventContent): Plan {
  const base = occurrenceAt({ ...series, overrides: undefined }, key).event as Record<string, unknown>;
  const after = next as Record<string, unknown>;
  const diff: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(base), ...Object.keys(after)])) {
    if (k === 'v' || k === 'rrule' || k === 'exdates' || k === 'overrides') continue;
    if (JSON.stringify(base[k]) !== JSON.stringify(after[k])) diff[k] = after[k] === undefined ? null : after[k];
  }
  const overrides = { ...(series.overrides ?? {}) };
  if (Object.keys(diff).length === 0) delete overrides[key];
  else overrides[key] = diff as Partial<EventContent>;
  return { update: { ...series, overrides } };
}

function editAll(series: EventContent, key: string, next: EventContent): Plan {
  const shift = keyShifter(series, key, next);
  return {
    update: {
      ...(changedDetails(series, key, next) as EventContent),
      v: 1,
      ...seriesTime(series, key, next),
      rrule: movedRule(series, key, next, ruleOf(series, next)),
      ...moveKeys(series, () => true, shift),
    },
  };
}

function editFollowing(series: EventContent, key: string, next: EventContent): Plan {
  if (isFirst(series, key)) return editAll(series, key, next);
  let rrule = ruleOf(series, next);
  const count = /(^|;)COUNT=(\d+)/i.exec(series.rrule ?? '');
  if (rrule === series.rrule && count) {
    const left = Math.max(1, Number(count[2]) - countBefore(series, key));
    rrule = rrule!.replace(/COUNT=\d+/i, `COUNT=${left}`);
  }
  if (ruleOf(series, next) === series.rrule) rrule = shiftRule(rrule!, daysBetween(shownAt(series, key).start, next.start));
  // The occurrence at `key` is `next` itself, so only later keys move to the new series.
  const carried = moveKeys(series, (k) => k > key, keyShifter(series, key, next));
  return {
    update: endBefore(series, key),
    create: {
      ...(changedDetails(series, key, next) as EventContent),
      v: 1,
      start: next.start,
      end: next.end,
      ...(next.allDay ? { allDay: true } : { tz: next.tz ?? series.tz }),
      rrule,
      ...carried,
    },
  };
}

/** What to write when a person edits the occurrence at `key` to `next` with `scope`. */
export function planEdit(series: EventContent, key: string, scope: Scope, next: EventContent): Plan {
  if (scope === 'this') return editThis(series, key, next);
  if (scope === 'all') return editAll(series, key, next);
  return editFollowing(series, key, next);
}

/** What to write when a person deletes the occurrence at `key` with `scope`. */
export function planDelete(series: EventContent, key: string, scope: Scope): Plan {
  if (scope === 'all') return { remove: true };
  if (scope === 'following') return isFirst(series, key) ? { remove: true } : { update: endBefore(series, key) };
  const overrides = { ...(series.overrides ?? {}) };
  delete overrides[key];
  const exdates = [...new Set([...(series.exdates ?? []), key])];
  return { update: { ...series, exdates, overrides } };
}
