<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import '@shoelace-style/shoelace/dist/components/dialog/dialog.js';
  import '@shoelace-style/shoelace/dist/components/button/button.js';
  import type { Scope } from '../event/scope';

  export let open = false;
  export let action: 'edit' | 'delete' = 'edit';

  const dispatch = createEventDispatcher<{ choose: Scope; cancel: void }>();
  const choices: [Scope, string][] = [
    ['this', 'This event'],
    ['following', 'This and following events'],
    ['all', 'All events'],
  ];
  /** Set when a choice closes the dialog, so that closing does not also cancel. */
  let chosen = false;

  function choose(scope: Scope) {
    chosen = true;
    open = false;
    dispatch('choose', scope);
  }

  function afterHide(e: Event) {
    if (e.target !== e.currentTarget) return;
    if (!chosen) dispatch('cancel');
    chosen = false;
  }
</script>

<sl-dialog label={action === 'edit' ? 'Change a repeating event' : 'Delete a repeating event'} {open}
  on:sl-after-hide={afterHide}>
  <div class="choices">
    {#each choices as [scope, label]}
      <sl-button variant={action === 'delete' ? 'danger' : 'default'} outline on:click={() => choose(scope)}>{label}</sl-button>
    {/each}
  </div>
  <sl-button slot="footer" on:click={() => (open = false)}>Cancel</sl-button>
</sl-dialog>

<style>
  .choices {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
</style>
