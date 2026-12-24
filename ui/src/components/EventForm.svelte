<script lang="ts">
  import { createEventDispatcher, getContext } from 'svelte';
  import type { WAL } from '@theweave/api';
  import '@theweave/elements/dist/elements/wal-strip.js';
  import { mossContext } from '../contexts';
  import '@theweave/elements/dist/elements/wal-to-pocket.js';
  import { eventLink } from '../moss/open';
  import { walsOf, withWals } from '../event/assets';
  import '@shoelace-style/shoelace/dist/components/button/button.js';
  import '@shoelace-style/shoelace/dist/components/input/input.js';
  import '@shoelace-style/shoelace/dist/components/textarea/textarea.js';
  import '@shoelace-style/shoelace/dist/components/select/select.js';
  import '@shoelace-style/shoelace/dist/components/option/option.js';
  import { encodeHashToBase64, type AgentPubKey } from '@holochain/client';
  import type { EditorDraft } from './EventDialog.svelte';
  import type { GroupStore } from '../store/group-store';
  import { changedSince, currentItem } from '../store/group-store';
  import { LAST_GROUP, needsScope, rebase, saveChange, single, type Change } from '../store/save';
  import ConflictDialog from './ConflictDialog.svelte';
  import { parseEvent, serializeEvent, type EventContent } from '../event/model';
  import { duplicateOf, remindersFrom, remindersText } from '../event/draft';
  import { isRepeating } from '../event/repeat';
  import type { Scope } from '../event/scope';
  import { formFromRule, ruleForSave, type RepeatForm } from '../event/repeat-form';
  import type { Outside } from '../event/people';
  import { RULES, ruleLabel } from '../event/edit-rule';
  import type { EditRule, Item } from '../tempo/client';
  import WhenField from './WhenField.svelte';
  import TagsField from './TagsField.svelte';
  import AnswerBar from './AnswerBar.svelte';
  import PeopleList from './PeopleList.svelte';
  import ScopeDialog from './ScopeDialog.svelte';
  import DialogLayout from './DialogLayout.svelte';
  import FindTime from './FindTime.svelte';
  import { findPeople, pickTime, type Slot } from '../find/free';

  export let group: GroupStore;
  export let draft: Exclude<EditorDraft, { mode: 'block' }>;
  export let viewerTz: string;

  const dispatch = createEventDispatcher<{ close: void; duplicate: EditorDraft; created: Item; reload: void }>();
  const zones: string[] = (Intl as any).supportedValuesOf?.('timeZone') ?? [viewerTz];

  let event: EventContent = { ...draft.event };
  const moss = getContext<boolean | undefined>(mossContext) ?? false;
  let strip: HTMLElement | undefined;
  $: if (strip) (strip as any).wals = walsOf(event);

  function setWals(e: Event) {
    event = withWals(event, (e as CustomEvent<{ wals: WAL[] }>).detail.wals);
  }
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
  /** A change that waits for a scope after it was moved onto a peer's newer record. */
  let pending: Change | undefined;
  /** A save or delete that waits for a choice, because a peer changed the record since the form opened. */
  let conflict: Change | undefined;
  let saving = false;
  let error = '';
  /** The revision the form opened, so a save can tell if someone changed the record since. */
  const opened = draft.mode === 'edit' ? draft.item.latest : undefined;

  /** The pocket link of a saved event, or of the clicked occurrence of a repeating one. */
  let pocketWal: WAL | undefined;
  if (getContext<boolean | undefined>(mossContext) && draft.mode === 'edit')
    eventLink(group, draft.item, draft.series, draft.occurrence).then((w) => (pocketWal = w)).catch((e) => console.error('[Tempo]', e));

  /** Whether the right column shows "Find a time" instead of the people. */
  let finding = false;
  /** The members of the group, for the lanes of an event with everyone. */
  let members: AgentPubKey[] = [];
  /** The root of the edited event, so it does not count against itself. */
  const skipRoot = draft.mode === 'edit' ? encodeHashToBase64(draft.item.root) : undefined;
  $: if (event.allDay) finding = false;
  $: lanePeople = findPeople(group.client.myPubKey, people, everyone, members);

  async function openFind() {
    finding = true;
    if (!everyone) return;
    try {
      const g = group;
      const list = await g.directory.members();
      // A group change while loading keeps the new group's (empty) list.
      if (g === group && finding) members = list;
    } catch (e) {
      console.warn('[Tempo] could not load members', e);
    }
  }

  /** Sets the event to the slot's time, as wall times in the event's own zone. */
  function pick(e: CustomEvent<Slot>) {
    event = { ...event, ...pickTime(e.detail, event.tz!) };
  }

  /** The group the people were chosen in. A new event moved to another group starts with no people. */
  let peopleGroup = group;
  $: if (group !== peopleGroup) {
    peopleGroup = group;
    people = [];
    finding = false;
    members = [];
  }

  $: items = group.items;
  /** The store's copy of the edited record. */
  $: item = draft.mode === 'edit' ? currentItem($items, draft.item) : undefined;
  /** A change that is still arriving cannot be saved over. */
  $: provisional = !!item?.provisional;
  /** Whether a peer changed or deleted the record since the form opened. */
 /** The hover text of the status icon. */
  $: statusText = item?.deleted
    ? 'Someone deleted this event while you edited it.'
    : changed
      ? 'Someone changed this event while you edited it. Saving asks what to do.'
      : 'This change is still arriving. You can edit it in a moment.';
  $: changed = !!item && !!opened && !provisional && changedSince(opened, item);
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

  /** The event that the form holds now. */
  export function snapshot(): EventContent {
    return withRule;
  }

  const value = (e: Event) => (e.target as HTMLInputElement).value;
  const setTitle = (e: Event) => (event.title = value(e));
  const setLocation = (e: Event) => (event.location = value(e) || undefined);
  const setDescription = (e: Event) => (event.description = value(e) || undefined);
  const setTz = (e: Event) => (event.tz = value(e));
  const setReminders = (e: Event) => (remindersInput = value(e));
  const setEdit = (e: Event) => (edit = value(e) as EditRule);

  /** Moves a node to the body, so a transform on the dialog panel cannot move it. */
  function portal(node: Element) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }

  /** Puts the footer in the dialog's footer slot. Set from script, as only a direct child may name a slot in markup. */
  function footer(node: Element) {
    node.setAttribute('slot', 'footer');
  }

  async function run(c: Change, scope?: Scope) {
    saving = true;
    error = '';
    try {
      if (c.kind === 'create') localStorage.setItem(LAST_GROUP, group.meta.id);
      const created = await saveChange(group, c, scope);
      if (created) dispatch('created', created);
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
    if (changed) {
      conflict = c;
      return;
    }
    if (needsScope(c)) {
      asking = 'edit';
      return;
    }
    run(c);
  }

  function remove() {
    const c = change('delete');
    if (!c) return;
    if (changed) {
      conflict = c;
      return;
    }
    if (needsScope(c)) {
      asking = 'delete';
      return;
    }
    run(c);
  }

  function withScope(e: CustomEvent<Scope>) {
    const action = asking;
    asking = undefined;
    const c = pending ?? change(action === 'delete' ? 'delete' : 'update');
    pending = undefined;
    if (c) run(c, e.detail);
  }

  function resolve(e: CustomEvent<'overwrite' | 'reload' | 'close'>) {
    const c = conflict;
    conflict = undefined;
    if (e.detail === 'close') return dispatch('close');
    if (e.detail === 'reload') return dispatch('reload');
    const moved = c && item ? rebase(c, item) : undefined;
    if (!moved) return;
    if (needsScope(moved)) {
      pending = moved;
      asking = moved.kind === 'delete' ? 'delete' : 'edit';
      return;
    }
    run(moved);
  }

  function duplicate() {
    dispatch('duplicate', { mode: 'new', groupId: group.meta.id, event: duplicateOf(single(withRule)), edit, people });
  }
</script>

<DialogLayout>
  <svelte:fragment slot="title">
    <sl-input class="title" size="large" label="Title" placeholder="Title" value={event.title} on:sl-input={setTitle}></sl-input>
    {#if pocketWal}<wal-to-pocket wal={pocketWal} size="medium" label="Add this event to the pocket"></wal-to-pocket>{/if}
  </svelte:fragment>
  <WhenField slot="when" bind:event bind:repeat {viewerTz} />
  <svelte:fragment slot="details">
    <sl-input label="Location" value={event.location ?? ''} on:sl-input={setLocation}></sl-input>
    <sl-textarea label="Description" rows="3" resize="auto" value={event.description ?? ''} on:sl-input={setDescription}></sl-textarea>
    <div>
      <div class="label">Tags</div>
      <TagsField bind:tags />
    </div>
    {#if moss}
      <div>
        <div class="label">Attachments</div>
        <wal-strip bind:this={strip} editable wide place="event" on:wals-change={setWals}></wal-strip>
      </div>
    {/if}
  </svelte:fragment>
  <svelte:fragment slot="right">
    {#if draft.mode === 'edit' && item}
      <AnswerBar {group} {item} occurrence={repeating ? draft.occurrence : undefined} disabled={provisional} />
    {/if}
    {#if finding}
      <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
      <sl-button size="small" on:click={() => (finding = false)}>Back to people</sl-button>
      <FindTime {group} people={lanePeople} {event} {viewerTz} {skipRoot} on:pick={pick} />
    {:else}
      <PeopleList {group} {item} occurrence={repeating && draft.mode === 'edit' ? draft.occurrence : undefined}
        bind:people bind:everyone bind:external editable />
      <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
      <sl-button size="small" disabled={!!event.allDay} on:click={openFind}>Find a time</sl-button>
    {/if}
  </svelte:fragment>
  <svelte:fragment slot="more">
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
  </svelte:fragment>
</DialogLayout>

<div class="footer" use:footer>
  {#if repeating && ruleChanged}<div class="note">A change of who can change this applies to the whole series.</div>{/if}
  {#if error}<div class="error">{error}</div>{/if}
  <div class="buttons">
    {#if draft.mode === 'edit'}
      <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
      <sl-button variant="danger" outline disabled={saving || provisional} on:click={remove}>Delete</sl-button>
      <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
      <sl-button disabled={saving} on:click={duplicate}>Duplicate</sl-button>
      <!-- The space is kept when hidden, so the dialog does not change size. -->
      <span class="status" class:on={provisional || changed} role="img" aria-hidden={!(provisional || changed)}
        aria-label={statusText} title={provisional || changed ? statusText : undefined}>
        {#if changed}
          <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true" class="warn">
            <path fill="currentColor" d="M8.98 1.56a1.13 1.13 0 0 0-1.96 0L.16 13.23A1.13 1.13 0 0 0 1.14 15h13.72a1.13 1.13 0 0 0 .98-1.77zM8 5c.54 0 .96.46.9 1l-.35 3.5a.55.55 0 0 1-1.1 0L7.1 6A.9.9 0 0 1 8 5zm0 6.5a1 1 0 1 1 0 2 1 1 0 0 1 0-2z" />
          </svg>
        {:else}
          <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true" class="spin">
            <path fill="currentColor" d="M8 3a5 5 0 0 0-4.55 2.92.5.5 0 1 1-.91-.42A6 6 0 0 1 13.5 4.1V2.5a.5.5 0 0 1 1 0v3a.5.5 0 0 1-.5.5h-3a.5.5 0 0 1 0-1h1.67A5 5 0 0 0 8 3zM2 10a.5.5 0 0 1 .5-.5h3a.5.5 0 0 1 0 1H3.83a5 5 0 0 0 8.72-.92.5.5 0 1 1 .91.42A6 6 0 0 1 2.5 11.9v1.6a.5.5 0 0 1-1 0v-3A.5.5 0 0 1 2 10z" />
          </svg>
        {/if}
      </span>
    {/if}
    <span class="spacer"></span>
    <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
    <sl-button on:click={() => dispatch('close')}>Cancel</sl-button>
    <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
    <sl-button variant="primary" disabled={!valid || saving || provisional} loading={saving} on:click={save}>Save</sl-button>
  </div>
</div>

<div use:portal>
  <ScopeDialog open={!!asking} action={asking ?? 'edit'} on:choose={withScope} on:cancel={() => ((asking = undefined), (pending = undefined))} />
  <ConflictDialog open={!!conflict} action={conflict?.kind === 'delete' ? 'delete' : 'edit'} deleted={!!item?.deleted}
    on:choose={resolve} on:cancel={() => (conflict = undefined)} />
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
  .label {
    font-size: var(--sl-input-label-font-size-medium, 14px);
    margin-bottom: 4px;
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
  .status {
    display: inline-flex;
    color: var(--sl-color-neutral-500);
    visibility: hidden;
  }
  .status.on {
    visibility: visible;
  }
  .status .warn {
    color: var(--sl-color-warning-600);
  }
  .status.on .spin {
    animation: spin 1.5s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .status.on .spin {
      animation: none;
    }
  }
</style>
