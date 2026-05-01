<script lang="ts">
  import { getContext } from 'svelte';
  import '@shoelace-style/shoelace/dist/components/dialog/dialog.js';
  import SvgIcon from './SvgIcon.svelte';
  import { type CellInfoNormalized, CloneManagerStore } from '../stores/clone-manager-store';
  import { CellType, type CellId } from '@holochain/client';
  import { hashEqual } from '../utils';
  import { type DnaJoiningInfo } from '../dnaJoiningInfo';
  import { get } from 'svelte/store';
  import CloneManagerCreateDialog from './CloneManagerCreateDialog.svelte';
  import CloneManagerShareDialog from './CloneManagerShareDialog.svelte';
  import CloneManagerJoinDialog from './CloneManagerJoinDialog.svelte';
  import { loadDefaultProfile } from '../defaultProfile';
  import { cloneManagerStoreContext } from '../contexts';

  let dialog: any;
  let newCloneDialog: any;
  let shareCloneDialog: any;
  let joinCloneDialog: any;
  let shareInstance: CellInfoNormalized | undefined;
  export const open = () => { dialog.show(); };

  let instances: CellInfoNormalized[] = [];
  let loading = true;
  let error: any;

  const { getStore }: any = getContext(cloneManagerStoreContext);
  const cloneManagerStore: CloneManagerStore = getStore();

  async function listInstances() {
    loading = true;
    try {
      instances = await cloneManagerStore.list();
    } catch (e) {
      error = e;
    }
    loading = false;
  }

  const activate = async (cellId: CellId) => {
    dialog.hide();
    cloneManagerStore.activate(cellId);
    await cloneManagerStore.activeCellInfoNormalized.load();
    await cloneManagerStore.activeStore.load();
  };
  const disable = async (cellId: CellId) => {
    await cloneManagerStore.disable(cellId);
    listInstances();
  };
  const enable = async (cellId: CellId) => {
    await cloneManagerStore.enable(cellId);
    listInstances();
  };
  const create = async (name: string, useDefaultProfile: boolean) => {
    dialog.hide();
    const cloneCell = await cloneManagerStore.create(name);
    cloneManagerStore.activate(cloneCell.cell_id);
    await cloneManagerStore.activeCellInfoNormalized.load();
    await cloneManagerStore.activeStore.load();
    if (useDefaultProfile) await applyDefaultProfile();
  };
  const share = (instance: CellInfoNormalized) => {
    shareInstance = instance;
    shareCloneDialog.open();
  };
  const join = async (joiningCode: DnaJoiningInfo, useDefaultProfile: boolean) => {
    dialog.hide();
    const cloneCell = await cloneManagerStore.join(joiningCode.name, joiningCode.networkSeed);
    cloneManagerStore.activate(cloneCell.cell_id);
    await cloneManagerStore.activeCellInfoNormalized.load();
    await cloneManagerStore.activeStore.load();
    if (useDefaultProfile) await applyDefaultProfile();
  };

  async function applyDefaultProfile() {
    const dp = loadDefaultProfile();
    if (!dp) return;
    const store = get(cloneManagerStore.activeStore);
    if (!store) return;
    try {
      await store.profilesStore.client.createProfile({ nickname: dp.nickname, fields: {} });
    } catch (e) {
      console.error('Failed to apply default profile:', e);
    }
  }

  const isInstanceActive = (instance: CellInfoNormalized) =>
    hashEqual(get(cloneManagerStore.activeDnaHash), instance.cellId[0]);

  listInstances();
</script>

<sl-dialog label="Networks" bind:this={dialog} width={1000}>
  <div style="display:flex;flex-direction:column">
    {#if loading}
      <div class="spinning" style="display:inline-block"><SvgIcon icon="faSpinner" color="black" /></div>
    {:else if instances && instances.length > 0}
      {#each instances as instance}
        <div style="display: flex; justify-content: space-between; align-items: center;" class={isInstanceActive(instance) ? 'instance-active' : 'instance-inactive'}>
          <div class={isInstanceActive(instance) ? 'instance-active-name' : ''}>
            {instance.displayName}
          </div>
          <div class="button-container">
            {#if isInstanceActive(instance)}
              <div style="width: 30px; height: 30px; margin-left: 10px"></div>
            {:else if instance.cellInfo.type === CellType.Provisioned || (instance.cellInfo.type === CellType.Cloned && instance.cellInfo.value.enabled)}
              <div class="details-button" title="Switch to this Network" on:click={() => activate(instance.cellId)} on:keydown={() => activate(instance.cellId)} role="button" tabindex="0">
                <SvgIcon icon="faToggleOff" size="16px" />
              </div>
            {/if}

            <div class="details-button" title="Share Joining Code" on:click={() => share(instance)} on:keydown={() => share(instance)} role="button" tabindex="0">
              <SvgIcon icon="faShare" size="16px" />
            </div>

            {#if !isInstanceActive(instance) && instance.cellInfo.type === CellType.Cloned && instance.cellInfo.value.enabled}
              <div class="details-button" title="Disable Network" on:click={() => disable(instance.cellId)} on:keydown={() => disable(instance.cellId)} role="button" tabindex="0">
                <SvgIcon icon="faStopCircle" size="16px" />
              </div>
            {:else if instance.cellInfo.type === CellType.Cloned && instance.cellInfo.value.enabled === false}
              <div class="details-button" title="Enable Network" on:click={() => enable(instance.cellId)} on:keydown={() => enable(instance.cellId)} role="button" tabindex="0">
                <SvgIcon icon="faPlayCircle" size="16px" />
              </div>
            {:else}
              <div style="width: 30px; height: 30px; margin-left: 10px;"></div>
            {/if}
          </div>
        </div>
      {/each}
    {:else if error}
      Error: {error}
    {/if}

    <div style="margin-top: 20px; width: 100%; display: flex; justify-content: space-between; align-items: center;">
      <div class="new-clone" on:click={() => newCloneDialog.open()} on:keydown={() => newCloneDialog.open()} title="New Network" role="button" tabindex="0">
        <SvgIcon color="white" size="25px" icon="faSquarePlus" style="margin-left: 15px;" /><span>New Network</span>
      </div>
      <div class="new-clone" on:click={() => joinCloneDialog.open()} on:keydown={() => joinCloneDialog.open()} title="Join Network" role="button" tabindex="0">
        <SvgIcon color="white" size="25px" icon="personMail" style="margin-left: 15px;" /><span>Join Network</span>
      </div>
    </div>
  </div>
</sl-dialog>

<CloneManagerCreateDialog bind:this={newCloneDialog} handleSave={create} />
<CloneManagerShareDialog bind:this={shareCloneDialog} cell={shareInstance} on:close={() => { shareInstance = undefined; }} />
<CloneManagerJoinDialog bind:this={joinCloneDialog} handleJoin={join} />

<style>
  .new-clone {
    box-sizing: border-box;
    height: 50px;
    background: rgba(24, 55, 122, 1.0);
    border: 1px solid #4A559D;
    color: #fff;
    display: flex;
    align-items: center;
    border-radius: 5px;
    font-size: 16px;
    font-weight: bold;
    padding: 15px 0;
    cursor: pointer;
  }
  .new-clone:hover { background: rgb(10, 25, 57); }
  .new-clone span { color: #fff; padding: 0 15px; }
  .instance-active { background-color: #164B9A; border-radius: 5px; padding: 4px 8px; font-weight: bold; }
  .instance-inactive { border-radius: 5px; padding: 4px 8px; font-weight: bold; }
  .instance-active-name { color: #fff; }
  .button-container { display: flex; align-items: center; }
  .details-button {
    cursor: pointer;
    border-radius: 5px;
    padding: 2px;
    width: 30px;
    height: 30px;
    display: flex;
    justify-content: center;
    align-items: center;
    margin-left: 10px;
    background: #FFFFFF;
    border: 1px solid rgba(35, 32, 74, 0.1);
  }
  .details-button:hover { background-color: rgb(240, 249, 244); }
  .spinning { animation: spin 1s linear infinite; display: inline-block; }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
