<script lang="ts">
  import { setContext } from 'svelte';
  import { Temporal } from 'temporal-polyfill';
  import type { WAL, WeaveClient } from '@theweave/api';
  import '@theweave/elements/dist/elements/weave-client-context.js';
  import type { CalendarStore } from '../store/calendar-store';
  import type { Item } from '../tempo/client';
  import { newEvent } from '../event/draft';
  import { eventWal } from '../moss/links';
  import { mossContext } from '../contexts';
  import EventDialog, { type EditorDraft } from './EventDialog.svelte';

  /** The Moss creatable "Event": the dialog for a new event, with no calendar behind it. */
  export let calendar: CalendarStore;
  export let weave: WeaveClient;
  /** Gives Moss the link to the new event. */
  export let resolve: (wal: WAL) => Promise<void>;
  export let reject: (error: any) => Promise<void>;
  export let cancel: () => Promise<void>;

  setContext(mossContext, true);

  let weaveContext: any;
  $: if (weaveContext) weaveContext.weaveClient = weave;

  const group = calendar.groups[0];
  const tz = calendar.viewerTz;
  const now = Temporal.Now.zonedDateTimeISO(tz).round({ smallestUnit: 'hour', roundingMode: 'ceil' });
  const draft: EditorDraft = {
    mode: 'new',
    groupId: group.meta.id,
    event: newEvent({ dateTime: now.toPlainDateTime().toString(), tz }),
  };

  /** Set once the event is saved, so the close that follows does not cancel. */
  let saved = false;

  async function onCreated(e: CustomEvent<Item>) {
    saved = true;
    try {
      await resolve(eventWal(await group.dnaHash(), e.detail.root));
    } catch (err) {
      await reject(err);
    }
  }

  function onClose() {
    if (!saved) cancel();
  }
</script>

<weave-client-context bind:this={weaveContext}>
  <EventDialog {calendar} {draft} eventOnly on:created={onCreated} on:close={onClose} />
</weave-client-context>
