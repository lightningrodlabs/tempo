import 'temporal-polyfill/global';
import { describe, expect, it } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { createViewFourDays, FOUR_DAYS, syncWeekGrid } from './four-days';

const signal = <T>(value: T) => ({ value });

function fakeApp(view: string, start: Temporal.ZonedDateTime) {
  return {
    calendarState: { view: signal(view), range: signal({ start, end: start }) },
    config: { firstDayOfWeek: signal(1), weekOptions: signal({ nDays: 7, gridHeight: 1600 }) },
  };
}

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

  it('points the week grid at its first day', () => {
    const app = fakeApp(FOUR_DAYS, Temporal.ZonedDateTime.from('2026-12-17T00:00[UTC]'));
    syncWeekGrid(app as any, 1);
    expect(app.config.firstDayOfWeek.value).toBe(4);
    expect(app.config.weekOptions.value).toEqual({ nDays: 4, gridHeight: 1600 });
  });

  it('gives other views back the normal week', () => {
    const app = fakeApp('week', Temporal.ZonedDateTime.from('2026-12-17T00:00[UTC]'));
    app.config.firstDayOfWeek.value = 4;
    app.config.weekOptions.value = { nDays: 4, gridHeight: 1600 };
    syncWeekGrid(app as any, 1);
    expect(app.config.firstDayOfWeek.value).toBe(1);
    expect(app.config.weekOptions.value.nDays).toBe(7);
  });
});
