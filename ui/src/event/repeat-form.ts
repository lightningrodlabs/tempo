import { Temporal } from 'temporal-polyfill';
import type { EventContent } from './model';
import { untilBefore } from './repeat';

export type Freq = 'none' | 'daily' | 'weekdays' | 'weekly' | 'monthly-day' | 'monthly-nth' | 'yearly' | 'custom';

export interface RepeatForm {
  freq: Freq;
  interval: number;
  /** Weekday codes (MO..SU) for `weekly`. Other kinds hold the weekday of the start. */
  byDay: string[];
  end: { type: 'never' } | { type: 'until'; date: string } | { type: 'count'; count: number };
  /** The rule text for `custom`. */
  custom: string;
}

export const WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const WORKDAYS = WEEKDAYS.slice(0, 5);
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const LONG_DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth'];

const startDate = (e: EventContent) => Temporal.PlainDate.from(e.start.slice(0, 10));
const startDay = (e: EventContent) => WEEKDAYS[startDate(e).dayOfWeek - 1];
const sortDays = (days: string[]) => WEEKDAYS.filter((d) => days.includes(d));

/** The week of the month of the start, as BYDAY wants it: 1 to 4, or -1 in the last 7 days. */
function nthOf(e: EventContent): number {
  const d = startDate(e);
  return d.day + 7 > d.daysInMonth ? -1 : Math.ceil(d.day / 7);
}

const blank = (e: EventContent): RepeatForm => ({
  freq: 'none',
  interval: 1,
  byDay: [startDay(e)],
  end: { type: 'never' },
  custom: '',
});

function parts(rrule: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const p of rrule.trim().replace(/^RRULE:/i, '').split(';')) {
    const [k, v] = p.split('=');
    if (k && v !== undefined) map.set(k.toUpperCase(), v.toUpperCase());
  }
  return map;
}

/** The date of the last occurrence that UNTIL allows. */
function untilDate(until: string, e: EventContent): string | undefined {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z?)?$/.exec(until);
  if (!m) return undefined;
  const date = Temporal.PlainDate.from({ year: +m[1], month: +m[2], day: +m[3] });
  if (e.allDay || !m[4]) return date.toString();
  const at = Temporal.ZonedDateTime.from({
    year: +m[1], month: +m[2], day: +m[3], hour: +m[4], minute: +m[5], second: +m[6], timeZone: 'UTC',
  }).withTimeZone(e.tz!);
  const startTime = Temporal.PlainTime.from(e.start.slice(11, 16));
  const lastDate = Temporal.PlainTime.compare(at.toPlainTime(), startTime) >= 0 ? at.toPlainDate() : at.toPlainDate().subtract({ days: 1 });
  return lastDate.toString();
}

/** The form that shows `rrule`. A rule the form cannot show becomes `custom`. */
export function formFromRule(rrule: string | undefined, e: EventContent): RepeatForm {
  const form = blank(e);
  if (!rrule || !rrule.trim()) return form;
  const custom = { ...form, freq: 'custom' as Freq, custom: rrule.trim() };
  const p = parts(rrule);
  const known = new Set(['FREQ', 'INTERVAL', 'BYDAY', 'BYMONTHDAY', 'COUNT', 'UNTIL', 'WKST']);
  if ([...p.keys()].some((k) => !known.has(k))) return custom;

  const interval = p.has('INTERVAL') ? Number(p.get('INTERVAL')) : 1;
  if (!Number.isInteger(interval) || interval < 1) return custom;
  form.interval = interval;

  if (p.has('COUNT')) {
    const count = Number(p.get('COUNT'));
    if (!Number.isInteger(count) || count < 1) return custom;
    form.end = { type: 'count', count };
  } else if (p.has('UNTIL')) {
    const date = untilDate(p.get('UNTIL')!, e);
    if (!date) return custom;
    form.end = { type: 'until', date };
  }

  const byDay = p.get('BYDAY')?.split(',') ?? [];
  const byMonthDay = p.get('BYMONTHDAY');
  const freq = p.get('FREQ');
  if (freq === 'DAILY' && !byDay.length && !byMonthDay) form.freq = 'daily';
  else if (freq === 'WEEKLY' && !byMonthDay && byDay.every((d) => WEEKDAYS.includes(d))) {
    const days = byDay.length ? sortDays(byDay) : [startDay(e)];
    if (interval === 1 && days.join() === WORKDAYS.join()) {
      form.freq = 'weekdays';
      form.byDay = WORKDAYS;
    } else {
      form.freq = 'weekly';
      form.byDay = days;
    }
  } else if (freq === 'MONTHLY' && !byDay.length && (!byMonthDay || Number(byMonthDay) === startDate(e).day)) {
    form.freq = 'monthly-day';
  } else if (freq === 'MONTHLY' && !byMonthDay && byDay.length === 1 && byDay[0] === `${nthOf(e)}${startDay(e)}`) {
    form.freq = 'monthly-nth';
  } else if (freq === 'YEARLY' && !byDay.length && !byMonthDay) form.freq = 'yearly';
  else return custom;
  return form;
}

/** The rule text for `form`, or undefined for `none`. */
/** The rule to store for `form`: the stored text of `series` when the form shows it unchanged. */
export function ruleForSave(form: RepeatForm, series: EventContent): string | undefined {
  const same = JSON.stringify(form) === JSON.stringify(formFromRule(series.rrule, series));
  return same && series.rrule ? series.rrule : ruleFromForm(form, series);
}

export function ruleFromForm(form: RepeatForm, e: EventContent): string | undefined {
  if (form.freq === 'none') return undefined;
  if (form.freq === 'custom') return form.custom.trim() || undefined;
  const every = form.interval > 1 ? [`INTERVAL=${form.interval}`] : [];
  const byFreq: Record<Exclude<Freq, 'none' | 'custom'>, string[]> = {
    daily: ['FREQ=DAILY', ...every],
    weekdays: ['FREQ=WEEKLY', `BYDAY=${WORKDAYS.join(',')}`],
    weekly: ['FREQ=WEEKLY', ...every, `BYDAY=${sortDays(form.byDay.length ? form.byDay : [startDay(e)]).join(',')}`],
    'monthly-day': ['FREQ=MONTHLY', ...every, `BYMONTHDAY=${startDate(e).day}`],
    'monthly-nth': ['FREQ=MONTHLY', ...every, `BYDAY=${nthOf(e)}${startDay(e)}`],
    yearly: ['FREQ=YEARLY', ...every],
  };
  const rule = byFreq[form.freq].join(';');
  if (form.end.type === 'count') return `${rule};COUNT=${form.end.count}`;
  if (form.end.type === 'until') {
    const next = Temporal.PlainDate.from(form.end.date).add({ days: 1 }).toString();
    return untilBefore({ ...e, rrule: rule }, e.allDay ? next : `${next}T${e.start.slice(11, 16)}`);
  }
  return rule;
}

const plural = (n: number, one: string) => (n === 1 ? one : `${n} ${one}s`);
const shortDate = (d: Temporal.PlainDate) => `${MONTHS[d.month - 1]} ${d.day}, ${d.year}`;

/** A short English description of `rrule`, for example "Weekly on Mon, Wed". */
export function describeRule(rrule: string | undefined, e: EventContent): string {
  const form = formFromRule(rrule, e);
  if (form.freq === 'none') return 'Does not repeat';
  if (form.freq === 'custom') return `Custom: ${form.custom}`;
  const n = form.interval;
  const d = startDate(e);
  const nth = nthOf(e);
  const head: Record<Exclude<Freq, 'none' | 'custom'>, string> = {
    daily: n === 1 ? 'Daily' : `Every ${plural(n, 'day')}`,
    weekdays: 'Every weekday',
    weekly: `${n === 1 ? 'Weekly' : `Every ${plural(n, 'week')}`} on ${form.byDay.map((x) => DAY_NAMES[WEEKDAYS.indexOf(x)]).join(', ')}`,
    'monthly-day': `${n === 1 ? 'Monthly' : `Every ${plural(n, 'month')}`} on day ${d.day}`,
    'monthly-nth': `${n === 1 ? 'Monthly' : `Every ${plural(n, 'month')}`} on the ${nth === -1 ? 'last' : ORDINALS[nth - 1]} ${LONG_DAY_NAMES[d.dayOfWeek - 1]}`,
    yearly: `${n === 1 ? 'Yearly' : `Every ${plural(n, 'year')}`} on ${MONTHS[d.month - 1]} ${d.day}`,
  };
  const text = head[form.freq];
  if (form.end.type === 'count') return `${text}, ${form.end.count} times`;
  if (form.end.type === 'until') return `${text} until ${shortDate(Temporal.PlainDate.from(form.end.date))}`;
  return text;
}
