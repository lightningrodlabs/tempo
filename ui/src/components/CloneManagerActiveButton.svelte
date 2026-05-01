<script lang="ts">
  import { isWeaveContext } from '@theweave/api';
  import { getContext } from 'svelte';
  import { CloneManagerStore } from '../stores/clone-manager-store';
  import CloneManagerShareDialog from './CloneManagerShareDialog.svelte';
  import CloneManagerDialog from './CloneManagerDialog.svelte';
  import SvgIcon from './SvgIcon.svelte';
  import { cloneManagerStoreContext } from '../contexts';

  const { getStore }: any = getContext(cloneManagerStoreContext);
  const cloneManagerStore: CloneManagerStore = getStore();
  let weaveGroupName: string | undefined;
  let cloneManagerDialog: any;
  let cloneManagerShareDialog: any;

  $: activeCellInfoNormalized = cloneManagerStore.activeCellInfoNormalized;

  const loadWeaveGroupName = async () => {
    if (!cloneManagerStore.weaveClient) return;
    const renderInfo = cloneManagerStore.weaveClient.renderInfo as any;
    if (!renderInfo?.appletHash) return;
    try {
      const appletInfo = await cloneManagerStore.weaveClient.appletInfo(renderInfo.appletHash);
      if (!appletInfo) return;
      const groupProfile = await cloneManagerStore.weaveClient.groupProfile(appletInfo.groupsHashes[0]);
      weaveGroupName = groupProfile?.name;
    } catch (e) {
      console.error('Failed to load weave group name', e);
    }
  };

  loadWeaveGroupName();
</script>

{#if isWeaveContext()}
  <div
    on:keypress={() => cloneManagerShareDialog.open()}
    on:click={() => cloneManagerShareDialog.open()}
    role="button"
    tabindex="0"
    style="cursor: pointer; background-color:  #164B9A; padding: 3px 5px; border-radius: 10px;"
  >
    <div style="display: flex; align-items: center">
      <div style="margin-right: 10px; font-weight: bold; color: #fff">
        {weaveGroupName ?? ''}
      </div>
      <SvgIcon icon="network" size="20px" color="#fff" />
    </div>
  </div>
{:else}
  <div
    on:keypress={() => cloneManagerDialog.open()}
    on:click={() => cloneManagerDialog.open()}
    role="button"
    tabindex="0"
    style="cursor: pointer; background-color: #164B9A; padding: 3px 5px; border-radius: 10px;"
  >
    <div style="display: flex; align-items: center">
      <div style="margin-right: 10px; font-weight: bold; color: #fff">
        {$activeCellInfoNormalized?.displayName ?? ''}
      </div>
      <SvgIcon icon="network" size="20px" color="#fff" />
    </div>
  </div>
{/if}

{#if isWeaveContext()}
  <CloneManagerShareDialog bind:this={cloneManagerShareDialog} cell={$activeCellInfoNormalized} name={weaveGroupName} />
{:else}
  <CloneManagerDialog bind:this={cloneManagerDialog} />
{/if}
