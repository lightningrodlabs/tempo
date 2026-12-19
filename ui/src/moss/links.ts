import type { ActionHash, DnaHash } from '@holochain/client';
import { NULL_HASH, type WAL } from '@theweave/api';
import { Temporal } from 'temporal-polyfill';
import { FOUR_DAYS } from '../event/four-days';

export type ViewName = 'month' | 'week' | '4days' | 'day';

export type Link =
  | { kind: 'event'; root: ActionHash; occurrence?: string }
  | { kind: 'view'; view: ViewName; date?: string };

const VIEWS: ViewName[] = ['month', 'week', '4days', 'day'];

const SCHEDULE_X: Record<ViewName, string> = {
  month: 'month-grid',
  week: 'week',
  '4days': FOUR_DAYS,
  day: 'day',
};

/** The Schedule-X view name of a view. */
export function scheduleXView(view: ViewName): string {
  return SCHEDULE_X[view];
}

/** The view of a Schedule-X view name. The month agenda counts as the month. */
export function viewName(name: string): ViewName | undefined {
  if (name === 'month-agenda') return 'month';
  return VIEWS.find((v) => SCHEDULE_X[v] === name);
}

/** A link to an event, or to one occurrence of a repeating event. */
export function eventWal(dna: DnaHash, root: ActionHash, occurrence?: string): WAL {
  return { hrl: [dna, root], context: occurrence === undefined ? undefined : { occurrence } };
}

/** A link to a calendar view on a date. The null hash marks it as a view. */
export function viewWal(dna: DnaHash, view: ViewName, date: string): WAL {
  return { hrl: [dna, NULL_HASH], context: { view, date } };
}

function isNullHash(hash: Uint8Array): boolean {
  return hash.length === NULL_HASH.length && hash.every((b, i) => b === NULL_HASH[i]);
}

function validDate(date: unknown): date is string {
  if (typeof date !== 'string') return false;
  try {
    Temporal.PlainDate.from(date, { overflow: 'reject' });
    return true;
  } catch {
    return false;
  }
}

/** What a link points to, or undefined when it is not a link this app understands. */
export function parseLink(wal: WAL): Link | undefined {
  const hash = (wal?.hrl as Uint8Array[] | undefined)?.[1];
  if (!(hash instanceof Uint8Array)) return undefined;
  const context = wal.context as { view?: unknown; date?: unknown; occurrence?: unknown } | undefined;
  if (isNullHash(hash)) {
    if (!context || !VIEWS.includes(context.view as ViewName) || !validDate(context.date)) return undefined;
    return { kind: 'view', view: context.view as ViewName, date: context.date };
  }
  const occurrence = typeof context?.occurrence === 'string' ? context.occurrence : undefined;
  return { kind: 'event', root: hash, occurrence };
}
