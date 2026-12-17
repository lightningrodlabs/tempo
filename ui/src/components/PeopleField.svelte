<script lang="ts">
  import { encodeHashToBase64, decodeHashFromBase64, type AgentPubKey } from '@holochain/client';
  import '@shoelace-style/shoelace/dist/components/select/select.js';
  import '@shoelace-style/shoelace/dist/components/option/option.js';
  import '@shoelace-style/shoelace/dist/components/switch/switch.js';
  import '@shoelace-style/shoelace/dist/components/textarea/textarea.js';
  import type { GroupStore } from '../store/group-store';

  export let group: GroupStore;
  export let people: AgentPubKey[];
  export let everyone = false;
  export let external: string;
  export let disabled = false;
  /** The label of the member select. */
  export let label = 'Participants';
  /** Show the "everyone" switch and the member select. Off when another list shows the participants. */
  export let showMembers = true;

  let members: { key: string; name: string }[] = [];

  /** The group's members with nicknames. The viewer is left out, unless already a participant. */
  async function load(g: GroupStore, chosen: string[]) {
    const me = encodeHashToBase64(g.client.myPubKey);
    try {
      const agents = (await g.directory.members()).filter((a) => {
        const k = encodeHashToBase64(a);
        return k !== me || chosen.includes(k);
      });
      const named = await Promise.all(
        agents.map(async (a) => ({ key: encodeHashToBase64(a), name: (await g.directory.nickname(a)) ?? 'Unknown' })),
      );
      if (g === group) members = named.sort((a, b) => a.name.localeCompare(b.name));
    } catch (e) {
      console.warn('[Tempo] could not load members', e);
    }
  }
  const initial = people.map((p) => encodeHashToBase64(p));
  $: load(group, initial);

  $: selected = people.map((p) => encodeHashToBase64(p));

  function setEveryone(e: Event) {
    everyone = (e.target as HTMLInputElement).checked;
  }

  function setExternal(e: Event) {
    external = (e.target as HTMLTextAreaElement).value;
  }

  function setPeople(e: Event) {
    const value = (e.target as any).value as string[];
    people = value.map((k) => decodeHashFromBase64(k));
  }
</script>

<div class="people">
  {#if showMembers}
    <sl-switch checked={everyone} {disabled} on:sl-change={setEveryone}>
      Everyone in the group
    </sl-switch>
    {#if !everyone}
      <sl-select {label} multiple clearable hoist value={selected} {disabled} placeholder="Members of this group"
        on:sl-change={setPeople}>
        {#each members as m}
          <sl-option value={m.key}>{m.name}</sl-option>
        {/each}
      </sl-select>
    {/if}
  {/if}
  {#if !disabled || external.trim()}
    <sl-textarea label="People outside Moss (one per line: Name <contact>)" rows="2" value={external} {disabled}
      on:sl-input={setExternal}></sl-textarea>
  {/if}
</div>

<style>
  .people {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
</style>
