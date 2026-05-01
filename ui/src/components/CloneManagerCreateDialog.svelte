<script lang="ts">
  import '@shoelace-style/shoelace/dist/components/dialog/dialog.js';
  import '@shoelace-style/shoelace/dist/components/button/button.js';
  import '@shoelace-style/shoelace/dist/components/input/input.js';
  import '@shoelace-style/shoelace/dist/components/checkbox/checkbox.js';
  import SvgIcon from './SvgIcon.svelte';
  import { loadDefaultProfile } from '../defaultProfile';

  let saving = false;
  let dialog: any;
  let name: string = '';
  let useDefaultProfile = true;
  let error: any;

  $: hasDefaultProfile = loadDefaultProfile() !== null;

  function onNameInput(e: Event) {
    name = (e.target as HTMLInputElement).value;
  }
  function onUseDefaultChange(e: Event) {
    useDefaultProfile = (e.target as HTMLInputElement).checked;
  }

  export let handleSave: (name: string, useDefaultProfile: boolean) => Promise<void>;
  export const open = () => { dialog.show(); };

  const close = () => {
    name = '';
    error = undefined;
    dialog.hide();
  };

  const create = async () => {
    saving = true;
    try {
      await handleSave(name, useDefaultProfile && hasDefaultProfile);
      close();
    } catch (e) {
      error = e;
    }
    saving = false;
  };

  $: valuesValid = name.length > 0;

  function onInitialFocus(e: Event) {
    e.preventDefault();
  }
  function onRequestClose(event: any) {
    if (event.detail.source === 'overlay') event.preventDefault();
  }
  function onHide(e: Event) {
    e.preventDefault();
    close();
  }
</script>

<sl-dialog bind:this={dialog} label="New Network"
  on:sl-initial-focus={onInitialFocus}
  on:sl-request-close={onRequestClose}
  on:sl-hide={onHide}
>
  <div class="board-editor">
    <div class="edit-title setting">
      <div class="title-text">Title</div>
      <sl-input class="textarea" maxlength="60" value={name} on:input={onNameInput}></sl-input>
    </div>

    {#if hasDefaultProfile}
      <sl-checkbox checked={useDefaultProfile} on:sl-change={onUseDefaultChange} style="margin-bottom: 10px;">
        Use default profile
      </sl-checkbox>
    {/if}

    <div class="controls">
      <sl-button on:click={close} class="board-control">Cancel</sl-button>
      <sl-button class="board-control"
        variant="primary"
        disabled={!valuesValid || saving}
        style="margin-left:10px; width:70px;" on:click={create}
      >
        {#if saving}
          <div class="spinning"><SvgIcon icon="faSpinner" /></div>
        {:else}
          Save
        {/if}
      </sl-button>
    </div>
    {#if error}
      <div style="margin-top: 10px">Error: {error}</div>
    {/if}
  </div>
</sl-dialog>

<style>
  .board-editor { display: flex; flex-direction: column; }
  .textarea { width: 100%; padding: 5px; }
  .setting {
    background-color: white;
    margin-bottom: 15px;
    box-shadow: 0px 2px 3px rgba(35, 32, 74, 0.15);
    color: #23204A;
    border-radius: 5px;
    display: flex;
    flex-direction: column;
    padding: 10px;
  }
  .controls { display: flex; justify-content: flex-end; padding-top: 10px; }
  .board-control { margin-right: 10px; }
  .title-text { font-weight: bold; font-size: 18px; margin-bottom: 10px; color: rgba(86, 94, 109, 1.0); }
  .spinning { animation: spin 1s linear infinite; display: inline-block; }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
