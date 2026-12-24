<script lang="ts">
  import { onMount } from 'svelte';
  import { decodeHashFromBase64, encodeHashToBase64 } from '@holochain/client';
  import '@shoelace-style/shoelace/dist/components/button/button.js';
  import '@shoelace-style/shoelace/dist/components/button-group/button-group.js';
  import '@shoelace-style/shoelace/dist/components/checkbox/checkbox.js';
  import type { GroupStore } from '../store/group-store';
  import type { Item } from '../tempo/client';
  import { rootsOf, statusOf, type Status } from '../event/response';

  export let group: GroupStore;
  export let item: Item;
  /** The occurrence key, for a repeating event. */
  export let occurrence: string | undefined = undefined;
  /** Answers wait while the record is still arriving. */
  export let disabled = false;

  const LABELS: Record<Status, string> = { accepted: 'Yes', maybe: 'Maybe', declined: 'No' };
  const CHOICES: Status[] = ['accepted', 'maybe', 'declined'];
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

  let onlyThis = false;
  let busy = false;
  let error = '';

  $: items = group.items;
  $: responses = [...$items.values()];
  $: isCreator = encodeHashToBase64(item.record.creator) === meKey;
  $: invited = !isCreator && (everyone || item.record.people.some((a) => encodeHashToBase64(a) === meKey));
  $: mine = statusOf(responses, roots, me, occurrence);

  onMount(async () => {
    try {
      await Promise.all(roots.map((r) => group.loadResponses(decodeHashFromBase64(r))));
    } catch (e) {
      console.warn('[Tempo] could not load the answers', e);
    }
  });

  async function answer(status: Status) {
    busy = true;
    error = '';
    try {
      await group.respond(item, status, onlyThis ? occurrence : undefined);
    } catch (e: any) {
      error = e?.message ?? String(e);
    }
    busy = false;
  }
</script>

{#if invited}
  <div class="answer">
    <span>Your answer</span>
    <sl-button-group>
      {#each CHOICES as s}
        <sl-button size="small" variant={mine === s ? 'primary' : 'default'} disabled={busy || disabled}
          on:click={() => answer(s)}>{LABELS[s]}</sl-button>
      {/each}
    </sl-button-group>
    {#if occurrence}
      <sl-checkbox size="small" checked={onlyThis} on:sl-change={() => (onlyThis = !onlyThis)}>Only this occurrence</sl-checkbox>
    {/if}
  </div>
  {#if error}<div class="error">{error}</div>{/if}
{/if}

<style>
  .answer {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .error {
    color: var(--sl-color-danger-600, #b00020);
  }
</style>
