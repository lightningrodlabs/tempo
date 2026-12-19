<script lang="ts">
  import GroupIcon from './GroupIcon.svelte';
  import { shownGroups, startGroup } from '../store/target';
  import { get } from 'svelte/store';
  import { createEventDispatcher, onMount } from 'svelte';
  import '@shoelace-style/shoelace/dist/components/dialog/dialog.js';
  import '@shoelace-style/shoelace/dist/components/button/button.js';
  import '@shoelace-style/shoelace/dist/components/select/select.js';
  import '@shoelace-style/shoelace/dist/components/option/option.js';
  import type { CalendarStore } from '../store/calendar-store';
  import type { EventContent } from '../event/model';
  import { LAST_GROUP } from '../store/save';
  import { newOnly } from '../ics/import';
  import { importBuckets, uidsIn } from '../ics/files';

  export let calendar: CalendarStore;
  /** The events of the file. */
  export let events: EventContent[] = [];
  /** How many events of the file could not be read. */
  export let skipped = 0;
  /** Why the file could not be read. */
  export let error = '';

  const dispatch = createEventDispatcher<{ close: void }>();

  let dialog: any;
  /** The groups the file can go into: those the filter shows. */
  const targets = shownGroups(calendar.groups, get(calendar.settings.hidden).groups);
  let groupId = startGroup(targets, localStorage.getItem(LAST_GROUP));
  let loading = true;
  let importing = false;
  let failure = '';
  /** The uids of the group, once its buckets of the file are read. */
  let existing = new Set<string>();

  $: group = calendar.group(groupId)!;
  $: items = group.items;
  $: if (!loading) existing = uidsIn($items.values());
  $: fresh = newOnly(events, existing);
  $: duplicates = events.length - fresh.length;

  async function load(g: typeof group) {
    loading = true;
    failure = '';
    try {
      await g.loadMonths(importBuckets(events));
    } catch (e) {
      if (g === group) failure = e instanceof Error ? e.message : String(e);
    }
    if (g === group) loading = false;
  }
  $: if (!error && events.length) load(group);
  $: if (!events.length) loading = false;

  function setGroup(e: Event) {
    groupId = (e.target as any).value;
  }

  async function doImport() {
    importing = true;
    failure = '';
    try {
      await group.batch(async () => {
        for (const e of fresh) await group.createEvent(e, { edit: 'Creator', people: [] });
      });
      dialog.hide();
    } catch (e) {
      failure = e instanceof Error ? e.message : String(e);
    } finally {
      importing = false;
    }
  }

  onMount(() => dialog.show());
  function afterHide(e: Event) {
    if (e.target === e.currentTarget) dispatch('close');
  }
  function onRequestClose(e: CustomEvent) {
    if (importing) e.preventDefault();
  }
  $: selectedMeta = calendar.groups.find((g) => g.meta.id === groupId)?.meta;
</script>

<sl-dialog bind:this={dialog} class="import" label="Import .ics" on:sl-request-close={onRequestClose} on:sl-after-hide={afterHide}>
  {#if error}
    <div class="error">{error}</div>
  {:else}
    {#if calendar.groups.length > 1}
      <sl-select label="Import into" value={groupId} hoist on:sl-change={setGroup}>
            {#if selectedMeta}<span slot="prefix" class="prefix"><GroupIcon meta={selectedMeta} /></span>{/if}
        {#each targets as g}
          <sl-option value={g.meta.id}><span slot="prefix" class="prefix"><GroupIcon meta={g.meta} /></span>{g.meta.name}</sl-option>
        {/each}
      </sl-select>
    {/if}
    {#if !events.length}
      {#if skipped}
        <p>{skipped} events could not be read</p>
      {:else}
        <p>No events in this file</p>
      {/if}
    {:else if loading}
      <p>Reading the group...</p>
    {:else}
      <ul>
        <li>{events.length} events in the file</li>
        <li>{duplicates} already in this group</li>
        <li>{fresh.length} will be imported</li>
        {#if skipped}<li>{skipped} events could not be read</li>{/if}
      </ul>
    {/if}
    {#if failure}<div class="error">{failure}</div>{/if}
  {/if}
  <sl-button slot="footer" disabled={importing} on:click={() => dialog.hide()}>Cancel</sl-button>
  {#if !error && events.length}
    <sl-button slot="footer" variant="primary" disabled={loading || importing || !fresh.length} loading={importing} on:click={doImport}>Import</sl-button>
  {/if}
</sl-dialog>

<style>
  .import::part(panel) {
    border-radius: var(--tempo-dialog-radius);
  }
  ul {
    list-style: none;
    padding: 0;
  }
  .error {
    color: var(--sl-color-danger-600);
  }
  .prefix {
    display: inline-flex;
    margin-right: 6px;
  }
</style>
