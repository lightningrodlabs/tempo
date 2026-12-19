<!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import '@shoelace-style/shoelace/dist/components/dialog/dialog.js';
  import '@shoelace-style/shoelace/dist/components/button/button.js';

  export let open = false;
  export let action: 'edit' | 'delete' = 'edit';
  /** Whether the peer deleted the event, so there is nothing to save over. */
  export let deleted = false;

  type Choice = 'overwrite' | 'reload' | 'close';
  const dispatch = createEventDispatcher<{ choose: Choice; cancel: void }>();
  /** Set when a choice closes the dialog, so that closing does not also cancel. */
  let chosen = false;

  function choose(choice: Choice) {
    chosen = true;
    open = false;
    dispatch('choose', choice);
  }

  function afterHide(e: Event) {
    if (e.target !== e.currentTarget) return;
    if (!chosen) dispatch('cancel');
    chosen = false;
  }
</script>

<sl-dialog label={deleted ? 'Someone deleted this event' : 'Someone changed this event'} {open} on:sl-after-hide={afterHide}>
  {#if deleted}
    <p>Someone deleted this event while you edited it.</p>
  {:else}
    <p>Someone changed this event while you edited it.</p>
  {/if}
  <div class="choices">
    {#if deleted}
      <sl-button outline on:click={() => choose('close')}>Close the event</sl-button>
    {:else}
      <sl-button outline on:click={() => choose('reload')}>Discard mine and show theirs</sl-button>
      <sl-button variant={action === 'delete' ? 'danger' : 'default'} outline on:click={() => choose('overwrite')}>
        {action === 'delete' ? 'Delete it anyway' : 'Save mine over theirs'}
      </sl-button>
    {/if}
  </div>
  <sl-button slot="footer" on:click={() => (open = false)}>Cancel</sl-button>
</sl-dialog>

<style>
  p {
    margin: 0 0 12px;
  }
  .choices {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
</style>
