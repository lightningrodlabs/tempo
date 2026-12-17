import 'temporal-polyfill/global';
import { describe, expect, it } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { createViewFourDays, fourDayApp } from './four-days';

describe('4 days view', () => {
  const view = createViewFourDays();
  const config = {
    calendarConfig: { dayBoundaries: { value: { start: 0, end: 2400 } }, timezone: { value: 'UTC' } },
    date: Temporal.PlainDate.from('2026-12-17'),
  } as any;

  it('covers the selected day and the three after it', () => {
    const r = view.setDateRange(config);
    expect(r.start.toPlainDate().toString()).toBe('2026-12-17');
    expect(r.end.toPlainDate().toString()).toBe('2026-12-20');
  });

  it('moves by 4 days', () => {
    expect(view.backwardForwardUnits).toBe(4);
    expect(view.backwardForwardFn(Temporal.PlainDate.from('2026-12-17'), 4).toString()).toBe('2026-12-21');
  });

  it('gives the week grid a 4-day week from the selected day', () => {
    const real = {
      config: { weekOptions: { value: { nDays: 7, gridHeight: 1600 } }, timezone: { value: 'UTC' } },
      timeUnitsImpl: { getWeekFor: () => [], getMonthsFor: () => 'months' },
      translate: () => 'x',
    };
    const app = fourDayApp(real);
    const week = app.timeUnitsImpl.getWeekFor(Temporal.PlainDate.from('2026-12-17'));
    expect(week[0].toPlainDate().toString()).toBe('2026-12-17');
    expect(app.config.weekOptions.value).toEqual({ nDays: 4, gridHeight: 1600 });
    expect(app.config.timezone.value).toBe('UTC');
    expect(app.timeUnitsImpl.getMonthsFor()).toBe('months');
    expect(app.translate()).toBe('x');
  });

  it('leaves the real configuration alone', () => {
    const real = {
      config: { weekOptions: { value: { nDays: 7 } }, timezone: { value: 'UTC' } },
      timeUnitsImpl: { getWeekFor: () => [] },
    };
    fourDayApp(real).timeUnitsImpl.getWeekFor(Temporal.PlainDate.from('2026-12-17'));
    expect(real.config.weekOptions.value.nDays).toBe(7);
    expect(real.timeUnitsImpl.getWeekFor()).toEqual([]);
  });
});
