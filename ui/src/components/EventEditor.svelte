<script lang="ts" context="module">
  import type { EventContent } from '../event/model';
  import type { Item } from '../tempo/client';

  export type EditorDraft =
    | { mode: 'new'; groupId?: string; event: EventContent }
    | { mode: 'edit'; groupId: string; item: Item; event: EventContent };
</script>

<script lang="ts">
  import { createEventDispatcher, onMount } from 'svelte';
  import '@shoelace-style/shoelace/dist/components/dialog/dialog.js';
  import '@shoelace-style/shoelace/dist/components/button/button.js';
  import '@shoelace-style/shoelace/dist/components/input/input.js';
  import '@shoelace-style/shoelace/dist/components/textarea/textarea.js';
  import '@shoelace-style/shoelace/dist/components/switch/switch.js';
  import '@shoelace-style/shoelace/dist/components/select/select.js';
  import '@shoelace-style/shoelace/dist/components/option/option.js';
  import type { CalendarStore } from '../store/calendar-store';
  import { parseEvent, serializeEvent } from '../event/model';
  import { tagsFrom, toggleAllDay } from '../event/draft';
  import { mayEdit } from '../tempo/client';

  export let calendar: CalendarStore;
  export let draft: EditorDraft;

  const LAST_GROUP = 'tempo.lastGroup';
  const dispatch = createEventDispatcher<{ close: void; duplicate: EditorDraft }>();
  const zones: string[] = (Intl as any).supportedValuesOf?.('timeZone') ?? [calendar.viewerTz];

  let dialog: any;
  let event: EventContent = { ...draft.event };
  let tagsText = event.tags.join(', ');
  let groupId =
    draft.groupId ??
    (calendar.group(localStorage.getItem(LAST_GROUP) ?? '') ? localStorage.getItem(LAST_GROUP)! : calendar.groups[0].meta.id);
  let saving = false;
  let error = '';

  $: group = calendar.group(groupId)!;
  $: readOnly = draft.mode === 'edit' && !mayEdit(draft.item.record, group.client.myPubKey);
  $: candidate = { ...event, tags: tagsFrom(tagsText) } as EventContent;
  $: valid = candidate.title.trim().length > 0 && parseEvent(serializeEvent(candidate)) !== undefined;

  onMount(() => dialog.show());

  const value = (e: Event) => (e.target as HTMLInputElement).value;
  /** A handler that passes the field's value to `set`. */
  const on = (set: (v: string) => void) => (e: Event) => set(value(e));

  function afterHide(e: Event) {
    if (e.target === dialog) dispatch('close');
  }

  function setAllDay(e: Event) {
    event = toggleAllDay(event, (e.target as HTMLInputElement).checked, calendar.viewerTz);
  }

  async function run(action: () => Promise<unknown>) {
    saving = true;
    error = '';
    try {
      await action();
      dialog.hide();
    } catch (e: any) {
      error = e?.message ?? String(e);
    }
    saving = false;
  }

  const save = () =>
    run(async () => {
      if (draft.mode === 'edit') {
        await group.updateEvent(draft.item, candidate);
      } else {
        localStorage.setItem(LAST_GROUP, groupId);
        await group.createEvent(candidate);
      }
    });

  const remove = () => run(async () => draft.mode === 'edit' && group.deleteEvent(draft.item));

  function duplicate() {
    dispatch('duplicate', { mode: 'new', groupId, event: { ...candidate } });
  }

  function onRequestClose(e: any) {
    if (e.detail.source === 'overlay' && !readOnly) e.preventDefault();
  }
</script>

<sl-dialog
  bind:this={dialog}
  style="--width: 36rem"
  label={draft.mode === 'new' ? 'New event' : readOnly ? 'Event' : 'Edit event'}
  on:sl-request-close={onRequestClose}
  on:sl-after-hide={afterHide}
>
  <div class="form">
    <sl-input label="Title" value={event.title} disabled={readOnly} on:sl-input={on((v) => (event.title = v))}></sl-input>

    <sl-switch checked={!!event.allDay} disabled={readOnly} on:sl-change={setAllDay}>All day</sl-switch>

    <div class="row">
      {#if event.allDay}
        <sl-input type="date" label="Start" value={event.start} disabled={readOnly}
          on:sl-change={on((v) => (event.start = v))}></sl-input>
        <sl-input type="date" label="End (last day + 1)" value={event.end} disabled={readOnly}
          on:sl-change={on((v) => (event.end = v))}></sl-input>
      {:else}
        <sl-input type="datetime-local" label="Start" value={event.start} disabled={readOnly}
          on:sl-change={on((v) => (event.start = v.slice(0, 16)))}></sl-input>
        <sl-input type="datetime-local" label="End" value={event.end} disabled={readOnly}
          on:sl-change={on((v) => (event.end = v.slice(0, 16)))}></sl-input>
      {/if}
    </div>

    {#if !event.allDay}
      <sl-select label="Time zone" value={event.tz} disabled={readOnly} hoist
        on:sl-change={on((v) => (event.tz = v))}>
        {#each zones as zone}
          <sl-option value={zone}>{zone}</sl-option>
        {/each}
      </sl-select>
    {/if}

    {#if calendar.groups.length > 1}
      <sl-select label="Group" value={groupId} disabled={draft.mode === 'edit'} hoist
        on:sl-change={on((v) => (groupId = v))}>
        {#each calendar.groups as g}
          <sl-option value={g.meta.id}>{g.meta.name}</sl-option>
        {/each}
      </sl-select>
    {/if}

    <sl-input label="Location" value={event.location ?? ''} disabled={readOnly}
      on:sl-input={on((v) => (event.location = v || undefined))}></sl-input>
    <sl-textarea label="Description" value={event.description ?? ''} disabled={readOnly}
      on:sl-input={on((v) => (event.description = v || undefined))}></sl-textarea>
    <sl-input label="Tags (comma separated)" value={tagsText} disabled={readOnly}
      on:sl-input={on((v) => (tagsText = v))}></sl-input>

    {#if error}<div class="error">{error}</div>{/if}
  </div>

  <div slot="footer" class="footer">
    {#if draft.mode === 'edit' && !readOnly}
      <sl-button variant="danger" outline disabled={saving} on:click={remove}>Delete</sl-button>
    {/if}
    {#if draft.mode === 'edit'}
      <sl-button disabled={saving} on:click={duplicate}>Duplicate</sl-button>
    {/if}
    <span class="spacer"></span>
    <sl-button on:click={() => dialog.hide()}>{readOnly ? 'Close' : 'Cancel'}</sl-button>
    {#if !readOnly}
      <sl-button variant="primary" disabled={!valid || saving} loading={saving} on:click={save}>Save</sl-button>
    {/if}
  </div>
</sl-dialog>

<style>
  .form {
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
  .footer {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .spacer {
    flex: 1;
  }
  .error {
    color: #b00020;
  }
</style>
