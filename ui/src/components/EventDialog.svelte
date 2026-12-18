<script lang="ts" context="module">
  import type { EventContent } from '../event/model';
  import type { AgentPubKey } from '@holochain/client';
  import type { EditRule, Item } from '../tempo/client';

  /** What the dialog opens. `origin` is the clicked event or time slot, for the dialog to grow out of. */
  export type EditorDraft =
    | { mode: 'new'; groupId?: string; event: EventContent; edit?: EditRule; people?: AgentPubKey[]; origin?: DOMRect }
    | { mode: 'edit'; groupId: string; item: Item; event: EventContent; occurrence: string; series: EventContent; origin?: DOMRect };
</script>

<script lang="ts">
  import { createEventDispatcher, onMount } from 'svelte';
  import '@shoelace-style/shoelace/dist/components/dialog/dialog.js';
  import '@shoelace-style/shoelace/dist/components/button/button.js';
  import '@shoelace-style/shoelace/dist/components/icon-button/icon-button.js';
  import '@shoelace-style/shoelace/dist/components/select/select.js';
  import '@shoelace-style/shoelace/dist/components/option/option.js';
  import type { CalendarStore } from '../store/calendar-store';
  import { currentItem } from '../store/group-store';
  import { LAST_GROUP, single } from '../store/save';
  import { showsForm } from '../event/dialog-mode';
  import { duplicateOf } from '../event/draft';
  import { isRepeating } from '../event/repeat';
  import { formFromRule, ruleForSave } from '../event/repeat-form';
  import { setAnimation } from '@shoelace-style/shoelace/dist/utilities/animation-registry.js';
  import { morphFrames } from '../motion';
  import EventView from './EventView.svelte';
  import EventForm from './EventForm.svelte';

  export let calendar: CalendarStore;
  export let draft: EditorDraft;

  const dispatch = createEventDispatcher<{ close: void; duplicate: EditorDraft }>();

  let dialog: any;
  let groupId =
    draft.groupId ??
    (calendar.group(localStorage.getItem(LAST_GROUP) ?? '') ? localStorage.getItem(LAST_GROUP)! : calendar.groups[0].meta.id);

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
  $: formShown = showsForm(formShown, item, group.client.myPubKey);
  $: occurrence = draft.mode === 'edit' && isRepeating(draft.series) ? draft.occurrence : undefined;

  const OPTIONS = { duration: 250, easing: 'ease' };

  /** The panel grows out of the clicked event and shrinks back into it. Shoelace sets the duration to 0 for reduced motion. */
  function animateFrom(origin: DOMRect) {
    const rendered = dialog.shadowRoot?.querySelector('[part~="panel"]')?.getBoundingClientRect().width;
    const width = rendered || Math.min(52 * 16, window.innerWidth - 2 * 16);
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

  function afterHide(e: Event) {
    if (e.target === dialog) dispatch('close');
  }

  /** The form closes only by its buttons, so a click beside it does not lose the changes. */
  function onRequestClose(e: CustomEvent<{ source: string }>) {
    if (e.target === dialog && e.detail.source === 'overlay' && formShown) e.preventDefault();
  }

  /** A new event starts with the title. */
  function initialFocus(e: Event) {
    if (e.target !== dialog || draft.mode !== 'new') return;
    const title = dialog.querySelector('sl-input.title');
    if (!title) return;
    e.preventDefault();
    title.focus();
  }

  function forward(e: CustomEvent<EditorDraft>) {
    dispatch('duplicate', e.detail);
  }

  /** A duplicate of the event as shown, with the rule of its series. */
  function duplicate() {
    if (draft.mode !== 'edit' || !item) return;
    const rrule = ruleForSave(formFromRule(draft.series.rrule, draft.series), draft.series);
    const event = duplicateOf(single({ ...draft.event, rrule }));
    dispatch('duplicate', { mode: 'new', groupId, event, edit: item.record.edit, people: item.record.people });
  }
</script>

<sl-dialog
  bind:this={dialog}
  class="event-dialog"
  no-header
  label={draft.mode === 'new' ? 'New event' : draft.event.title || 'Event'}
  style="--width: 52rem"
  on:sl-request-close={onRequestClose}
  on:sl-after-hide={afterHide}
  on:sl-initial-focus={initialFocus}
>
  <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
  <sl-icon-button class="close" library="system" name="x-lg" label="Close" on:click={close}></sl-icon-button>

  {#if !formShown && item}
    <EventView {group} {item} {occurrence} event={draft.event} viewerTz={calendar.viewerTz} />
    <div slot="footer" class="footer">
      {#if provisional}<div class="note">This change is still arriving. You can edit it in a moment.</div>{/if}
      <div class="buttons">
        <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
        <sl-button on:click={duplicate}>Duplicate</sl-button>
        <span class="spacer"></span>
        <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
        <sl-button on:click={close}>Close</sl-button>
      </div>
    </div>
  {:else}
    <EventForm {group} {draft} viewerTz={calendar.viewerTz} on:close={close} on:duplicate={forward}>
      <svelte:fragment slot="group">
        {#if draft.mode === 'new' && calendar.groups.length > 1}
          <sl-select class="group" label="Group" value={groupId} hoist on:sl-change={setGroup}>
            {#each calendar.groups as g}
              <sl-option value={g.meta.id}>{g.meta.name}</sl-option>
            {/each}
          </sl-select>
        {/if}
      </svelte:fragment>
    </EventForm>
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
  .group {
    width: 12rem;
    flex: none;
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
  .note {
    font-size: 13px;
    color: #555;
  }
</style>
