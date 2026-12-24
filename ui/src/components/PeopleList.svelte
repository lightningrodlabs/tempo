<script context="module" lang="ts">
  /** The number of lists made, for unique option ids. */
  let instances = 0;
</script>

<script lang="ts">
  import { decodeHashFromBase64, encodeHashToBase64, type AgentPubKey } from '@holochain/client';
  import '@shoelace-style/shoelace/dist/components/input/input.js';
  import '@shoelace-style/shoelace/dist/components/popup/popup.js';
  import type SlInput from '@shoelace-style/shoelace/dist/components/input/input.js';
  import type { GroupStore } from '../store/group-store';
  import type { Item } from '../tempo/client';
  import { rootsOf, statusOf, type Status } from '../event/response';
  import { addChoices, everyoneSummary, peopleRows, type Choice, type Outside, type Person, type Row } from '../event/people';

  export let group: GroupStore;
  /** The event, once it exists. Without it no answers are shown. */
  export let item: Item | undefined = undefined;
  /** The occurrence key, for a repeating event. */
  export let occurrence: string | undefined = undefined;
  export let people: AgentPubKey[] = [];
  export let everyone = false;
  export let external: Outside[] = [];
  /** In a form the list can change: rows have a ✕ and "Add people…" shows. */
  export let editable = false;

  const LABELS: Record<Status, string> = { accepted: 'Yes', maybe: 'Maybe', declined: 'No' };

  $: me = encodeHashToBase64(group.client.myPubKey);
  /** The organizer: the creator of an event, or the viewer for a new one. */
  $: organizer = item ? encodeHashToBase64(item.record.creator) : me;

  /** The group's members with nicknames. */
  let members: Person[] = [];
  /** Names of participants who are not members now, such as an organizer who left. */
  let others: Person[] = [];
  /** Whether `members` holds the group's members yet. */
  let loaded = false;

  async function named(g: GroupStore, agents: AgentPubKey[]): Promise<Person[]> {
    return Promise.all(agents.map(async (a) => ({ key: encodeHashToBase64(a), name: (await g.directory.nickname(a)) ?? 'Unknown' })));
  }

  /** Loads the members of `g`. A failed load still counts as loaded, so the other names load. */
  async function load(g: GroupStore) {
    members = [];
    others = [];
    loaded = false;
    try {
      const list = (await named(g, await g.directory.members())).sort((a, b) => a.name.localeCompare(b.name));
      if (g === group) members = list;
    } catch (e) {
      console.warn('[Tempo] could not load members', e);
    } finally {
      if (g === group) loaded = true;
    }
  }
  $: load(group);

  /** Loads the names of participants that the member list does not hold. */
  async function loadOthers(g: GroupStore, wanted: string[], known: Person[]) {
    const have = new Set([...known, ...others].map((p) => p.key));
    const missing = [...new Set(wanted)].filter((k) => !have.has(k));
    if (missing.length === 0) return;
    try {
      const found = await named(g, missing.map((k) => decodeHashFromBase64(k)));
      if (g === group) others = [...others, ...found];
    } catch (e) {
      console.warn('[Tempo] could not load names', e);
    }
  }
  $: if (loaded) loadOthers(group, [organizer, ...people.map((p) => encodeHashToBase64(p))], members);

  /** The answers to the series this one was split from count too. */
  $: roots = item ? rootsOf(item) : [];
  async function loadResponses(g: GroupStore, list: string[]) {
    try {
      await Promise.all(list.map((r) => g.loadResponses(decodeHashFromBase64(r))));
    } catch (e) {
      console.warn('[Tempo] could not load the answers', e);
    }
  }
  $: loadResponses(group, roots);

  $: items = group.items;
  $: responses = [...$items.values()];
  /** Answers show only once the event exists. */
  $: statusFor = item
    ? (key: string) => statusOf(responses, roots, decodeHashFromBase64(key), occurrence)
    : undefined;

  $: chosenKeys = people.map((p) => encodeHashToBase64(p));
  /** With everyone invited, the members and anyone else already chosen. */
  $: keys = everyone ? [...new Set([...members.map((m) => m.key), ...chosenKeys])] : chosenKeys;
  $: rows = withEveryone(
    peopleRows({
      organizer, me, people: keys, external, members: [...members, ...others], editable,
      statusOf: statusFor,
    }),
    everyone,
  );
  /** With everyone invited, a member is removed by removing everyone. */
  function withEveryone(list: Row[], all: boolean): Row[] {
    return all ? list.map((r) => (r.kind === 'member' ? { ...r, removable: false } : r)) : list;
  }
  $: memberRows = rows.filter((r) => r.kind === 'member');
  $: outsideRows = rows.filter((r) => r.kind === 'outside');
  $: summary = everyoneSummary(memberRows);
  let expanded = false;

  function statusText(r: Row): string {
    if (r.kind === 'outside') return 'Outside';
    if (r.status === 'organizer') return 'Organizer';
    if (r.status) return LABELS[r.status];
    return item ? 'No answer' : '';
  }

  function rowKey(r: Row): string {
    return r.kind === 'member' ? r.key : `outside ${r.index}`;
  }

  function nameText(r: Row): string {
    if (r.kind === 'outside') return r.contact ? `${r.name} <${r.contact}>` : r.name;
    return r.me ? `${r.name} (you)` : r.name;
  }

  function remove(r: Row) {
    if (r.kind === 'outside') external = external.filter((_, i) => i !== r.index);
    else people = people.filter((p) => encodeHashToBase64(p) !== r.key);
  }

  // The "Add people…" field.
  let input: SlInput;
  let query = '';
  let open = false;
  let active = -1;
  /** A prefix for the ids of the options, unique to this list. */
  const idBase = `people-choice-${++instances}`;
  $: activeId = showList && active >= 0 ? `${idBase}-${active}` : undefined;
  $: choices = addChoices(query, members, [organizer, ...keys], everyone);
  $: if (active >= choices.length) active = -1;
  $: showList = open && choices.length > 0;

  function choiceText(c: Choice): string {
    if (c.kind === 'everyone') return 'Everyone in the group';
    if (c.kind === 'member') return c.name;
    return c.contact ? `Add ${c.name} <${c.contact}>` : `Add ${c.name}`;
  }

  function pick(c: Choice) {
    if (c.kind === 'everyone') everyone = true;
    else if (c.kind === 'member') people = [...people, decodeHashFromBase64(c.key)];
    else external = [...external, { name: c.name, contact: c.contact }];
    query = '';
    if (input) input.value = '';
    active = -1;
    open = false;
  }

  function onInput(e: Event) {
    query = (e.target as HTMLInputElement).value;
    active = -1;
    open = true;
  }

  /**
   * Points the input at the active option. Set from script, as svelte asks for a tabindex on an
   * element with aria-activedescendant, and the Shoelace input is focusable already.
   */
  function activeOption(node: Element, id: string | undefined) {
    const set = (v: string | undefined) => {
      if (v) node.setAttribute('aria-activedescendant', v);
      else node.removeAttribute('aria-activedescendant');
      node.setAttribute('aria-controls', `${idBase}-list`);
    };
    set(id);
    return { update: set };
  }

  /** The list keys. Attached from script, as a Shoelace input has no role for a keydown in markup. */
  function listKeys(node: Element) {
    const onKey = (ev: Event) => {
      const e = ev as KeyboardEvent;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        open = true;
        const n = choices.length;
        if (n === 0) return;
        active = e.key === 'ArrowDown' ? (active + 1) % n : (active <= 0 ? n - 1 : active - 1);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        // Enter picks the active choice, or the first one for a typed query.
        const c = active >= 0 ? choices[active] : query.trim() ? choices[0] : undefined;
        if (c) pick(c);
      } else if (e.key === 'Escape' && showList) {
        // Close the list only, not a dialog around it.
        e.preventDefault();
        e.stopPropagation();
        open = false;
        active = -1;
      }
    };
    node.addEventListener('keydown', onKey);
    return { destroy: () => node.removeEventListener('keydown', onKey) };
  }
</script>

<div class="people">
  <div class="title">People</div>
  <ul class="rows">
    {#each everyone ? memberRows.slice(0, 1) : memberRows as r (rowKey(r))}
      <li>
        <span class="name">{nameText(r)}</span>
        <span class="status">{statusText(r)}</span>
        {#if editable}
          {#if r.removable}
            <button type="button" class="remove" aria-label="Remove {r.name}" on:click={() => remove(r)}>✕</button>
          {:else}
            <span class="remove-space"></span>
          {/if}
        {/if}
      </li>
    {/each}
    {#if everyone}
      <li>
        <button type="button" class="summary" aria-expanded={expanded} on:click={() => (expanded = !expanded)}>
          Everyone in the group ({summary.n})
        </button>
        <span class="status">{item ? summary.counts : ''}</span>
        {#if editable}
          <button type="button" class="remove" aria-label="Remove everyone in the group" on:click={() => (everyone = false)}>✕</button>
        {/if}
      </li>
      {#if expanded}
        {#each memberRows.slice(1) as r (rowKey(r))}
          <li class="sub">
            <span class="name">{nameText(r)}</span>
            <span class="status">{statusText(r)}</span>
            {#if editable}
              {#if r.removable}
                <button type="button" class="remove" aria-label="Remove {r.name}" on:click={() => remove(r)}>✕</button>
              {:else}
                <span class="remove-space"></span>
              {/if}
            {/if}
          </li>
        {/each}
      {/if}
    {/if}
    {#each outsideRows as r (rowKey(r))}
      <li>
        <span class="name">{nameText(r)}</span>
        <span class="status">{statusText(r)}</span>
        {#if editable}
          <button type="button" class="remove" aria-label="Remove {r.name}" on:click={() => remove(r)}>✕</button>
        {/if}
      </li>
    {/each}
  </ul>
  {#if editable}
    <div class="add">
      <sl-input bind:this={input} size="small" placeholder="Add people…" value={query} on:sl-input={onInput}
        on:sl-focus={() => (open = true)} on:sl-blur={() => (open = false)} use:listKeys use:activeOption={activeId}></sl-input>
      <!-- The choices float over the dialog, so they do not grow its scroll area. -->
      <sl-popup class="popup" anchor={input} active={showList} placement="bottom-start" strategy="fixed" distance={2} sync="width" flip>
        {#if showList}
          <ul class="choices" id="{idBase}-list" role="listbox" aria-label="Add people">
            {#each choices as c, i}
              <li id="{idBase}-{i}" role="option" aria-selected={i === active} class:active={i === active} tabindex="-1"
                on:mousedown|preventDefault={() => pick(c)}>{choiceText(c)}</li>
            {/each}
          </ul>
        {/if}
      </sl-popup>
    </div>
  {/if}
</div>

<style>
  .people {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 14px;
  }
  .title {
    font-weight: 600;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .rows li {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 26px;
  }
  .rows li.sub {
    padding-left: 16px;
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .status {
    color: var(--sl-color-neutral-600, #555);
  }
  .summary {
    flex: 1;
    text-align: left;
    background: none;
    border: none;
    padding: 0;
    font: inherit;
    cursor: pointer;
  }
  .remove,
  .remove-space {
    width: 22px;
    flex: none;
  }
  .remove {
    background: none;
    border: none;
    padding: 0;
    cursor: pointer;
    color: var(--sl-color-neutral-500, #777);
    font-size: 13px;
  }
  .remove:hover {
    color: var(--sl-color-neutral-900, #000);
  }
  .popup::part(popup) {
    z-index: var(--sl-z-index-dropdown);
  }
  .choices {
    background: var(--sl-panel-background-color, #fff);
    border: 1px solid var(--sl-color-neutral-300, #ccc);
    color: var(--sl-color-neutral-900, #000);
    border-radius: 6px;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.12);
    max-height: 16rem;
    overflow-y: auto;
  }
  .choices li {
    padding: 6px 10px;
    cursor: pointer;
  }
  .choices li.active,
  .choices li:hover {
    background: var(--tempo-hover, var(--sl-color-primary-100, #eef3ff));
  }
</style>
