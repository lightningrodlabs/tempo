<script lang="ts">
  import '@shoelace-style/shoelace/dist/components/input/input.js';
  import '@shoelace-style/shoelace/dist/components/switch/switch.js';
  import '@shoelace-style/shoelace/dist/components/select/select.js';
  import '@shoelace-style/shoelace/dist/components/option/option.js';
  import type { EventContent } from '../event/model';
  import { toggleAllDay } from '../event/draft';
  import { yourTime } from '../event/time';
  import type { RepeatForm } from '../event/repeat-form';
  import RepeatField from './RepeatField.svelte';

  export let event: EventContent;
  export let repeat: RepeatForm;
  export let viewerTz: string;
  export let disabled = false;

  const zones: string[] = (Intl as any).supportedValuesOf?.('timeZone') ?? [viewerTz];

  $: mine = yourTime(event, viewerTz);
  $: otherZone = !event.allDay && !!event.tz && event.tz !== viewerTz;

  const value = (e: Event) => (e.target as HTMLInputElement).value;
  const setStart = (e: Event) => (event.start = event.allDay ? value(e) : value(e).slice(0, 16));
  const setEnd = (e: Event) => (event.end = event.allDay ? value(e) : value(e).slice(0, 16));
  const setZone = (e: Event) => (event.tz = value(e));
  const setAllDay = (e: Event) => (event = toggleAllDay(event, (e.target as HTMLInputElement).checked, viewerTz));
</script>

<div class="when">
  <sl-switch checked={!!event.allDay} {disabled} on:sl-change={setAllDay}>All day</sl-switch>

  <div class="row">
    <sl-input type={event.allDay ? 'date' : 'datetime-local'} label="Start" value={event.start} {disabled}
      on:sl-change={setStart}></sl-input>
    <sl-input type={event.allDay ? 'date' : 'datetime-local'} label={event.allDay ? 'End (last day + 1)' : 'End'}
      value={event.end} {disabled} on:sl-change={setEnd}></sl-input>
  </div>

  {#if !event.allDay}
    <sl-select label="Time zone" value={event.tz} {disabled} hoist on:sl-change={setZone}>
      {#each zones as zone}
        <sl-option value={zone}>{zone}</sl-option>
      {/each}
    </sl-select>
  {/if}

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
    color: #555;
  }
</style>
