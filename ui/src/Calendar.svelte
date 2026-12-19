<script lang="ts">
  import { onDestroy } from 'svelte';
  import { ScheduleXCalendar } from '@schedule-x/svelte';
  import {
    createCalendar,
    createViewDay,
    createViewWeek,
    createViewMonthGrid,
    createViewMonthAgenda,
    viewWeek,
  } from '@schedule-x/calendar';
  import { createDragAndDropPlugin } from '@schedule-x/drag-and-drop';
  import { createResizePlugin } from '@schedule-x/resize';
  import { createEventsServicePlugin } from '@schedule-x/events-service';
  import { createScrollControllerPlugin } from '@schedule-x/scroll-controller';
  import { createCurrentTimePlugin } from '@schedule-x/current-time';
  import { Temporal } from 'temporal-polyfill';
  import '@schedule-x/theme-default/dist/index.css';
  import '@shoelace-style/shoelace/dist/components/button/button.js';
  import type { CalendarStore } from './store/calendar-store';
  import type { CalendarItem } from './event/schedulex';
  import { endedIds, sameSet } from './event/ended';
  import { fromScheduleX, hasEnded, idOf, toScheduleX } from './event/schedulex';
  import { newEvent } from './event/draft';
  import { createViewFourDays } from './event/four-days';
  import { mayEdit } from './tempo/client';
  import EventDialog, { type EditorDraft } from './components/EventDialog.svelte';
  import MyTime from './components/MyTime.svelte';
  import ScopeDialog from './components/ScopeDialog.svelte';
  import type { Scope } from './event/scope';
  import { needsScope, saveChange, type Change } from './store/save';
  import type { EventContent } from './event/model';
  import type { TimeBox } from './busy/view';
  import { backgroundEvents, boxEvent } from './busy/draw';
  import VisibilityBar from './components/VisibilityBar.svelte';
  import { derived } from 'svelte/store';
  import { snapResize, startHandle, type StartHandleOptions } from './event/start-handle';
  import { renderHour } from './event/hour-label';

  export let calendar: CalendarStore;

  const tz = calendar.viewerTz;
  const eventsService = createEventsServicePlugin();
  let byId = new Map<string, CalendarItem>();
  let draft: EditorDraft | undefined;
  let myTime = false;

  // colorName becomes a CSS variable name, so it uses letters only.
  const calendars: Record<string, any> = Object.fromEntries(
    calendar.groups.map((g, i) => [
      g.meta.id,
      {
        colorName: `group${String.fromCharCode(97 + (i % 26))}`,
        label: g.meta.name,
        lightColors: { main: g.meta.color, container: `${g.meta.color}33`, onContainer: '#1a1a1a' },
        darkColors: { main: g.meta.color, container: `${g.meta.color}66`, onContainer: '#ffffff' },
      },
    ]),
  );

  calendars.busy = {
    colorName: 'busy',
    label: 'Busy',
    lightColors: { main: '#8a8f98', container: '#8a8f9833', onContainer: '#1a1a1a' },
    darkColors: { main: '#8a8f98', container: '#8a8f9866', onContainer: '#ffffff' },
  };

  function report(e: unknown) {
    console.error('[Tempo]', e);
  }

  /** A drag of a repeating occurrence, waiting for the person to choose a scope. */
  let pendingMove: { ci: CalendarItem; moved: EventContent } | undefined;

  /** Shows the events again, so that Schedule-X puts a moved event back where it was. */
  function putBack(e?: unknown) {
    if (e) report(e);
    show([...byId.values()]);
  }

  /** The change that a drag makes: the item keeps its own rule and people. */
  function moveOf(ci: CalendarItem, moved: EventContent): Change {
    return { kind: 'update', item: ci.item, series: ci.series, occurrence: ci.occurrence, event: moved, edit: ci.item.record.edit, people: ci.item.record.people };
  }

  /** Saves a drag, or waits for a scope when it moves one occurrence of a repeating event. */
  function saveMove(ci: CalendarItem, moved: EventContent) {
    const change = moveOf(ci, moved);
    if (needsScope(change)) {
      pendingMove = { ci, moved };
      return;
    }
    saveChange(calendar.group(ci.groupId)!, change).catch(putBack);
  }

  /** The start handle of all-day events: the last day it keeps, and the move it makes. */
  const startOptions: StartHandleOptions = {
    lastDay(id) {
      const ci = byId.get(id);
      return ci?.event.allDay ? Temporal.PlainDate.from(ci.event.end).subtract({ days: 1 }).toString() : undefined;
    },
    move(id, start) {
      const ci = byId.get(id);
      if (!ci) return;
      const last = Temporal.PlainDate.from(ci.event.end).subtract({ days: 1 });
      saveMove(ci, fromScheduleX(ci.event, { start: Temporal.PlainDate.from(start), end: last }));
    },
  };

  function moveWithScope(e: CustomEvent<Scope>) {
    const { ci, moved } = pendingMove!;
    pendingMove = undefined;
    saveChange(calendar.group(ci.groupId)!, moveOf(ci, moved), e.detail).catch(putBack);
  }

  function cancelMove() {
    pendingMove = undefined;
    putBack();
  }

  let shown: CalendarItem[] = [];
  let ended = new Set<string>();

  let boxList: TimeBox[] = [];
  let nameMap = new Map<string, string>();

  function show(items: CalendarItem[]) {
    shown = items;
    const now = Temporal.Now.instant();
    ended = endedIds(items, now, tz);
    byId = new Map(items.map((ci) => [idOf(ci.groupId, ci.item.root, ci.occurrence), ci]));
    const boxEvents = boxList.map((b) => boxEvent(b, nameMap, tz));
    eventsService.set([
      ...boxEvents,
      ...items.map((ci) => {
        const sx = toScheduleX(ci, tz) as any;
        const group = calendar.group(ci.groupId)!;
        const options: Record<string, unknown> = {};
        const classes: string[] = [];
        if (ci.item.provisional || !mayEdit(ci.item.record, group.client.myPubKey)) Object.assign(options, { disableDND: true, disableResize: true });
        else classes.push('tempo-resizable');
        if (ci.myStatus === 'declined') classes.push('tempo-declined');
        if (ci.myStatus === 'maybe') classes.push('tempo-maybe');
        // An invitation the viewer has not answered yet.
        if (ci.invited && !ci.myStatus && !hasEnded(ci.event, now, tz)) classes.push('tempo-pending');
        if (hasEnded(ci.event, now, tz)) classes.push('tempo-past');
        if (classes.length) options.additionalClasses = classes;
        if (Object.keys(options).length) sx._options = options;
        return sx;
      }),
    ]);
  }

  /** Now, as HH:mm, so the first scroll puts the current-time line at the top. */
  function scrollStart(): string {
    const now = Temporal.Now.zonedDateTimeISO(tz);
    return `${String(now.hour).padStart(2, '0')}:${String(now.minute).padStart(2, '0')}`;
  }

  const scroller = createScrollControllerPlugin({ initialScroll: scrollStart() });

  /**
   * Moss can render the tool in a hidden frame. Its grid then has no height, so the first scroll
   * does nothing. Scroll again the first time the grid gets a height, and never after that.
   */
  let resize: ResizeObserver | undefined;
  function watchVisible(wrapper: HTMLElement | undefined) {
    if (!wrapper || resize) return;
    let scrolled = false;
    resize = new ResizeObserver(() => {
      const grid = wrapper.querySelector<HTMLElement>('.sx__view-container');
      const visible = !!grid && grid.clientHeight > 0;
      if (visible && !scrolled) {
        scrolled = true;
        try {
          scroller.scrollTo(scrollStart());
        } catch {
          // The view has no time grid, for example the month view.
        }
      }
    });
    resize.observe(wrapper);
  }

  /** Week stays in the view menu on a narrow calendar, where Schedule-X drops it. */
  const weekView = createViewWeek();
  weekView.hasSmallScreenCompat = true;

  const calendarApp = createCalendar(
    {
      views: [createViewDay(), createViewFourDays(), weekView, createViewMonthGrid(), createViewMonthAgenda()],
      defaultView: viewWeek.name,
      timezone: tz as any,
      calendars,
      events: [],
      callbacks: {
        onRangeUpdate(range) {
          calendar.setRange(range.start.toPlainDate(), range.end.toPlainDate()).catch(report);
        },
        onRender($app: any) {
          watchVisible($app.elements.calendarWrapper);
          const range = $app.calendarState.range.value;
          if (range) calendar.setRange(range.start.toPlainDate(), range.end.toPlainDate()).catch(report);
        },
        onEventUpdate(updated) {
          const ci = byId.get(String(updated.id));
          if (ci) saveMove(ci, fromScheduleX(ci.event, { start: updated.start, end: updated.end }));
        },
        onEventClick(clicked) {
          const ci = byId.get(String(clicked.id));
          if (ci)
            draft = {
              mode: 'edit',
              groupId: ci.groupId,
              item: ci.item,
              event: ci.event,
              occurrence: ci.occurrence,
              series: ci.series,
              origin: originRect(),
            };
        },
        onClickDateTime(dt) {
          const at = dt.round({ smallestUnit: 'minute', roundingIncrement: 15, roundingMode: 'floor' });
          draft = { mode: 'new', event: newEvent({ dateTime: at.toPlainDateTime().toString(), tz }), origin: originRect() };
        },
        onClickDate(date) {
          draft = { mode: 'new', event: newEvent({ date: date.toString() }), origin: originRect() };
        },
      },
    },
    [
      createDragAndDropPlugin(15),
      snapResize(createResizePlugin(15), () => wrapper),
      eventsService,
      // Open the day views with the current-time line at the top.
      scroller,
      createCurrentTimePlugin(),
    ],
  );
  // Our own hour labels, with a small AM or PM. Schedule-X uses its default locale, en-US.
  calendarApp._setCustomComponentFn('weekGridHour', (el, props) => renderHour(el, Number(props.hour), 'en-US'));

  const unsubscribe = derived([calendar.events, calendar.boxes, calendar.names], (v) => v).subscribe(([items, boxes, names]) => {
    boxList = boxes;
    nameMap = names;
    show(items);
  });
  const unsubscribeBands = derived([calendar.bands, calendar.outside], (v) => v).subscribe(([bands, outside]) => {
    eventsService.setBackgroundEvents(backgroundEvents(bands, outside, tz) as any);
  });
  // Each minute, redraw only if an event has ended, so it dims.
  const redraw = setInterval(() => {
    if (!sameSet(ended, endedIds(shown, Temporal.Now.instant(), tz))) show(shown);
  }, 60_000);
  const stopWatch = calendar.watch();
  onDestroy(() => {
    unsubscribe();
    unsubscribeBands();
    clearInterval(redraw);
    resize?.disconnect();
    stopWatch();
  });

  function onDuplicate(e: CustomEvent<EditorDraft>) {
    draft = e.detail;
  }

  function onMyTimeOpen(e: CustomEvent<EditorDraft>) {
    myTime = false;
    draft = e.detail;
  }

  function newEventNow() {
    const now = Temporal.Now.zonedDateTimeISO(tz).round({ smallestUnit: 'hour', roundingMode: 'ceil' });
    draft = {
      mode: 'new',
      event: newEvent({ dateTime: now.toPlainDateTime().toString(), tz }),
      origin: newButton?.getBoundingClientRect(),
    };
  }

  /** The last pointer press in the calendar, for the dialog to grow out of. */
  let pressed: { target: EventTarget | null; x: number; y: number } | undefined;
  let newButton: HTMLElement | undefined;
  let wrapper: HTMLElement | undefined;
  const onPointerDown = (e: PointerEvent) => (pressed = { target: e.target, x: e.clientX, y: e.clientY });

  /** The clicked event, else a small rect at the pointer. */
  function originRect(): DOMRect | undefined {
    const p = pressed;
    pressed = undefined;
    if (!p) return undefined;
    const el = p.target instanceof Element ? p.target.closest('.sx__event') : null;
    return el ? el.getBoundingClientRect() : new DOMRect(p.x - 1, p.y - 1, 2, 2);
  }
</script>

<div class="toolbar">
  <sl-button bind:this={newButton} size="small" variant="primary" on:click={newEventNow}>New event</sl-button>
  <sl-button size="small" on:click={() => (myTime = true)}>My time</sl-button>
  <VisibilityBar {calendar} />
</div>

<!-- svelte-ignore a11y-no-static-element-interactions -->
<div class="sx-wrapper" bind:this={wrapper} use:startHandle={startOptions} on:pointerdown|capture={onPointerDown}>
  <ScheduleXCalendar {calendarApp} />
</div>

<ScopeDialog open={!!pendingMove} action="edit" on:choose={moveWithScope} on:cancel={cancelMove} />

{#if myTime}
  <MyTime {calendar} on:open={onMyTimeOpen} on:close={() => (myTime = false)} />
{/if}

{#if draft}
  {#key draft}
    <EventDialog {calendar} {draft} on:close={() => (draft = undefined)} on:duplicate={onDuplicate} />
  {/key}
{/if}

<style>
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
    padding-bottom: 8px;
  }
  :global(.tempo-hour) {
    position: absolute;
    top: -0.75em;
    right: calc(100% + 4px);
    white-space: nowrap;
    color: var(--sx-color-neutral);
  }
  :global(.tempo-hour small) {
    font-size: 0.75em;
    margin-left: 1px;
  }
  /* A narrow calendar gets a narrow hour margin. */
  :global(.sx__is-calendar-small) {
    --sx-calendar-week-grid-padding-left: 40px;
  }
  :global(.sx__is-calendar-small .sx__week-grid__time-axis) {
    width: calc(100% - 30px);
  }
  :global(.sx__event.tempo-busy) {
    opacity: 0.85;
    cursor: default;
  }
  :global(.sx__event.tempo-soft) {
    opacity: 0.5;
    border: 1px dashed currentColor;
  }
  /* The start handle of an event, the same size as the Schedule-X end handle. */
  :global(.sx__date-grid-event.tempo-resizable:not(.sx__date-grid-event--overflow-left))::before {
    content: '';
    position: absolute;
    left: 0;
    top: 0;
    height: 100%;
    width: clamp(10px, 15px, 50%);
    cursor: ew-resize;
    z-index: 1;
    touch-action: none;
  }
  :global(.sx__event.tempo-declined) {
    opacity: 0.5;
    text-decoration: line-through;
  }
  :global(.sx__event.tempo-past) {
    opacity: 0.55;
  }
  /* An invitation without an answer: a dashed outline and a "?" badge. */
  :global(.sx__event.tempo-pending) {
    outline: 2px dashed currentColor;
    outline-offset: -2px;
  }
  :global(.sx__month-grid-event.tempo-pending) {
    position: relative;
  }
  :global(.sx__event.tempo-pending)::after {
    content: '?';
    position: absolute;
    top: 1px;
    right: 4px;
    font-weight: 700;
  }
  :global(.sx__event.tempo-maybe) {
    border: 1px dashed currentColor;
  }
  /* Only the time grid scrolls: the controls, the date and the day headers stay at the top.
     The Schedule-X Svelte component adds two wrappers without a height, so they get one here. */
  .sx-wrapper {
    flex: 1;
    min-height: 0;
    min-width: 0;
    width: 100%;
  }
  /* The calendar never gets wider than the window, so the page itself does not scroll. */
  .sx-wrapper :global(.sx__calendar-wrapper),
  .sx-wrapper :global(.sx__calendar) {
    min-width: 0;
  }
  /* The week has a true minimum width. Below it, the grid and its day headers scroll sideways together. */
  .sx-wrapper :global(.sx__view-container) {
    overflow-x: auto;
  }
  .sx-wrapper :global(.is-week-view .sx__week-wrapper) {
    min-width: calc(var(--sx-calendar-week-grid-padding-left) + 7 * 48px);
  }
  .sx-wrapper > :global(div),
  .sx-wrapper :global(.sx-svelte-calendar-wrapper) {
    height: 100%;
  }
</style>
