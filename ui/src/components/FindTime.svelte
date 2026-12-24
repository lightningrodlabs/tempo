<script lang="ts">
  import { createEventDispatcher, onMount } from 'svelte';
  import '@shoelace-style/shoelace/dist/components/button/button.js';
  import '@holochain-open-dev/elements/dist/elements/holo-identicon.js';
  import { encodeHashToBase64, type AgentPubKey } from '@holochain/client';
  import { Temporal } from 'temporal-polyfill';
  import type { GroupStore } from '../store/group-store';
  import { memberNames } from '../store/names';
  import type { EventContent } from '../event/model';
  import { dayLabel } from '../event/time';
  import {
    DAY_END, DAY_START, daysRange, eventSpan, freeSlots, laneLabel, MAX_LANES, personSpans, place, slotAt, slotLabel, watchedBuckets,
    type Slot, type Span,
  } from '../find/free';

  export let group: GroupStore;
  /** The viewer first. */
  export let people: AgentPubKey[];
  export let event: EventContent;
  export let viewerTz: string;
  /** The root (base64) of the event in the form, so it does not count against itself. */
  export let skipRoot: string | undefined = undefined;

  const dispatch = createEventDispatcher<{ pick: Slot }>();
  const names = memberNames([group]);
  const items = group.items;
  const me = encodeHashToBase64(group.client.myPubKey);

  $: span = eventSpan(event);
  /** The first of the three days of the slots: the day of the event, as the viewer sees it. */
  $: eventDay = span ? span.start.toZonedDateTimeISO(viewerTz).toPlainDate() : Temporal.Now.plainDateISO(viewerTz);
  let shown: Temporal.PlainDate | undefined;
  $: day = shown ?? eventDay;
  $: lanes = people.slice(0, MAX_LANES);

  /** The profile pictures of the lanes, by agent key (base64). A lane without one shows an identicon. */
  let avatars = new Map<string, string>();
  $: loadAvatars(lanes);
  function loadAvatars(ps: AgentPubKey[]) {
    for (const p of ps) {
      const k = encodeHashToBase64(p);
      if (avatars.has(k)) continue;
      avatars.set(k, '');
      group.directory.avatar?.(p).then(
        (a) => a && (avatars = new Map(avatars).set(k, a)),
        (e) => console.warn('[Tempo] avatar did not load', e),
      );
    }
  }

  let mounted = false;
  onMount(() => {
    mounted = true;
    return group.watch(() => watchedBuckets(day, eventDay, lanes));
  });
  /** A new day or new people need a read of their buckets. */
  $: if (mounted) refresh(watchedBuckets(day, eventDay, lanes).join());
  let last = '';
  function refresh(buckets: string) {
    if (buckets === last) return;
    last = buckets;
    group.refresh().catch((e) => console.warn('[Tempo] read failed', e));
  }

  $: dayRange = daysRange(day, day, viewerTz);
  $: slotRange = daysRange(eventDay, eventDay.add({ days: 2 }), viewerTz);
  $: shownSpans = lanes.map((p) => personSpans($items.values(), p, dayRange.from, dayRange.to, viewerTz, skipRoot));
  $: slotSpans = lanes.map((p) => personSpans($items.values(), p, slotRange.from, slotRange.to, viewerTz, skipRoot));
  $: slots = span ? freeSlots(slotSpans, eventDay, viewerTz, span.minutes, Temporal.Now.instant()) : [];
  $: marker = span ? place(span.start.epochMilliseconds, span.end.epochMilliseconds, day, viewerTz) : undefined;

  function bars(spans: Span[]) {
    return spans.flatMap((s) => {
      const p = place(s.start, s.end, day, viewerTz);
      return p ? [{ ...p, level: s.level }] : [];
    });
  }

  function label(p: AgentPubKey, all: Map<string, string>): string {
    const k = encodeHashToBase64(p);
    return laneLabel(all.get(k), k === me);
  }

  const move = (days: number) => (shown = day.add({ days }));
  const prev = () => move(-1);
  const next = () => move(1);
  /** Moves the event to a slot and shows its day. */
  function choose(s: Slot) {
    shown = undefined;
    dispatch('pick', s);
  }
  const pick = (s: Slot) => () => choose(s);

  /** Dragging the event box: the pointer's offset inside the box, and the slot under it. */
  let lanesEl: HTMLElement;
  let drag: { grab: number; slot: Slot; moved: boolean } | undefined;
  const fractionOf = (e: PointerEvent) => {
    const r = lanesEl.getBoundingClientRect();
    return (e.clientX - r.left) / r.width;
  };
  $: length = span ? span.minutes / ((DAY_END - DAY_START) * 60) : 0;
  $: preview = drag ? place(drag.slot.start.epochMilliseconds, drag.slot.end.epochMilliseconds, day, viewerTz) : undefined;
  $: box = preview ?? marker;

  function down(e: PointerEvent) {
    if (!span || e.button !== 0) return;
    const f = fractionOf(e);
    const onBox = marker && (e.target as HTMLElement).classList.contains('marker');
    const grab = onBox ? f - marker!.left / 100 : length / 2;
    drag = { grab, slot: slotAt(day, viewerTz, span.minutes, f - grab), moved: !onBox };
    lanesEl.setPointerCapture(e.pointerId);
    e.preventDefault();
  }
  function moveTo(e: PointerEvent) {
    if (!drag || !span) return;
    drag = { ...drag, slot: slotAt(day, viewerTz, span.minutes, fractionOf(e) - drag.grab), moved: true };
  }
  function up() {
    if (!drag) return;
    const { slot, moved } = drag;
    drag = undefined;
    if (moved) choose(slot);
  }
  const hours = [8, 10, 12, 14, 16, 18, 20];
</script>

<div class="find">
  <div class="nav">
    <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
    <sl-button size="small" on:click={prev} aria-label="Day before">&#8249;</sl-button>
    <span class="day">{dayLabel(day)}</span>
    <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
    <sl-button size="small" on:click={next} aria-label="Day after">&#8250;</sl-button>
  </div>
  <div class="row">
    <div class="gutter"></div>
    <div class="scale">
      {#each hours as h}
        <span style="left: {((h - 8) / 12) * 100}%">{String(h).padStart(2, '0')}</span>
      {/each}
    </div>
  </div>
  <div class="row">
    <div class="faces">
      {#each lanes as p}
        {@const k = encodeHashToBase64(p)}
        <div class="face" title={label(p, $names)}>
          {#if avatars.get(k)}
            <img src={avatars.get(k)} alt={label(p, $names)} />
          {:else}
            <holo-identicon hash={p} size={22} disable-tooltip disable-copy></holo-identicon>
          {/if}
        </div>
      {/each}
    </div>
    <!-- svelte-ignore a11y-no-static-element-interactions -->
    <div class="tracks" class:can={!!span} bind:this={lanesEl}
      on:pointerdown={down} on:pointermove={moveTo} on:pointerup={up} on:pointercancel={() => (drag = undefined)}>
    {#each lanes as p, i}
      <div class="track" title={label(p, $names)}>
        {#each bars(shownSpans[i] ?? []) as b}
          <div class="bar {b.level}" style="left: {b.left}%; width: {b.width}%"></div>
        {/each}
      </div>
    {/each}
    {#if box}
      <div class="marker" class:dragging={!!drag} style="left: {box.left}%; width: {box.width}%">
        {#if drag}<span class="time">{slotLabel(drag.slot, viewerTz).split(', ')[1]}</span>{/if}
      </div>
    {/if}
    </div>
  </div>
  {#if span}<div class="note">Drag the blue box, or click a lane, to move the event.</div>{/if}
  <div class="label">Suggested times</div>
  {#if slots.length}
    <div class="slots">
      {#each slots as s}
        <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
        <sl-button size="small" on:click={pick(s)}>{slotLabel(s, viewerTz)}</sl-button>
      {/each}
    </div>
  {:else}
    <div class="note">No free time in these three days</div>
  {/if}
</div>

<style>
  .find {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .nav {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .day {
    flex: 1;
    text-align: center;
    font-weight: 600;
  }
  .row {
    display: flex;
    gap: 6px;
  }
  .gutter,
  .faces {
    width: 22px;
    flex: none;
  }
  .faces,
  .tracks {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .face {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    overflow: hidden;
  }
  .face img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .scale {
    flex: 1;
    position: relative;
    height: 14px;
    font-size: 10px;
    color: var(--sl-color-neutral-500, #777);
    margin-top: 4px;
  }
  .scale span {
    position: absolute;
    transform: translateX(-50%);
  }
  .track {
    position: relative;
    height: 22px;
    background: var(--sl-color-neutral-100, #f2f2f2);
    border-radius: 3px;
    overflow: hidden;
  }
  .bar {
    position: absolute;
    top: 0;
    bottom: 0;
    background: var(--sl-color-neutral-500, #888);
  }
  .bar.absolute {
    background: var(--sl-color-neutral-600, #666);
  }
  .bar.tentative,
  .bar.prefer-not {
    background: var(--sl-color-neutral-600, #666);
    opacity: 0.35;
  }
  .tracks {
    flex: 1;
    position: relative;
    touch-action: none;
    user-select: none;
  }
  .tracks.can {
    cursor: pointer;
  }
  .marker {
    position: absolute;
    top: 0;
    bottom: 0;
    border: 2px solid var(--sl-color-primary-600, #0284c7);
    background: color-mix(in srgb, var(--sl-color-primary-600, #0284c7) 10%, transparent);
    border-radius: 3px;
    box-sizing: border-box;
    cursor: grab;
  }
  .marker.dragging {
    cursor: grabbing;
    background: color-mix(in srgb, var(--sl-color-primary-600, #0284c7) 20%, transparent);
  }
  .time {
    position: absolute;
    top: -2px;
    left: 50%;
    transform: translate(-50%, -100%);
    font-size: 11px;
    white-space: nowrap;
    background: var(--sl-color-primary-600, #0284c7);
    color: var(--tempo-text-on-accent, white);
    padding: 0 4px;
    border-radius: 3px;
    pointer-events: none;
  }
  .label {
    font-size: var(--sl-input-label-font-size-medium, 14px);
    margin-top: 8px;
  }
  .slots {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .note {
    font-size: 13px;
    color: var(--sl-color-neutral-600, #555);
  }
</style>
