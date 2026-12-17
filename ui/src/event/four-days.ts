import { createPreactView, createViewWeek, setRangeForDay } from '@schedule-x/calendar';
import type { Temporal } from 'temporal-polyfill';

export const FOUR_DAYS = 'four-days';
const N = 4;

/**
 * The app as the week grid of the 4-day view sees it: weeks start on the given date and
 * have 4 days. It inherits everything else, so the real configuration never changes.
 */
export function fourDayApp($app: any): any {
  const timeUnitsImpl = Object.create($app.timeUnitsImpl);
  timeUnitsImpl.getWeekFor = (date: Temporal.PlainDate | Temporal.ZonedDateTime) => {
    const first = 'toPlainDate' in date ? date.toPlainDate() : date;
    const tz = $app.config.timezone.value;
    return Array.from({ length: 7 }, (_, i) => first.add({ days: i }).toZonedDateTime(tz));
  };
  const config = Object.create($app.config);
  Object.defineProperty(config, 'weekOptions', {
    value: {
      get value() {
        return { ...$app.config.weekOptions.value, nDays: N };
      },
    },
  });
  const app = Object.create($app);
  Object.defineProperty(app, 'timeUnitsImpl', { value: timeUnitsImpl });
  Object.defineProperty(app, 'config', { value: config });
  return app;
}

/** A rolling 4-day view. Schedule-X has none, so it reuses the week grid through fourDayApp. */
export function createViewFourDays() {
  const WeekWrapper = (createViewWeek() as any).Component;
  return createPreactView({
    name: FOUR_DAYS,
    label: '4\u00a0days', // non-breaking space: the view menu wraps a plain one
    Component: (props: any) => WeekWrapper({ ...props, $app: fourDayApp(props.$app) }),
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
