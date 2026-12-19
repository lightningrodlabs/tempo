<script lang="ts" context="module">
  import type { EventContent } from '../event/model';
  import type { BlockContent } from '../busy/model';
  import type { AgentPubKey } from '@holochain/client';
  import type { EditRule, Item } from '../tempo/client';

  /** What the dialog opens. `origin` is the clicked event or time slot, for the dialog to grow out of. */
  export type EditorDraft =
    | { mode: 'new'; groupId?: string; event: EventContent; edit?: EditRule; people?: AgentPubKey[]; origin?: DOMRect }
    | { mode: 'block'; groupId?: string; item?: Item; block: BlockContent; origin?: DOMRect }
    | { mode: 'edit'; groupId: string; item: Item; event: EventContent; occurrence: string; series: EventContent; origin?: DOMRect };
</script>

<script lang="ts">
  import GroupIcon from './GroupIcon.svelte';
  import { shownGroups, startGroup } from '../store/target';
  import { get } from 'svelte/store';
  import { createEventDispatcher, onMount } from 'svelte';
  import '@shoelace-style/shoelace/dist/components/dialog/dialog.js';
  import '@shoelace-style/shoelace/dist/components/button/button.js';
  import '@shoelace-style/shoelace/dist/components/icon-button/icon-button.js';
  import '@shoelace-style/shoelace/dist/components/select/select.js';
  import '@shoelace-style/shoelace/dist/components/option/option.js';
  import '@shoelace-style/shoelace/dist/components/radio-group/radio-group.js';
  import '@shoelace-style/shoelace/dist/components/radio-button/radio-button.js';
  import type { CalendarStore } from '../store/calendar-store';
  import { currentItem } from '../store/group-store';
  import { LAST_GROUP, single } from '../store/save';
  import { blocksClose, reopened, shownEvent, showsForm } from '../event/dialog-mode';
  import { duplicateOf } from '../event/draft';
  import { isRepeating } from '../event/repeat';
  import { formFromRule, ruleForSave } from '../event/repeat-form';
  import { setAnimation } from '@shoelace-style/shoelace/dist/utilities/animation-registry.js';
  import { morphFrames } from '../motion';
  import EventView from './EventView.svelte';
  import EventForm from './EventForm.svelte';
  import BlockForm from './BlockForm.svelte';
  import { newBlock } from '../busy/model';
  import { eventFrom } from '../busy/save';

  export let calendar: CalendarStore;
  export let draft: EditorDraft;
  /** Hides the switch to blocked time, for the Moss creatable that makes only events. */
  export let eventOnly = false;

  const dispatch = createEventDispatcher<{ close: void; duplicate: EditorDraft; created: Item }>();

  let dialog: any;
  /** The groups a new event can go into: those the filter shows. */
  const targets = shownGroups(calendar.groups, get(calendar.settings.hidden).groups);
  let groupId =
    draft.groupId ??
    (draft.mode === 'block'
      ? calendar.settings.homeGroup(targets.map((g) => g.meta.id))
      : startGroup(targets, localStorage.getItem(LAST_GROUP)));

  $: group = calendar.group(groupId)!;
  $: items = group.items;
  /** The store's copy of the record, so a read that confirms it unlocks the form. */
  $: item = draft.mode === 'edit' ? currentItem($items, draft.item) : undefined;
  $: provisional = !!item?.provisional;
  /**
   * A person who cannot change the event sees it as text. The switch goes from the view to the form only,
   * so a peer's change does not close a form with typed changes.
   */
  let formShown = false;
  $: formShown = draft.mode === 'block' || showsForm(formShown, item, group.client.myPubKey);
  /** A new item can switch between an event and blocked time. */
  $: switchable = !eventOnly && (draft.mode === 'new' || (draft.mode === 'block' && !draft.item));
  $: occurrence = draft.mode === 'edit' && isRepeating(draft.series) ? draft.occurrence : undefined;
  /** The event as the store holds it now, so the read-only view follows a peer's change. */
  $: shown = draft.mode === 'edit' ? shownEvent(item, draft.occurrence, draft.event, calendar.viewerTz) : undefined;

  const OPTIONS = { duration: 250, easing: 'ease' };

  /** The panel grows out of the clicked event and shrinks back into it. Shoelace sets the duration to 0 for reduced motion. */
  function animateFrom(origin: DOMRect) {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const width = Math.min(52 * rem, window.innerWidth - 3 * rem);
    const frames = morphFrames(origin, { x: window.innerWidth / 2, y: window.innerHeight / 2 }, width);
    setAnimation(dialog, 'dialog.show', { keyframes: frames, options: OPTIONS });
    setAnimation(dialog, 'dialog.hide', { keyframes: [...frames].reverse(), options: OPTIONS });
  }

  /** Opens once the element is defined and has rendered, so the show animation runs. */
  onMount(() => {
    let cancelled = false;
    customElements.whenDefined('sl-dialog').then(() => {
      if (cancelled) return;
      if (draft.origin) animateFrom(draft.origin);
      requestAnimationFrame(() => {
        if (!cancelled) dialog.show();
      });
    });
    return () => (cancelled = true);
  });

  const value = (e: Event) => (e.target as HTMLInputElement).value;
  const setGroup = (e: Event) => (groupId = value(e));
  const close = () => dialog.hide();

  /** Opens the form again on a peer's newer record, dropping what was typed. Closes when it was deleted. */
  function reload() {
    const next = item ? reopened(draft, item, calendar.viewerTz) : undefined;
    if (next) draft = next;
    else close();
  }

  function afterHide(e: Event) {
    if (e.target === dialog) dispatch('close');
  }

  /** The form closes only by its buttons, so a click beside it does not lose the changes. */
  function onRequestClose(e: CustomEvent<{ source: string }>) {
    if (e.target === dialog && blocksClose(formShown, e.detail.source)) e.preventDefault();
  }

  /** A new event starts with the title. */
  function initialFocus(e: Event) {
    if (e.target !== dialog || (!switchable && draft.mode !== 'new')) return;
    const title = dialog.querySelector('sl-input.title');
    if (!title) return;
    e.preventDefault();
    title.focus();
  }

  let eventForm: any;
  let blockForm: any;

  /** The switch keeps the time fields typed so far, and the origin, so the dialog does not animate again. */
  function onKind(e: Event) {
    const kind = value(e);
    if (draft.mode === 'new' && kind === 'block') {
      const typed: EventContent = eventForm?.snapshot() ?? draft.event;
      groupId = calendar.settings.homeGroup(targets.map((g) => g.meta.id));
      draft = { mode: 'block', block: newBlock(typed), origin: draft.origin };
    } else if (draft.mode === 'block' && !draft.item && kind === 'event') {
      const typed = blockForm?.snapshot() ?? draft.block;
      draft = { mode: 'new', event: eventFrom(typed, calendar.viewerTz), origin: draft.origin };
    }
  }

  function forward(e: CustomEvent<EditorDraft>) {
    dispatch('duplicate', e.detail);
  }

  function created(e: CustomEvent<Item>) {
    dispatch('created', e.detail);
  }

  /** A duplicate of the event as shown, with the rule of its series. */
  function duplicate() {
    if (draft.mode !== 'edit' || !item) return;
    const rrule = ruleForSave(formFromRule(draft.series.rrule, draft.series), draft.series);
    const event = duplicateOf(single({ ...draft.event, rrule }));
    dispatch('duplicate', { mode: 'new', groupId, event, edit: item.record.edit, people: item.record.people });
  }
  $: showGroup = calendar.groups.length > 1 && (draft.mode === 'block' ? switchable : draft.mode === 'new');
  $: selectedMeta = calendar.groups.find((g) => g.meta.id === groupId)?.meta;
</script>

<sl-dialog
  bind:this={dialog}
  class="event-dialog"
  no-header
  label={draft.mode === 'new' ? 'New event' : draft.mode === 'block' ? 'Blocked time' : draft.event.title || 'Event'}
  style="--width: 52rem"
  on:sl-request-close={onRequestClose}
  on:sl-after-hide={afterHide}
  on:sl-initial-focus={initialFocus}
>
  <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
  <sl-icon-button class="close" library="system" name="x-lg" label="Close" on:click={close}></sl-icon-button>

  {#if switchable || showGroup}
    <div class="head">
      {#if switchable}
        <sl-radio-group class="kind" value={draft.mode === 'block' ? 'block' : 'event'} on:sl-change={onKind}>
          <sl-radio-button value="event">Event</sl-radio-button>
          <sl-radio-button value="block">Blocked time</sl-radio-button>
        </sl-radio-group>
      {/if}
      {#if showGroup}
        <sl-select class="group" label="Group" value={groupId} hoist on:sl-change={setGroup}>
          {#if selectedMeta}<span slot="prefix" class="prefix"><GroupIcon meta={selectedMeta} /></span>{/if}
          {#each targets as g}
            <sl-option value={g.meta.id}><span slot="prefix" class="prefix"><GroupIcon meta={g.meta} /></span>{g.meta.name}</sl-option>
          {/each}
        </sl-select>
      {/if}
    </div>
  {/if}

  {#if draft.mode === 'block'}
    <BlockForm bind:this={blockForm} {group} {draft} settings={calendar.settings} viewerTz={calendar.viewerTz} on:close={close}>
    </BlockForm>
  {:else if !formShown && item && shown}
    <EventView {group} {item} {occurrence} event={shown} viewerTz={calendar.viewerTz} />
    <div slot="footer" class="footer">
      <div class="buttons">
        <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
        <sl-button on:click={duplicate}>Duplicate</sl-button>
        <!-- The space is kept when hidden, so the dialog does not change size. -->
        <span
          class="arriving"
          class:on={provisional}
          role="img"
          aria-hidden={!provisional}
          aria-label="This change is still arriving. You can edit it in a moment."
          title={provisional ? 'This change is still arriving. You can edit it in a moment.' : undefined}
        >
          <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true">
            <path fill="currentColor" d="M8 3a5 5 0 0 0-4.55 2.92.5.5 0 1 1-.91-.42A6 6 0 0 1 13.5 4.1V2.5a.5.5 0 0 1 1 0v3a.5.5 0 0 1-.5.5h-3a.5.5 0 0 1 0-1h1.67A5 5 0 0 0 8 3zM2 10a.5.5 0 0 1 .5-.5h3a.5.5 0 0 1 0 1H3.83a5 5 0 0 0 8.72-.92.5.5 0 1 1 .91.42A6 6 0 0 1 2.5 11.9v1.6a.5.5 0 0 1-1 0v-3A.5.5 0 0 1 2 10z" />
          </svg>
        </span>
        <span class="spacer"></span>
        <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
        <sl-button on:click={close}>Close</sl-button>
      </div>
    </div>
  {:else}
    {#key draft}
      <EventForm bind:this={eventForm} {group} {draft} viewerTz={calendar.viewerTz} on:close={close} on:duplicate={forward} on:created={created} on:reload={reload}>
      </EventForm>
    {/key}
  {/if}
</sl-dialog>

<style>
  .event-dialog::part(panel) {
    position: relative;
  }
  .close {
    position: absolute;
    top: 12px;
    right: 12px;
    z-index: 1;
    font-size: 1.1rem;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 12px;
    padding-right: 2.5rem;
  }
  .group {
    width: 14rem;
    flex: none;
    margin-left: auto;
  }
  .group::part(form-control-label) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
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
  .prefix {
    display: inline-flex;
    margin-right: 6px;
  }
  .arriving {
    display: inline-flex;
    color: var(--sl-color-neutral-500);
    visibility: hidden;
  }
  .arriving.on {
    visibility: visible;
    animation: spin 1.5s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .arriving.on {
      animation: none;
    }
  }
</style>
