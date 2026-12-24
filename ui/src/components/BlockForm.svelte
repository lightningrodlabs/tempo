<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import '@shoelace-style/shoelace/dist/components/button/button.js';
  import '@shoelace-style/shoelace/dist/components/input/input.js';
  import '@shoelace-style/shoelace/dist/components/select/select.js';
  import '@shoelace-style/shoelace/dist/components/option/option.js';
  import '@shoelace-style/shoelace/dist/components/radio-group/radio-group.js';
  import '@shoelace-style/shoelace/dist/components/radio-button/radio-button.js';
  import type { EditorDraft } from './EventDialog.svelte';
  import type { GroupStore } from '../store/group-store';
  import { currentItem } from '../store/group-store';
  import type { Settings } from '../settings';
  import type { EventContent } from '../event/model';
  import { formFromRule, ruleForSave, type RepeatForm } from '../event/repeat-form';
  import { levelOf, newBlock, parseBlock, serializeTimed, type BlockContent } from '../busy/model';
  import { eventFrom, levelToSave, saveBlock } from '../busy/save';
  import { bandBackground } from '../busy/draw';
  import WhenField from './WhenField.svelte';
  import DialogLayout from './DialogLayout.svelte';

  export let group: GroupStore;
  export let draft: Extract<EditorDraft, { mode: 'block' }>;
  export let viewerTz: string;
  export let settings: Settings;

  const dispatch = createEventDispatcher<{ close: void }>();
  const zones: string[] = (Intl as any).supportedValuesOf?.('timeZone') ?? [viewerTz];

  let event: EventContent = eventFrom(draft.block, viewerTz);
  let chosen: string | undefined;
  $: level = chosen ?? levelOf(draft.block.level);
  let category = draft.block.category;
  let repeat: RepeatForm = formFromRule(event.rrule, event);
  let saving = false;
  let error = '';

  $: items = group.items;
  $: item = draft.item ? currentItem($items, draft.item) : undefined;
  $: provisional = !!item?.provisional;

  /** The block of the fields, with the fields of the draft that the form does not edit. */
  function build(event: EventContent, repeat: RepeatForm, chosen: string | undefined, category: string): BlockContent {
    const { start, end, tz, allDay, rrule, exdates, ...rest } = draft.block;
    const time = newBlock({ ...event, rrule: ruleForSave(repeat, event) });
    return { ...rest, ...time, level: levelToSave(draft.block.level, chosen), category: category.trim() };
  }

  /** The block that the form holds now. */
  export function snapshot(): BlockContent {
    return block;
  }

  $: block = build(event, repeat, chosen, category);
  $: valid = parseBlock(serializeTimed(block)) !== undefined;

  const value = (e: Event) => (e.target as HTMLInputElement).value;
  const setName = (e: Event) => (category = value(e));
  const setLevel = (e: Event) => (chosen = levelOf(value(e)));
  const setTz = (e: Event) => (event.tz = value(e));

  /** Moves a node to the body, so a transform on the dialog panel cannot move it. */
  function footer(node: Element) {
    node.setAttribute('slot', 'footer');
  }

  async function run(action: () => Promise<unknown>) {
    saving = true;
    error = '';
    try {
      await action();
      dispatch('close');
    } catch (e: any) {
      error = e?.message ?? String(e);
    }
    saving = false;
  }

  function save() {
    run(async () => {
      await saveBlock(group, block, item ?? draft.item);
      settings.setHomeGroup(group.meta.id);
    });
  }

  function remove() {
    if (item) run(() => group.deleteEvent(item!));
  }
</script>

<DialogLayout>
  <svelte:fragment slot="title">
    <sl-input class="title" size="large" label="Name" placeholder="Name" value={category} on:sl-input={setName}></sl-input>
  </svelte:fragment>
  <WhenField slot="when" bind:event bind:repeat {viewerTz} />
  <svelte:fragment slot="details">
    <sl-radio-group label="Level" value={level} on:sl-change={setLevel}>
      <sl-radio-button value="absolute">
        <span slot="prefix" class="swatch" style="background: {bandBackground('absolute')}"></span>
        Not available
      </sl-radio-button>
      <sl-radio-button value="prefer-not">
        <span slot="prefix" class="swatch" style="background: {bandBackground('prefer-not')}"></span>
        Prefer not
      </sl-radio-button>
    </sl-radio-group>
  </svelte:fragment>
  <svelte:fragment slot="more">
    {#if !event.allDay}
      <sl-select label="Time zone" value={event.tz} hoist on:sl-change={setTz}>
        {#each zones as zone}
          <sl-option value={zone}>{zone}</sl-option>
        {/each}
      </sl-select>
    {/if}
  </svelte:fragment>
</DialogLayout>

<div class="footer" use:footer>
  {#if provisional}<div class="note">This change is still arriving. You can edit it in a moment.</div>{/if}
  {#if error}<div class="error">{error}</div>{/if}
  <div class="buttons">
    {#if item}
      <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
      <sl-button variant="danger" outline disabled={saving || provisional} on:click={remove}>Delete</sl-button>
    {/if}
    <span class="spacer"></span>
    <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
    <sl-button on:click={() => dispatch('close')}>Cancel</sl-button>
    <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
    <sl-button variant="primary" disabled={!valid || saving || provisional} loading={saving} on:click={save}>Save</sl-button>
  </div>
</div>

<style>
  .title {
    flex: 1;
    min-width: 0;
  }
  .title::part(form-control-label) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
  .title::part(input) {
    font-size: 1.4rem;
    font-weight: 600;
  }
  .footer {
    display: flex;
    flex-direction: column;
    gap: 8px;
    text-align: left;
  }
  .buttons {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .spacer {
    flex: 1;
  }
  .note {
    font-size: 13px;
    color: var(--sl-color-neutral-600, #555);
  }
  .error {
    color: var(--sl-color-danger-600, #b00020);
  }
  .swatch {
    display: inline-block;
    width: 18px;
    height: 14px;
    border-radius: 3px;
    border: 1px solid rgba(128, 128, 128, 0.4);
    background-color: var(--sl-color-neutral-0, white) !important;
  }
</style>
