<script lang="ts" context="module">
  import type { EventContent } from '../event/model';
  import type { AgentPubKey } from '@holochain/client';
  import type { EditRule, Item } from '../tempo/client';

  export type EditorDraft =
    | { mode: 'new'; groupId?: string; event: EventContent; edit?: EditRule; people?: AgentPubKey[] }
    | { mode: 'edit'; groupId: string; item: Item; event: EventContent; occurrence: string; series: EventContent };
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
  import { encodeHashToBase64 } from '@holochain/client';
  import type { CalendarStore } from '../store/calendar-store';
  import { parseEvent, serializeEvent } from '../event/model';
  import { duplicateOf, externalFrom, externalText, remindersFrom, remindersText, tagsFrom, toggleAllDay } from '../event/draft';
  import PeopleField from './PeopleField.svelte';
  import Attendees from './Attendees.svelte';
  import { mayEdit } from '../tempo/client';
  import { changedSince, currentItem } from '../store/group-store';
  import { isRepeating } from '../event/repeat';
  import { planDelete, planEdit, type Scope } from '../event/scope';
  import { formFromRule, ruleForSave, type RepeatForm } from '../event/repeat-form';
  import RepeatField from './RepeatField.svelte';
  import ScopeDialog from './ScopeDialog.svelte';

  export let calendar: CalendarStore;
  export let draft: EditorDraft;

  const LAST_GROUP = 'tempo.lastGroup';
  const dispatch = createEventDispatcher<{ close: void; duplicate: EditorDraft }>();
  const zones: string[] = (Intl as any).supportedValuesOf?.('timeZone') ?? [calendar.viewerTz];

  let dialog: any;
  let event: EventContent = { ...draft.event };
  let tagsText = event.tags.join(', ');
  let externalInput = externalText(event.external ?? []);
  let remindersInput = remindersText(event.reminders ?? [10]);
  let everyone = !!event.everyone;
  let people: AgentPubKey[] = draft.mode === 'edit' ? draft.item.record.people : draft.people ?? [];
  let edit: EditRule = draft.mode === 'edit' ? draft.item.record.edit : draft.edit ?? 'Anyone';
  const RULES: [EditRule, string][] = [
    ['Creator', 'Only me'],
    ['People', 'Me and participants'],
    ['Anyone', 'Anyone in the group'],
  ];
  const ruleLabel = (r: EditRule) => (r === 'Creator' ? 'Only the organizer' : r === 'People' ? 'The organizer and participants' : 'Anyone in the group');
  let groupId =
    draft.groupId ??
    (calendar.group(localStorage.getItem(LAST_GROUP) ?? '') ? localStorage.getItem(LAST_GROUP)! : calendar.groups[0].meta.id);
  /** The stored rule: the series' rule for an existing event. */
  const series = draft.mode === 'edit' ? draft.series : draft.event;
  const repeating = draft.mode === 'edit' && isRepeating(draft.series);
  let repeat: RepeatForm = formFromRule(series.rrule, series);
  /** The action that waits for the person to choose a scope. */
  let asking: 'edit' | 'delete' | undefined;
  let saving = false;
  let error = '';
  /** The revision the editor opened, so a save can tell if someone changed the record since. */
  const opened = draft.mode === 'edit' ? draft.item.latest : undefined;
  const CHANGED = 'Someone changed this event while you edited it. Close it and open it again to see the change.';

  $: group = calendar.group(groupId)!;
  $: items = group.items;
  /** The store's copy of the edited record, so a read that confirms it unlocks the editor. */
  $: item = draft.mode === 'edit' ? currentItem($items, draft.item) : undefined;
  $: provisional = !!item?.provisional;
  $: readOnly = !!item && (provisional || !mayEdit(item.record, group.client.myPubKey));
  /** Only the organizer (the creator of the record) can change the rule of an existing event. */
  $: organizer = !!item && encodeHashToBase64(item.record.creator) === encodeHashToBase64(group.client.myPubKey);
  $: ruleChangeable = draft.mode === 'new' || (organizer && !readOnly);
  /** Whether a save must replace the record, because the rule of a record never changes. */
  $: ruleChanged = !!item && edit !== item.record.edit;
  $: external = externalFrom(externalInput);
  $: candidate = {
    ...event,
    tags: tagsFrom(tagsText),
    everyone: everyone || undefined,
    external: external.length ? external : undefined,
    reminders: remindersFrom(remindersInput),
  } as EventContent;
  /** The candidate with the rule of the form. `rrule` is always present, so a removed rule clears it. */
  $: withRule = { ...candidate, rrule: ruleForSave(repeat, series) } as EventContent;
  $: valid = candidate.title.trim().length > 0 && parseEvent(serializeEvent(candidate)) !== undefined;
  /** The fields to store for a single event: without the repeat fields when the rule is removed. */
  function single(e: EventContent): EventContent {
    const { rrule, ...rest } = e;
    return rrule ? e : (rest as EventContent);
  }

  onMount(() => dialog.show());

  const value = (e: Event) => (e.target as HTMLInputElement).value;
  /** A handler that passes the field's value to `set`. */
  const on = (set: (v: string) => void) => (e: Event) => set(value(e));

  function afterHide(e: Event) {
    if (e.target === dialog) dispatch('close');
  }

  function setEdit(e: Event) {
    edit = value(e) as EditRule;
  }

  function setAllDay(e: Event) {
    event = toggleAllDay(event, (e.target as HTMLInputElement).checked, calendar.viewerTz);
  }

  async function run(action: () => Promise<unknown>) {
    if (opened && item && changedSince(opened, item)) {
      error = CHANGED;
      return;
    }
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

  /** Writes the event as a new record with the new rule. A series keeps all its occurrences. */
  function replaceWithRule() {
    if (draft.mode !== 'edit') return;
    const base = item!;
    const content = repeating ? planEdit(draft.series, draft.occurrence, 'all', withRule).update! : single(withRule);
    run(() => group.replace(base, content, { edit, people }));
  }

  function save() {
    if (ruleChanged) {
      replaceWithRule();
      return;
    }
    if (repeating) {
      asking = 'edit';
      return;
    }
    run(async () => {
      if (draft.mode === 'edit') {
        await group.updateEvent(item!, single(withRule), people);
      } else {
        localStorage.setItem(LAST_GROUP, groupId);
        await group.createEvent(single(withRule), { edit, people });
      }
    });
  }

  function remove() {
    if (repeating) {
      asking = 'delete';
      return;
    }
    run(async () => item && group.deleteEvent(item));
  }

  function withScope(e: CustomEvent<Scope>) {
    const action = asking;
    asking = undefined;
    if (draft.mode !== 'edit') return;
    const { occurrence } = draft;
    const base = item!;
    const plan =
      action === 'delete' ? planDelete(draft.series, occurrence, e.detail) : planEdit(draft.series, occurrence, e.detail, withRule);
    run(() => group.apply(base, plan, people));
  }

  function duplicate() {
    dispatch('duplicate', { mode: 'new', groupId, event: duplicateOf(single(withRule)), edit, people });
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

    <RepeatField bind:form={repeat} event={candidate} disabled={readOnly} />

    {#if calendar.groups.length > 1}
      <sl-select label="Group" value={groupId} disabled={draft.mode === 'edit'} hoist
        on:sl-change={on((v) => (groupId = v))}>
        {#each calendar.groups as g}
          <sl-option value={g.meta.id}>{g.meta.name}</sl-option>
        {/each}
      </sl-select>
    {/if}

    {#if draft.mode === 'edit' && item}
      <Attendees {group} {item} occurrence={repeating ? draft.occurrence : undefined} disabled={provisional} />
    {/if}
    {#key groupId}
      <PeopleField {group} bind:people bind:everyone bind:external={externalInput} disabled={readOnly}
        showMembers={!readOnly} label={draft.mode === 'edit' ? 'Change participants' : 'Participants'} />
    {/key}

    {#if ruleChangeable}
      <sl-select label="Who can change this" value={edit} hoist on:sl-change={setEdit}>
        {#each RULES as [rule, label]}
          <sl-option value={rule}>{label}</sl-option>
        {/each}
      </sl-select>
      {#if repeating && ruleChanged}<div class="rule">A change of who can change this applies to the whole series.</div>{/if}
    {:else}
      <div class="rule">Who can change this: {ruleLabel(edit)}</div>
    {/if}

    <sl-input label="Reminders (minutes before, comma separated)" value={remindersInput} disabled={readOnly}
      on:sl-input={on((v) => (remindersInput = v))}></sl-input>

    <sl-input label="Location" value={event.location ?? ''} disabled={readOnly}
      on:sl-input={on((v) => (event.location = v || undefined))}></sl-input>
    <sl-textarea label="Description" value={event.description ?? ''} disabled={readOnly}
      on:sl-input={on((v) => (event.description = v || undefined))}></sl-textarea>
    <sl-input label="Tags (comma separated)" value={tagsText} disabled={readOnly}
      on:sl-input={on((v) => (tagsText = v))}></sl-input>

    {#if provisional}<div class="rule">This change is still arriving. You can edit it in a moment.</div>{/if}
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

<ScopeDialog open={!!asking} action={asking ?? 'edit'} on:choose={withScope} on:cancel={() => (asking = undefined)} />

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
  .rule {
    font-size: 13px;
    color: #555;
  }
  .error {
    color: #b00020;
  }
</style>
