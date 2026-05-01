<script lang="ts">
  import { ScheduleXCalendar } from '@schedule-x/svelte';
  import {
    createCalendar,
    createViewDay,
    createViewWeek,
    createViewMonthGrid,
    createViewMonthAgenda,
    viewWeek,
  } from '@schedule-x/calendar';
  import { Temporal } from 'temporal-polyfill';
  import '@schedule-x/theme-default/dist/index.css';

  const now = Temporal.Now.zonedDateTimeISO();
  const eventOneStart = now.add({ hours: 1 }).round({ smallestUnit: 'minute', roundingMode: 'floor' });
  const eventOneEnd = eventOneStart.add({ hours: 1 });
  const eventTwoStart = now.add({ days: 1 }).round({ smallestUnit: 'minute', roundingMode: 'floor' });
  const eventTwoEnd = eventTwoStart.add({ hours: 1 });

  const calendarApp = createCalendar({
    views: [
      createViewDay(),
      createViewWeek(),
      createViewMonthGrid(),
      createViewMonthAgenda(),
    ],
    defaultView: viewWeek.name,
    events: [
      {
        id: '1',
        title: 'Welcome to Tempo',
        start: eventOneStart,
        end: eventOneEnd,
      },
      {
        id: '2',
        title: 'Sample meeting',
        start: eventTwoStart,
        end: eventTwoEnd,
      },
    ],
  });
</script>

<div class="sx-wrapper">
  <ScheduleXCalendar {calendarApp} />
</div>

<style>
  .sx-wrapper {
    height: 100%;
    width: 100%;
  }
</style>
