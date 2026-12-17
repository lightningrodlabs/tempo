import { createPreactView, createViewWeek, setRangeForDay } from '@schedule-x/calendar';
import type { Temporal } from 'temporal-polyfill';

export const FOUR_DAYS = 'four-days';
const N = 4;

/**
 * A rolling 4-day view. Schedule-X has none: it draws the selected day and the
 * next three with the week view's grid, which syncWeekGrid points at those days.
 */
export function createViewFourDays() {
  const week = createViewWeek() as any;
  return createPreactView({
    name: FOUR_DAYS,
    label: '4 days',
    Component: week.Component,
    setDateRange: (config: any) => ({
      start: setRangeForDay(config).start,
      end: setRangeForDay({ ...config, date: config.date.add({ days: N - 1 }) }).end,
    }),
    hasSmallScreenCompat: true,
    hasWideScreenCompat: true,
    backwardForwardFn: (date: Temporal.PlainDate, n: number) => date.add({ days: n }),
    backwardForwardUnits: N,
  } as any);
}

/**
 * The week grid shows weekOptions.nDays days from firstDayOfWeek. In the 4-day view
 * those follow the range; in every other view they go back to a normal week.
 */
export function syncWeekGrid($app: any, firstDayOfWeek: number): void {
  const four = $app.calendarState.view.value === FOUR_DAYS;
  const start = $app.calendarState.range.value?.start;
  const first = four && start ? start.dayOfWeek : firstDayOfWeek;
  const nDays = four ? N : 7;
  const config = $app.config;
  if (config.firstDayOfWeek.value !== first) config.firstDayOfWeek.value = first;
  if (config.weekOptions.value.nDays !== nDays) config.weekOptions.value = { ...config.weekOptions.value, nDays };
}
