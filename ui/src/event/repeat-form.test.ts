import 'temporal-polyfill/global';
import { describe, expect, it } from 'vitest';
import type { EventContent } from './model';
import { describeRule, formFromRule, ruleForSave, ruleFromForm, type RepeatForm } from './repeat-form';

// Tuesday, the third Tuesday of March 2027.
const e: EventContent = { v: 1, title: 'Sync', tags: [], start: '2027-03-16T10:00', end: '2027-03-16T11:00', tz: 'Europe/Berlin' };
const allDay: EventContent = { v: 1, title: 'Off', tags: [], allDay: true, start: '2027-03-16', end: '2027-03-17' };
const base: RepeatForm = { freq: 'none', interval: 1, byDay: ['TU'], end: { type: 'never' }, custom: '' };

describe('repeat form round trip', () => {
  it.each<[string, RepeatForm]>([
    ['none', base],
    ['daily', { ...base, freq: 'daily' }],
    ['every 3 days', { ...base, freq: 'daily', interval: 3 }],
    ['weekdays', { ...base, freq: 'weekdays', byDay: ['MO', 'TU', 'WE', 'TH', 'FR'] }],
    ['weekly on two days every 2 weeks', { ...base, freq: 'weekly', interval: 2, byDay: ['MO', 'WE'] }],
    ['monthly on the day', { ...base, freq: 'monthly-day' }],
    ['monthly on the nth weekday', { ...base, freq: 'monthly-nth' }],
    ['yearly, 5 times', { ...base, freq: 'yearly', end: { type: 'count', count: 5 } }],
    ['daily until a date', { ...base, freq: 'daily', end: { type: 'until', date: '2027-04-01' } }],
  ])('%s', (_name, form) => {
    expect(formFromRule(ruleFromForm(form, e), e)).toEqual(form);
  });

  it('daily until a date, all day', () => {
    const form: RepeatForm = { ...base, freq: 'daily', end: { type: 'until', date: '2027-04-01' } };
    expect(formFromRule(ruleFromForm(form, allDay), allDay)).toEqual(form);
  });
});

describe('ruleFromForm', () => {
  it('none gives no rule', () => {
    expect(ruleFromForm(base, e)).toBeUndefined();
  });

  it('weekdays', () => {
    expect(ruleFromForm({ ...base, freq: 'weekdays' }, e)).toBe('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR');
  });

  it('the third Tuesday gives 3TU', () => {
    expect(ruleFromForm({ ...base, freq: 'monthly-nth' }, e)).toBe('FREQ=MONTHLY;BYDAY=3TU');
  });

  it('the last Tuesday gives -1TU', () => {
    const last = { ...e, start: '2027-03-30T10:00', end: '2027-03-30T11:00' };
    expect(ruleFromForm({ ...base, freq: 'monthly-nth' }, last)).toBe('FREQ=MONTHLY;BYDAY=-1TU');
  });

  it('until becomes UNTIL', () => {
    // The last occurrence is on Apr 1 at 10:00 CEST, so UNTIL is just before Apr 2 10:00 CEST.
    expect(ruleFromForm({ ...base, freq: 'daily', end: { type: 'until', date: '2027-04-01' } }, e)).toBe(
      'FREQ=DAILY;UNTIL=20270402T075959Z',
    );
  });

  it('custom gives its text', () => {
    expect(ruleFromForm({ ...base, freq: 'custom', custom: ' FREQ=HOURLY ' }, e)).toBe('FREQ=HOURLY');
  });
});

describe('formFromRule', () => {
  it('an unknown rule becomes custom', () => {
    expect(formFromRule('FREQ=MONTHLY;BYDAY=2FR', e)).toMatchObject({ freq: 'custom', custom: 'FREQ=MONTHLY;BYDAY=2FR' });
    expect(formFromRule('FREQ=HOURLY', e).freq).toBe('custom');
  });
});

describe('describeRule', () => {
  it.each<[string | undefined, string]>([
    [undefined, 'Does not repeat'],
    ['FREQ=WEEKLY;BYDAY=MO,WE', 'Weekly on Mon, Wed'],
    ['FREQ=MONTHLY;BYDAY=3TU', 'Monthly on the third Tuesday'],
    ['FREQ=DAILY;INTERVAL=2;COUNT=5', 'Every 2 days, 5 times'],
    ['FREQ=DAILY;UNTIL=20270104T085959Z', 'Daily until Jan 3, 2027'],
    ['FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', 'Every weekday'],
    ['FREQ=MONTHLY;BYDAY=-1TU', 'Monthly on the last Tuesday'],
    ['FREQ=MONTHLY;BYMONTHDAY=16', 'Monthly on day 16'],
    ['FREQ=YEARLY', 'Yearly on Mar 16'],
    ['FREQ=HOURLY', 'Custom: FREQ=HOURLY'],
  ])('%s', (rule, text) => {
    const at = rule?.includes('-1TU') ? { ...e, start: '2027-03-30T10:00', end: '2027-03-30T11:00' } : e;
    expect(describeRule(rule, at)).toBe(text);
  });
});

describe('ruleForSave', () => {
  it('keeps the stored text when the form did not change', () => {
    const series = { ...e, rrule: 'RRULE:FREQ=WEEKLY;COUNT=4' };
    expect(ruleForSave(formFromRule(series.rrule, series), series)).toBe('RRULE:FREQ=WEEKLY;COUNT=4');
  });
  it('writes the form when it changed', () => {
    const series = { ...e, rrule: 'FREQ=WEEKLY;COUNT=4' };
    expect(ruleForSave({ ...formFromRule(series.rrule, series), freq: 'daily' }, series)).toBe('FREQ=DAILY;COUNT=4');
  });
});
