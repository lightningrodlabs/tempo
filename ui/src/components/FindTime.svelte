<script lang="ts">
  import { createEventDispatcher, onMount } from 'svelte';
  import '@shoelace-style/shoelace/dist/components/button/button.js';
  import { encodeHashToBase64, type AgentPubKey } from '@holochain/client';
  import { Temporal } from 'temporal-polyfill';
  import type { GroupStore } from '../store/group-store';
  import { memberNames } from '../store/names';
  import type { EventContent } from '../event/model';
  import { dayLabel } from '../event/time';
  import {
    daysRange, eventSpan, freeSlots, laneLabel, MAX_LANES, personSpans, place, slotLabel, watchedBuckets,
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
  const pick = (s: Slot) => () => dispatch('pick', s);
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
  <div class="scale">
    {#each hours as h}
      <span style="left: {((h - 8) / 12) * 100}%">{String(h).padStart(2, '0')}</span>
    {/each}
  </div>
  {#each lanes as p, i}
    <div class="lane">
      <div class="name">{label(p, $names)}</div>
      <div class="track">
        {#each bars(shownSpans[i] ?? []) as b}
          <div class="bar {b.level}" style="left: {b.left}%; width: {b.width}%"></div>
        {/each}
        {#if marker}
          <div class="marker" style="left: {marker.left}%; width: {marker.width}%"></div>
        {/if}
      </div>
    </div>
  {/each}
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
  .scale {
    position: relative;
    height: 14px;
    font-size: 10px;
    color: #777;
    margin-top: 4px;
  }
  .scale span {
    position: absolute;
    transform: translateX(-50%);
  }
  .lane {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .name {
    font-size: 12px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .track {
    position: relative;
    height: 16px;
    background: #f2f2f2;
    border-radius: 3px;
    overflow: hidden;
  }
  .bar {
    position: absolute;
    top: 0;
    bottom: 0;
    background: #888;
  }
  .bar.absolute {
    background: #666;
  }
  .bar.tentative,
  .bar.prefer-not {
    background: #666;
    opacity: 0.35;
  }
  .marker {
    position: absolute;
    top: 0;
    bottom: 0;
    border: 2px solid var(--sl-color-primary-600, #0284c7);
    border-radius: 3px;
    box-sizing: border-box;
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
    color: #555;
  }
</style>
