<script lang="ts">
  import { onMount, setContext } from 'svelte';
  import { get } from 'svelte/store';
  import { AppWebsocket, isTauriHolochain, type AppClient } from '@holochain/client';
  import { WeaveClient, isWeaveContext, initializeHotReload } from '@theweave/api';
  import '@holochain-open-dev/profiles/dist/elements/profiles-context.js';
  import '@holochain-open-dev/profiles/dist/elements/profile-prompt.js';
  import '@holochain-open-dev/profiles/dist/elements/create-profile.js';
  import '@shoelace-style/shoelace/dist/themes/light.css';
  import type { ProfilesStore } from '@holochain-open-dev/profiles';
  import Calendar from './Calendar.svelte';
  import NetworkOnboarding from './components/NetworkOnboarding.svelte';
  import CloneManagerActiveButton from './components/CloneManagerActiveButton.svelte';
  import { CloneManagerStore, TempoStore } from './stores/clone-manager-store';
  import { clearDefaultProfile } from './defaultProfile';
  import { clientContext, cloneManagerStoreContext, storeContext } from './contexts';

  let client: AppClient | undefined = undefined;
  let weaveClient: WeaveClient | undefined = undefined;
  let cloneManagerStore: CloneManagerStore | undefined = undefined;
  let activeTempoStore: TempoStore | undefined = undefined;
  let profilesStore: ProfilesStore | undefined = undefined;
  let mode: 'connecting' | 'tauri' | 'weave' | 'browser' | 'error' = 'connecting';
  let appPhase: 'loading' | 'onboarding' | 'ready' = 'loading';
  let errorMessage: string = '';

  setContext(clientContext, { getClient: () => client });
  setContext(cloneManagerStoreContext, { getStore: () => cloneManagerStore });
  setContext(storeContext, { getStore: () => activeTempoStore });

  onMount(async () => {
    try {
      if (import.meta.env.DEV && !(window as any).__HC_LAUNCHER_ENV__ && !isTauriHolochain() && !isWeaveContext()) {
        try { await initializeHotReload(); } catch { /* not in weave dev */ }
      }

      if (isWeaveContext()) {
        weaveClient = await WeaveClient.connect();
        if (
          weaveClient.renderInfo.type === 'applet-view' &&
          weaveClient.renderInfo.view.type === 'main'
        ) {
          client = weaveClient.renderInfo.appletClient;
          mode = 'weave';
        } else {
          throw new Error(`Unsupported Weave render context: ${weaveClient.renderInfo.type}`);
        }
      } else if ((window as any).__HC_LAUNCHER_ENV__ || isTauriHolochain()) {
        client = await AppWebsocket.connect();
        mode = 'tauri';
      } else {
        client = await AppWebsocket.connect();
        mode = 'browser';
      }

      cloneManagerStore = new CloneManagerStore(client, weaveClient);

      // Outside Weave: if no clone cells, prompt the user to create or join a network.
      if (!isWeaveContext()) {
        const hasClones = await cloneManagerStore.hasClones();
        if (!hasClones) {
          clearDefaultProfile();
          localStorage.removeItem('activeDnaHash');
          appPhase = 'onboarding';
          return;
        }
      }

      await cloneManagerStore.bootstrap();
      await loadActive();
      appPhase = 'ready';
    } catch (e: any) {
      console.error('[Tempo] Failed to connect:', e);
      errorMessage = e?.message ?? String(e);
      mode = 'error';
    }
  });

  async function loadActive() {
    if (!cloneManagerStore) return;
    await cloneManagerStore.activeCellInfoNormalized.load();
    await cloneManagerStore.activeStore.load();
    activeTempoStore = get(cloneManagerStore.activeStore);
    profilesStore = activeTempoStore?.profilesStore;
    console.log('[Tempo] mode:', mode, 'activeTempoStore:', !!activeTempoStore, 'profilesStore:', !!profilesStore);
  }

  async function onOnboardingComplete() {
    try {
      await loadActive();
    } catch (err) {
      console.error('[Tempo] Error completing onboarding:', err);
    }
    appPhase = 'ready';
  }
</script>

{#if mode === 'error'}
  <div class="error-screen">Failed to connect: {errorMessage}</div>
{:else if appPhase === 'onboarding' && cloneManagerStore}
  <NetworkOnboarding cloneManagerStore={cloneManagerStore} on:complete={onOnboardingComplete} />
{:else if appPhase === 'ready' && profilesStore}
  <profiles-context store={profilesStore}>
    <header class="app-header">
      <div class="brand">
        <img src="/tempo-icon.svg" alt="Tempo" class="logo" />
        <h1>Tempo</h1>
      </div>
      <div class="header-right">
        <CloneManagerActiveButton />
      </div>
    </header>

    <profile-prompt>
      <div slot="hero" class="profile-hero">
        <h2>Welcome to Tempo</h2>
        <p>Create a profile to get started.</p>
      </div>
      <div class="calendar-container">
        {#if activeTempoStore}
          {#key activeTempoStore}
            <Calendar calendar={activeTempoStore.calendar} />
          {/key}
        {/if}
      </div>
    </profile-prompt>
  </profiles-context>
{:else}
  <div class="loading-screen">Loading…</div>
{/if}

<style>
  :global(html), :global(body), :global(#app) {
    height: 100%;
  }
  .app-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 20px;
    background: #2a1f1a;
    color: #f0e8df;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .logo {
    width: 36px;
    height: 36px;
  }
  .app-header h1 {
    margin: 0;
    font-size: 20px;
    font-weight: 600;
  }
  .header-right {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .calendar-container {
    height: calc(100vh - 56px);
    padding: 16px;
    box-sizing: border-box;
  }
  .profile-hero {
    text-align: center;
    padding: 24px 16px 0;
  }
  .profile-hero h2 {
    margin: 0 0 8px;
  }
  .error-screen,
  .loading-screen {
    padding: 40px;
    text-align: center;
    font-size: 18px;
  }
  .error-screen {
    color: #b00020;
  }
</style>
