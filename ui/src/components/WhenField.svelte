<script lang="ts">
  import '@shoelace-style/shoelace/dist/components/input/input.js';
  import '@shoelace-style/shoelace/dist/components/switch/switch.js';
  import type { EventContent } from '../event/model';
  import { toggleAllDay } from '../event/draft';
  import { yourTime } from '../event/time';
  import type { RepeatForm } from '../event/repeat-form';
  import RepeatField from './RepeatField.svelte';

  export let event: EventContent;
  export let repeat: RepeatForm;
  export let viewerTz: string;
  export let disabled = false;

  $: mine = yourTime(event, viewerTz);
  $: otherZone = !event.allDay && !!event.tz && event.tz !== viewerTz;

  const value = (e: Event) => (e.target as HTMLInputElement).value;
  /** A value is parsed only once complete: a full date, or date and time. */
  const complete = (v: string) => (event.allDay ? v.length === 10 : v.length >= 16);
  const setStart = (e: Event) => {
    const v = value(e);
    if (complete(v)) event.start = event.allDay ? v : v.slice(0, 16);
  };
  const setEnd = (e: Event) => {
    const v = value(e);
    if (complete(v)) event.end = event.allDay ? v : v.slice(0, 16);
  };
  const setAllDay = (e: Event) => (event = toggleAllDay(event, (e.target as HTMLInputElement).checked, viewerTz));
</script>

<div class="when">
  <sl-switch checked={!!event.allDay} {disabled} on:sl-change={setAllDay}>All day</sl-switch>

  <div class="row">
    <sl-input type={event.allDay ? 'date' : 'datetime-local'} label="Start" value={event.start} {disabled}
      on:sl-input={setStart}></sl-input>
    <sl-input type={event.allDay ? 'date' : 'datetime-local'} label={event.allDay ? 'End (last day + 1)' : 'End'}
      value={event.end} {disabled} on:sl-input={setEnd}></sl-input>
  </div>

  {#if mine || otherZone}
    <div class="note">{mine ?? ''}{mine && otherZone ? ' ' : ''}{otherZone ? `(event zone: ${event.tz})` : ''}</div>
  {/if}

  <RepeatField bind:form={repeat} {event} {disabled} />
</div>

<style>
  .when {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
  }
  .row > * {
    flex: 1 1 14rem;
    min-width: 0;
  }
  .note {
    font-size: 13px;
    color: var(--sl-color-neutral-600, #555);
  }
</style>
