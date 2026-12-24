<script lang="ts">
  import { onDestroy, onMount, setContext } from 'svelte';
  import { get } from 'svelte/store';
  import { AppWebsocket, isTauriHolochain, type AppClient } from '@holochain/client';
  import { WeaveClient, isWeaveContext, initializeHotReload, type WAL } from '@theweave/api';
  import '@theweave/elements/dist/elements/weave-client-context.js';
  import { parseLink, type Link } from './moss/links';
  import { linkGroup } from './moss/open';
  import '@holochain-open-dev/profiles/dist/elements/profiles-context.js';
  import '@holochain-open-dev/profiles/dist/elements/profile-prompt.js';
  import '@holochain-open-dev/profiles/dist/elements/create-profile.js';
  import '@shoelace-style/shoelace/dist/themes/light.css';
  // Applies under the `sl-theme-dark` class, which theme.ts sets when Moss is drawn dark.
  import '@shoelace-style/shoelace/dist/themes/dark.css';
  import { applyHints } from './theme';
  import { ProfilesStore } from '@holochain-open-dev/profiles';
  import { CalendarStore } from './store/calendar-store';
  import { GroupStore } from './store/group-store';
  import { TempoClient } from './tempo/client';
  import { groupsFromRenderInfo } from './moss';
  import type { Statuses } from './store/presence';
  import { appletServices } from './we';
  import { ROLE_NAME } from './types';
  import Calendar from './Calendar.svelte';
  import NewEventView from './components/NewEventView.svelte';
  import NetworkOnboarding from './components/NetworkOnboarding.svelte';
  import CloneManagerActiveButton from './components/CloneManagerActiveButton.svelte';
  import { CloneManagerStore, TempoStore, directoryOf } from './stores/clone-manager-store';
  import { clearDefaultProfile } from './defaultProfile';
  import { Notifier } from './notify/notifier';
  import { SentLog } from './notify/sent';
  import { Settings } from './settings';
  import { BusySync } from './busy/sync';
  import { runAsOwner } from './windows';
  import { encodeHashToBase64 } from '@holochain/client';
  import { clientContext, cloneManagerStoreContext, storeContext } from './contexts';

  let client: AppClient | undefined = undefined;
  let weaveClient: WeaveClient | undefined = undefined;
  let cloneManagerStore: CloneManagerStore | undefined = undefined;
  let activeTempoStore: TempoStore | undefined = undefined;
  let profilesStore: ProfilesStore | undefined = undefined;
  let mode: 'connecting' | 'tauri' | 'weave' | 'browser' | 'error' = 'connecting';
  let appPhase: 'loading' | 'onboarding' | 'ready' = 'loading';
  let errorMessage: string = '';
  /** Stops the notifier. Moss notifications work only in the frame of one group. */
  let stopNotifier: (() => void) | undefined;
  /** The last peer status Moss reported. */
  let peerStatus: Statuses | undefined;
  let stopPresence: (() => void) | undefined;
  let stopHints: (() => void) | undefined;
  /** The device settings, shared by the CalendarStore and BusySync. */
  let settings: Settings | undefined;
  /** Stops the busy copy of the cross-group view. */
  let stopBusy: (() => void) | undefined;
  /** Stops following the settings of this person's other windows. */
  let stopWindows: (() => void)[] = [];
  onDestroy(() => {
    for (const stop of stopWindows) stop();
    stopBusy?.();
    stopNotifier?.();
    stopPresence?.();
    stopHints?.();
  });

  /** In Moss: the calendar of this group, or of all groups in the cross-group view. */
  let mossCalendar: CalendarStore | undefined = undefined;
  /** In Moss: the link that Moss opened Tempo with, and the group of an event link. */
  let openLink: Link | undefined;
  let openGroup: string | undefined;
  /** In Moss: the creatable view, which shows only the dialog for a new event. */
  let creatable: { resolve: (wal: WAL) => Promise<void>; reject: (error: any) => Promise<void>; cancel: () => Promise<void> } | undefined;
  /** Provides the weave client to the Moss elements in the calendar. */
  let weaveContext: any;
  $: if (weaveContext && weaveClient) weaveContext.weaveClient = weaveClient;

  setContext(clientContext, { getClient: () => client });
  setContext(cloneManagerStoreContext, { getStore: () => cloneManagerStore });
  setContext(storeContext, { getStore: () => activeTempoStore });

  onMount(async () => {
    try {
      if (import.meta.env.DEV && !(window as any).__HC_LAUNCHER_ENV__ && !isTauriHolochain() && !isWeaveContext()) {
        try { await initializeHotReload(); } catch { /* not in weave dev */ }
      }

      if (isWeaveContext()) {
        weaveClient = await WeaveClient.connect(appletServices);
        // The tool follows the Moss theme, and each change of it.
        applyHints(document.documentElement, weaveClient.getUiHints());
        stopHints = weaveClient.onUiHintsChange((hints) => applyHints(document.documentElement, hints));
        const info = weaveClient.renderInfo;
        const view = info.type === 'applet-view' ? info.view : undefined;
        if (view?.type === 'creatable') {
          if (view.name !== 'Event') throw new Error(`Unsupported creatable: ${view.name}`);
          creatable = { resolve: view.resolve, reject: view.reject, cancel: view.cancel };
        }
        const wal: WAL | undefined = view?.type === 'creatable' ? undefined : view?.wal;
        // Moss gives each Tool instance its own cell; Tempo uses only the provisioned one.
        if (info.type === 'applet-view') {
          stopPresence = weaveClient.onPeerStatusUpdate((s) => (peerStatus = s as Statuses));
        }
        const groups = await groupsFromRenderInfo(weaveClient);
        const viewerTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
        settings = new Settings(localStorage);
        mossCalendar = new CalendarStore(
          groups.map(
            (g) =>
              new GroupStore(
                g.meta,
                new TempoClient(g.client, { role_name: ROLE_NAME }),
                directoryOf(g.profiles, () => peerStatus),
              ),
          ),
          viewerTz,
          settings,
        );
        // This person's other Tempo windows of the same kind: the filter follows. Writes reach every
        // window as a Saved signal of the node.
        const me = encodeHashToBase64(mossCalendar.groups[0].client.myPubKey);
        stopWindows.push(settings.watchOtherWindows(window));
        openLink = wal ? parseLink(wal) : undefined;
        if (openLink?.kind === 'event') openGroup = (await linkGroup(mossCalendar.groups, wal?.hrl[0]))?.meta.id;
        if (info.type !== 'applet-view' && mossCalendar.groups.length > 1) {
          // One window writes the busy copy, though several can show the merged view.
          const calendar = mossCalendar;
          const shared = settings;
          stopBusy = runAsOwner(`tempo:busy:${me}`, () => new BusySync(calendar.groups, shared).start());
        }
        if (info.type === 'applet-view' && !creatable) {
          if (view?.type === 'main') {
            const weave = weaveClient;
            const notifier = new Notifier(
              mossCalendar.groups[0],
              (n) => weave.notifyFrame(n),
              new SentLog(localStorage, groups[0].meta.id),
            );
            // One window sends the reminders of a group, though its calendar can be open in several.
            stopNotifier = runAsOwner(`tempo:notify:${groups[0].meta.id}:${me}`, () => notifier.start());
          }
          profilesStore = new ProfilesStore(groups[0].profiles, {
            avatarMode: 'avatar-optional',
            minNicknameLength: 3,
            additionalFields: [],
          });
        }
        mode = 'weave';
        appPhase = 'ready';
        return;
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
{:else if mode === 'weave' && mossCalendar && creatable && weaveClient}
  <NewEventView calendar={mossCalendar} weave={weaveClient} {...creatable} />
{:else if mode === 'weave' && mossCalendar && !profilesStore}
  <div class="calendar-container moss">
    <weave-client-context bind:this={weaveContext}>
      <Calendar calendar={mossCalendar} weave={weaveClient} open={openLink} {openGroup} />
    </weave-client-context>
  </div>
{:else if mode === 'weave' && mossCalendar && profilesStore}
  <profiles-context store={profilesStore}>
    <profile-prompt>
      <div slot="hero" class="profile-hero">
        <h2>Welcome to Tempo</h2>
        <p>Create a profile to get started.</p>
      </div>
      <div class="calendar-container moss">
        <weave-client-context bind:this={weaveContext}>
          <Calendar calendar={mossCalendar} weave={weaveClient} open={openLink} {openGroup} />
        </weave-client-context>
      </div>
    </profile-prompt>
  </profiles-context>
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
    overflow: hidden;
    padding: 16px;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
  }
  .calendar-container.moss {
    height: 100vh;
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
    color: var(--sl-color-danger-600, #b00020);
  }
</style>
