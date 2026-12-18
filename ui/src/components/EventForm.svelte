<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import '@shoelace-style/shoelace/dist/components/button/button.js';
  import '@shoelace-style/shoelace/dist/components/input/input.js';
  import '@shoelace-style/shoelace/dist/components/textarea/textarea.js';
  import '@shoelace-style/shoelace/dist/components/select/select.js';
  import '@shoelace-style/shoelace/dist/components/option/option.js';
  import '@shoelace-style/shoelace/dist/components/details/details.js';
  import { encodeHashToBase64, type AgentPubKey } from '@holochain/client';
  import type { EditorDraft } from './EventDialog.svelte';
  import type { GroupStore } from '../store/group-store';
  import { currentItem } from '../store/group-store';
  import { needsScope, saveChange, single, type Change } from '../store/save';
  import { parseEvent, serializeEvent, type EventContent } from '../event/model';
  import { duplicateOf, remindersFrom, remindersText } from '../event/draft';
  import { isRepeating } from '../event/repeat';
  import type { Scope } from '../event/scope';
  import { formFromRule, ruleForSave, type RepeatForm } from '../event/repeat-form';
  import type { Outside } from '../event/people';
  import { RULES, ruleLabel } from '../event/edit-rule';
  import type { EditRule } from '../tempo/client';
  import WhenField from './WhenField.svelte';
  import TagsField from './TagsField.svelte';
  import AnswerBar from './AnswerBar.svelte';
  import PeopleList from './PeopleList.svelte';
  import ScopeDialog from './ScopeDialog.svelte';

  export let group: GroupStore;
  export let draft: EditorDraft;
  export let viewerTz: string;

  const LAST_GROUP = 'tempo.lastGroup';
  const dispatch = createEventDispatcher<{ close: void; duplicate: EditorDraft }>();
  const zones: string[] = (Intl as any).supportedValuesOf?.('timeZone') ?? [viewerTz];

  let event: EventContent = { ...draft.event };
  let tags: string[] = [...event.tags];
  let remindersInput = remindersText(event.reminders ?? [10]);
  let everyone = !!event.everyone;
  let external: Outside[] = [...(event.external ?? [])];
  let people: AgentPubKey[] = draft.mode === 'edit' ? draft.item.record.people : draft.people ?? [];
  let edit: EditRule = draft.mode === 'edit' ? draft.item.record.edit : draft.edit ?? 'Anyone';
  /** The stored rule: the series' rule for an existing event. */
  const series = draft.mode === 'edit' ? draft.series : draft.event;
  const repeating = draft.mode === 'edit' && isRepeating(draft.series);
  let repeat: RepeatForm = formFromRule(series.rrule, series);
  /** The action that waits for the person to choose a scope. */
  let asking: 'edit' | 'delete' | undefined;
  let saving = false;
  let error = '';
  /** The revision the form opened, so a save can tell if someone changed the record since. */
  const opened = draft.mode === 'edit' ? draft.item.latest : undefined;

  $: items = group.items;
  /** The store's copy of the edited record. */
  $: item = draft.mode === 'edit' ? currentItem($items, draft.item) : undefined;
  /** Only the organizer (the creator of the record) can change the rule of an existing event. */
  $: ruleChangeable = draft.mode === 'new' || (!!item && encodeHashToBase64(item.record.creator) === encodeHashToBase64(group.client.myPubKey));
  /** Whether a save must replace the record, because the rule of a record never changes. */
  $: ruleChanged = !!item && edit !== item.record.edit;
  $: candidate = {
    ...event,
    tags,
    everyone: everyone || undefined,
    external: external.length ? external : undefined,
    reminders: remindersFrom(remindersInput),
  } as EventContent;
  /** The candidate with the rule of the form. `rrule` is always present, so a removed rule clears it. */
  $: withRule = { ...candidate, rrule: ruleForSave(repeat, series) } as EventContent;
  $: valid = candidate.title.trim().length > 0 && parseEvent(serializeEvent(candidate)) !== undefined;

  const value = (e: Event) => (e.target as HTMLInputElement).value;
  const setTitle = (e: Event) => (event.title = value(e));
  const setLocation = (e: Event) => (event.location = value(e) || undefined);
  const setDescription = (e: Event) => (event.description = value(e) || undefined);
  const setTz = (e: Event) => (event.tz = value(e));
  const setReminders = (e: Event) => (remindersInput = value(e));
  const setEdit = (e: Event) => (edit = value(e) as EditRule);

  /** Puts the footer in the dialog's footer slot. Set from script, as only a direct child may name a slot in markup. */
  function footer(node: Element) {
    node.setAttribute('slot', 'footer');
  }

  async function run(c: Change, scope?: Scope) {
    saving = true;
    error = '';
    try {
      if (c.kind === 'create') localStorage.setItem(LAST_GROUP, group.meta.id);
      await saveChange(group, c, scope);
      dispatch('close');
    } catch (e: any) {
      error = e?.message ?? String(e);
    }
    saving = false;
  }

  /** The change that a save or a delete makes. */
  function change(kind: 'update' | 'delete'): Change | undefined {
    if (draft.mode !== 'edit' || !item) return undefined;
    const base = { item, opened, series: draft.series, occurrence: draft.occurrence };
    return kind === 'delete' ? { kind, ...base } : { kind, ...base, event: withRule, edit, people };
  }

  function save() {
    const c: Change | undefined = draft.mode === 'edit' ? change('update') : { kind: 'create', event: withRule, edit, people };
    if (!c) return;
    if (needsScope(c)) {
      asking = 'edit';
      return;
    }
    run(c);
  }

  function remove() {
    const c = change('delete');
    if (!c) return;
    if (needsScope(c)) {
      asking = 'delete';
      return;
    }
    run(c);
  }

  function withScope(e: CustomEvent<Scope>) {
    const action = asking;
    asking = undefined;
    const c = change(action === 'delete' ? 'delete' : 'update');
    if (c) run(c, e.detail);
  }

  function duplicate() {
    dispatch('duplicate', { mode: 'new', groupId: group.meta.id, event: duplicateOf(single(withRule)), edit, people });
  }
</script>

<div class="title-row">
  <sl-input class="title" size="large" label="Title" placeholder="Title" value={event.title} on:sl-input={setTitle}></sl-input>
  <slot name="group" />
</div>

<div class="columns">
  <div class="grid">
    <div class="left">
      <section>
        <WhenField bind:event bind:repeat {viewerTz} />
      </section>
      <section>
        <sl-input label="Location" value={event.location ?? ''} on:sl-input={setLocation}></sl-input>
        <sl-textarea label="Description" rows="3" resize="auto" value={event.description ?? ''} on:sl-input={setDescription}></sl-textarea>
        <div class="field">
          <div class="label">Tags</div>
          <TagsField bind:tags />
        </div>
      </section>
    </div>
    <div class="right">
      {#if draft.mode === 'edit' && item}
        <AnswerBar {group} {item} occurrence={repeating ? draft.occurrence : undefined} />
      {/if}
      <PeopleList {group} {item} occurrence={repeating && draft.mode === 'edit' ? draft.occurrence : undefined}
        bind:people bind:everyone bind:external editable />
    </div>
  </div>
</div>

<sl-details class="more" summary="More">
  <div class="more-fields">
    {#if !event.allDay}
      <sl-select label="Time zone" value={event.tz} hoist on:sl-change={setTz}>
        {#each zones as zone}
          <sl-option value={zone}>{zone}</sl-option>
        {/each}
      </sl-select>
    {/if}
    <sl-input label="Reminders (minutes before, comma separated)" value={remindersInput} on:sl-input={setReminders}></sl-input>
    {#if ruleChangeable}
      <sl-select label="Who can change this" value={edit} hoist on:sl-change={setEdit}>
        {#each RULES as [rule, label]}
          <sl-option value={rule}>{label}</sl-option>
        {/each}
      </sl-select>
    {:else}
      <div class="note">Who can change this: {ruleLabel(edit)}</div>
    {/if}
  </div>
</sl-details>

<div class="footer" use:footer>
  {#if repeating && ruleChanged}<div class="note">A change of who can change this applies to the whole series.</div>{/if}
  {#if error}<div class="error">{error}</div>{/if}
  <div class="buttons">
    {#if draft.mode === 'edit'}
      <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
      <sl-button variant="danger" outline disabled={saving} on:click={remove}>Delete</sl-button>
      <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
      <sl-button disabled={saving} on:click={duplicate}>Duplicate</sl-button>
    {/if}
    <span class="spacer"></span>
    <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
    <sl-button on:click={() => dispatch('close')}>Cancel</sl-button>
    <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
    <sl-button variant="primary" disabled={!valid || saving} loading={saving} on:click={save}>Save</sl-button>
  </div>
</div>

<ScopeDialog open={!!asking} action={asking ?? 'edit'} on:choose={withScope} on:cancel={() => (asking = undefined)} />

<style>
  .title-row {
    display: flex;
    gap: 12px;
    align-items: center;
    padding-right: 2.5rem;
    padding-bottom: 16px;
  }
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
  .columns {
    container-type: inline-size;
  }
  .grid {
    display: grid;
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
    gap: 24px;
  }
  .right {
    border-left: 1px solid #e3e3e8;
    padding-left: 24px;
  }
  @container (max-width: 40rem) {
    .grid {
      grid-template-columns: minmax(0, 1fr);
    }
    .right {
      border-left: none;
      padding-left: 0;
      border-top: 1px solid #e3e3e8;
      padding-top: 12px;
    }
  }
  .left,
  .right,
  section {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }
  .left > section + section {
    border-top: 1px solid #e3e3e8;
    padding-top: 12px;
  }
  .right {
    gap: 16px;
  }
  .label {
    font-size: var(--sl-input-label-font-size-medium, 14px);
    margin-bottom: 4px;
  }
  .more {
    display: block;
    margin-top: 16px;
    padding-top: 16px;
    border-top: 1px solid #e3e3e8;
  }
  .more::part(base) {
    border: none;
  }
  .more::part(header) {
    padding: 0;
  }
  .more::part(content) {
    padding: 12px 0 0;
  }
  .more-fields {
    display: flex;
    flex-direction: column;
    gap: 12px;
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
  .error {
    color: #b00020;
  }
</style>
