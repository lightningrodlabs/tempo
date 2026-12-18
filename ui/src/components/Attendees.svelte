<script lang="ts">
  import { onMount } from 'svelte';
  import { decodeHashFromBase64, encodeHashToBase64, type AgentPubKey } from '@holochain/client';
  import type { GroupStore } from '../store/group-store';
  import type { Item } from '../tempo/client';
  import AnswerBar from './AnswerBar.svelte';
  import { rootsOf, statusOf, type Status } from '../event/response';

  export let group: GroupStore;
  export let item: Item;
  /** The occurrence key, for a repeating event. */
  export let occurrence: string | undefined;
  /** Answers wait while the record is still arriving. */
  export let disabled = false;

  const LABELS: Record<Status, string> = { accepted: 'Yes', maybe: 'Maybe', declined: 'No' };
  const me = group.client.myPubKey;
  const meKey = encodeHashToBase64(me);
  /** The answers to the series this one was split from count too. */
  const roots = rootsOf(item);
  const everyone = (() => {
    try {
      return !!JSON.parse(item.record.content).everyone;
    } catch {
      return false;
    }
  })();

  const creator = item.record.creator;
  let invitees: AgentPubKey[] = item.record.people;
  let names = new Map<string, string>();

  $: items = group.items;
  $: responses = [...$items.values()];
  $: isCreator = encodeHashToBase64(item.record.creator) === meKey;
  $: invited = !isCreator && (everyone || invitees.some((a) => encodeHashToBase64(a) === meKey));

  onMount(async () => {
    try {
      await Promise.all(roots.map((r) => group.loadResponses(decodeHashFromBase64(r))));
      if (everyone) invitees = await group.directory.members();
      const pairs = await Promise.all(
        [creator, ...invitees].map(async (a) => [encodeHashToBase64(a), (await group.directory.nickname(a)) ?? 'Unknown'] as const),
      );
      names = new Map(pairs);
    } catch (e) {
      console.warn('[Tempo] could not load the answers', e);
    }
  });

  /** The participants other than the organizer. */
  $: others = invitees.filter((a) => encodeHashToBase64(a) !== encodeHashToBase64(creator));

  const statusText = (agent: AgentPubKey) => {
    const s = statusOf(responses, roots, agent, occurrence);
    return s ? LABELS[s] : 'no answer';
  };
</script>

<div class="attendees">
  <div class="title">Participants{everyone ? ' (everyone in the group)' : ''}</div>
  {#if invited}
    <AnswerBar {group} {item} {occurrence} {disabled} />
  {/if}
  <ul>
    <li>
      <span>{names.get(encodeHashToBase64(creator)) ?? '…'}{encodeHashToBase64(creator) === meKey ? ' (you)' : ''}</span>
      <span class="status">Organizer</span>
    </li>
    {#each others as agent (encodeHashToBase64(agent))}
      <li>
        <span>{names.get(encodeHashToBase64(agent)) ?? '…'}{encodeHashToBase64(agent) === meKey ? ' (you)' : ''}</span>
        <span class="status">{statusText(agent)}</span>
      </li>
    {/each}
  </ul>
</div>

<style>
  .attendees {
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
  li {
    display: flex;
    justify-content: space-between;
  }
  .status {
    color: #555;
  }
</style>
