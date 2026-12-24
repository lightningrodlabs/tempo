<script lang="ts">
  import { onDestroy, setContext } from 'svelte';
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
  import '@shoelace-style/shoelace/dist/components/dropdown/dropdown.js';
  import '@shoelace-style/shoelace/dist/components/menu/menu.js';
  import '@shoelace-style/shoelace/dist/components/menu-item/menu-item.js';
  import type { CalendarStore } from './store/calendar-store';
  import type { CalendarItem } from './event/schedulex';
  import { endedIds, sameSet } from './event/ended';
  import { fromScheduleX, hasEnded, idOf, toScheduleX } from './event/schedulex';
  import { newEvent } from './event/draft';
  import { createViewFourDays } from './event/four-days';
  import { mayEdit } from './tempo/client';
  import EventDialog, { type EditorDraft } from './components/EventDialog.svelte';
  import MyTime from './components/MyTime.svelte';
  import ImportDialog from './components/ImportDialog.svelte';
  import { fromIcs } from './ics/import';
  import { toIcs } from './ics/export';
  import { fileName, visibleEvents } from './ics/files';
  import ScopeDialog from './components/ScopeDialog.svelte';
  import type { Scope } from './event/scope';
  import { needsScope, saveChange, type Change } from './store/save';
  import type { EventContent } from './event/model';
  import type { TimeBox } from './busy/view';
  import { backgroundEvents, boxEvent } from './busy/draw';
  import VisibilityBar from './components/VisibilityBar.svelte';
  import { derived, get } from 'svelte/store';
  import { snapResize, startHandle, type StartHandleOptions } from './event/start-handle';
  import { renderHour } from './event/hour-label';
  import type { WAL, WeaveClient } from '@theweave/api';
  import '@theweave/elements/dist/elements/wal-to-pocket.js';
  import '@theweave/elements/dist/elements/wal-strip.js';
  import { LINKS_BUCKET, linkItems, linksOf, saveLinks } from './moss/calendar-links';
  import type { GroupStore } from './store/group-store';
  import { scheduleXView, viewName, viewWal, type Link } from './moss/links';
  import { latestOnly, linkedEvent, openAt, openGroupMain, pocketGroup, toolId, whenItem } from './moss/open';
  import GroupIcon from './components/GroupIcon.svelte';
  import { mossContext } from './contexts';
  import { dark } from './theme';

  export let calendar: CalendarStore;
  /** In Moss: the client. The calendar then shows Moss elements. */
  export let weave: WeaveClient | undefined = undefined;
  /** A link to open: the calendar starts at its view and date, and an event link opens the event. */
  export let open: Link | undefined = undefined;
  /** The id of the group that an event link points to. */
  export let openGroup: string | undefined = undefined;

  setContext(mossContext, !!weave);

  /** Set inside one group's calendar, so its toolbar can open the merged view. */
  let mergedTool: string | undefined;
  if (weave) toolId(weave).then((id) => (mergedTool = id));
  /** In the merged view, the toolbar can open any one group's calendar. */
  const merged = (weave?.renderInfo as { type?: string } | undefined)?.type === 'cross-group-view';
  const onGroup = (e: CustomEvent) => weave && openGroupMain(weave, e.detail.item.value);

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

  const start = open ? openAt(open, Temporal.Now.plainDateISO(tz)) : undefined;

  /** The Schedule-X state, once the calendar exists. */
  let sxState: any;
  /** The link to the view on the screen, for the pocket button. */
  let pocketWal: WAL | undefined;

  /** Sets the pocket link from the newest call only, so a slow DNA read cannot leave an old link. */
  const setPocket = latestOnly<WAL>((wal) => (pocketWal = wal));
  function updatePocket() {
    if (!weave || !sxState) return;
    const view = viewName(sxState.calendarState.view.value);
    const date = sxState.datePickerState.selectedDate.value as Temporal.PlainDate;
    if (!view) return;
    const ids = calendar.groups.map((g) => g.meta.id);
    const dna = pocketGroup(calendar.groups, calendar.settings.homeGroup(ids)).dnaHash();
    setPocket(dna.then((d) => viewWal(d, view, date.toString()))).catch(report);
  }
  /** The group whose assets the toolbar strip shows: the group of the pocket link. */
  let linksGroup: GroupStore | undefined;
  let stopLinks = () => {};
  function watchLinks() {
    if (!weave) return;
    const ids = calendar.groups.map((g) => g.meta.id);
    const group = pocketGroup(calendar.groups, calendar.settings.homeGroup(ids));
    if (group === linksGroup) return;
    stopLinks();
    linksGroup = group;
    stopLinks = group.watch(() => [LINKS_BUCKET]);
    group.refresh().catch(report);
  }
  $: $homeChanged, watchLinks();
  $: linkStore = linksGroup?.items;
  let strip: HTMLElement | undefined;
  $: if (strip) Object.assign(strip, { wals: linksOf(linkItems($linkStore ?? new Map())), maxVisible: 3 });
  function setLinks(e: Event) {
    if (linksGroup) saveLinks(linksGroup, (e as CustomEvent<{ wals: WAL[] }>).detail.wals).catch(report);
  }
  // The toolbar link belongs to the home group, so it follows a change of the home group.
  const homeChanged = calendar.settings.homeChanged;
  $: $homeChanged, updatePocket();

  const calendarApp = createCalendar(
    {
      views: [createViewDay(), createViewFourDays(), weekView, createViewMonthGrid(), createViewMonthAgenda()],
      defaultView: start ? scheduleXView(start.view) : viewWeek.name,
      selectedDate: start?.date as any,
      timezone: tz as any,
      calendars,
      events: [],
      callbacks: {
        onRangeUpdate(range) {
          calendar.setRange(range.start.toPlainDate(), range.end.toPlainDate()).catch(report);
          updatePocket();
        },
        onSelectedDateUpdate() {
          updatePocket();
        },
        onRender($app: any) {
          watchVisible($app.elements.calendarWrapper);
          const range = $app.calendarState.range.value;
          if (range) calendar.setRange(range.start.toPlainDate(), range.end.toPlainDate()).catch(report);
          updatePocket();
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
  // The event colors follow the light or dark scheme of the Moss theme.
  $: calendarApp.setTheme($dark ? 'dark' : 'light');
  sxState = (calendarApp as any).$app;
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

  /** Opens the linked event when its group holds it, and shows its date. A deleted event opens nothing. */
  function openLinked(link: Link): () => void {
    if (link.kind !== 'event') return () => {};
    const group = calendar.group(openGroup ?? '') ?? calendar.groups[0];
    const stop = whenItem(group.items, link.root, (item) => {
      const found = linkedEvent(item, link.occurrence, tz);
      if (!found) return;
      sxState.datePickerState.selectedDate.value = found.date;
      draft = { mode: 'edit', groupId: group.meta.id, item, event: found.event, occurrence: found.occurrence, series: found.series };
    });
    group.loadItem(link.root).catch(report);
    return stop;
  }
  const stopOpen = open ? openLinked(open) : () => {};

  onDestroy(() => {
    stopOpen();
    unsubscribe();
    unsubscribeBands();
    clearInterval(redraw);
    resize?.disconnect();
    stopWatch();
    stopLinks();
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

  let fileInput: HTMLInputElement;
  let importing: { events: EventContent[]; skipped: number; error: string } | undefined;
  /** Why the last export failed. */
  let exportError = '';

  function onMore(e: CustomEvent) {
    const value = e.detail.item.value;
    if (value === 'import') fileInput.click();
    else if (value === 'export') exportFile();
  }

  /** Saves the events of the view as a file. A sandboxed Moss iframe may block the download. */
  function exportFile() {
    exportError = '';
    try {
      const events = visibleEvents(get(calendar.events), calendar.viewRange(), tz);
      if (events.length === 0) {
        exportError = 'There are no events in this view to export.';
        return;
      }
      const text = toIcs(events, Temporal.Now.instant());
      const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName(Temporal.Now.plainDateISO(tz));
      document.body.append(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      report(e);
      exportError = `Could not export: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  async function onFile() {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    try {
      const { events, skipped } = fromIcs(await file.text(), tz);
      importing = { events, skipped, error: '' };
    } catch (e) {
      importing = { events: [], skipped: 0, error: e instanceof Error ? e.message : String(e) };
    }
  }
</script>

<div class="toolbar">
  <sl-button bind:this={newButton} size="small" variant="primary" on:click={newEventNow}>New event</sl-button>
  <sl-button size="small" on:click={() => (myTime = true)}>My time</sl-button>
  <sl-dropdown>
    <sl-button slot="trigger" size="small" caret>More</sl-button>
    <sl-menu on:sl-select={onMore}>
      <sl-menu-item value="import">Import .ics</sl-menu-item>
      <sl-menu-item value="export">Export .ics</sl-menu-item>
    </sl-menu>
  </sl-dropdown>
  <input type="file" accept=".ics,text/calendar" hidden bind:this={fileInput} on:change={onFile} />
  {#if weave && pocketWal}<wal-to-pocket wal={pocketWal} size="small"></wal-to-pocket>{/if}
  {#if weave && linksGroup}<wal-strip bind:this={strip} editable size="small" place="calendar" add-at="start" on:wals-change={setLinks}></wal-strip>{/if}
  <span class="right"><VisibilityBar {calendar} /></span>
  {#if weave && merged}
    <sl-dropdown class="all-groups" placement="bottom-end">
      <sl-button slot="trigger" size="small" caret>Open group</sl-button>
      <sl-menu on:sl-select={onGroup}>
        {#each calendar.groups as g (g.meta.id)}
          <sl-menu-item value={g.meta.id}><span slot="prefix" class="prefix"><GroupIcon meta={g.meta} /></span>{g.meta.name}</sl-menu-item>
        {/each}
      </sl-menu>
    </sl-dropdown>
  {/if}
  {#if weave && mergedTool}
    <sl-button class="all-groups" size="small" on:click={() => weave?.openCrossGroupMain(mergedTool ?? '')}>All groups</sl-button>
  {/if}
</div>
{#if exportError}<div class="export-error">{exportError}</div>{/if}

<!-- svelte-ignore a11y-no-static-element-interactions -->
<div class="sx-wrapper" bind:this={wrapper} use:startHandle={startOptions} on:pointerdown|capture={onPointerDown}>
  <ScheduleXCalendar {calendarApp} />
</div>

<ScopeDialog open={!!pendingMove} action="edit" on:choose={moveWithScope} on:cancel={cancelMove} />

{#if myTime}
  <MyTime {calendar} on:open={onMyTimeOpen} on:close={() => (myTime = false)} />
{/if}

{#if importing}
  {#key importing}
    <ImportDialog {calendar} events={importing.events} skipped={importing.skipped} error={importing.error} on:close={() => (importing = undefined)} />
  {/key}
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
  /* The filter and what follows it stay at the right edge, so they do not move when the strip grows. */
  .right {
    margin-left: auto;
  }
  .prefix {
    display: inline-flex;
    margin-right: 6px;
  }
  .export-error {
    color: var(--sl-color-danger-600);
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
