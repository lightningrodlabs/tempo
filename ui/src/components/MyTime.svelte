<script lang="ts">
  import { createEventDispatcher, onDestroy, onMount } from 'svelte';
  import { derived } from 'svelte/store';
  import { encodeHashToBase64 } from '@holochain/client';
  import { Temporal } from 'temporal-polyfill';
  import '@shoelace-style/shoelace/dist/components/dialog/dialog.js';
  import '@shoelace-style/shoelace/dist/components/button/button.js';
  import '@shoelace-style/shoelace/dist/components/checkbox/checkbox.js';
  import '@shoelace-style/shoelace/dist/components/input/input.js';
  import '@shoelace-style/shoelace/dist/components/switch/switch.js';
  import type { CalendarStore } from '../store/calendar-store';
  import type { EditorDraft } from './EventDialog.svelte';
  import type { Item } from '../tempo/client';
  import { newEvent } from '../event/draft';
  import { whenText, yourTime } from '../event/time';
  import { parseBlock, newBlock, WORKING_HOURS, levelOf, type BlockContent } from '../busy/model';
  import { eventFrom, saveBlock } from '../busy/save';
  import { hoursFrom, planHours, validHours, type Stored, type WeekHours } from '../busy/hours';

  export let calendar: CalendarStore;

  const dispatch = createEventDispatcher<{ close: void; open: EditorDraft }>();
  const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const LEVELS: Record<string, string> = { absolute: 'Not available', tentative: 'Not available', 'prefer-not': 'Prefer not' };

  const groups = calendar.groups;
  const homeId = calendar.settings.homeGroup(groups.map((g) => g.meta.id));
  const home = calendar.group(homeId)!;

  interface Mine { groupId: string; groupName: string; item: Item; block: BlockContent }

  const mine = derived(
    groups.map((g) => g.items),
    (maps) =>
      maps.flatMap((m, i) =>
        [...m.values()]
          .filter((item) => !item.deleted && item.record.kind === 'block' && encodeHashToBase64(item.record.creator) === encodeHashToBase64(groups[i].client.myPubKey))
          .flatMap((item) => {
            const block = parseBlock(item.record.content);
            return block ? [{ groupId: groups[i].meta.id, groupName: groups[i].meta.name, item, block }] : [];
          }),
      ),
  );

  $: stored = $mine.filter((m) => m.groupId === homeId && m.block.category === WORKING_HOURS).map((m): Stored => ({ item: m.item, block: m.block }));
  $: blocks = $mine
    .filter((m) => m.block.category !== WORKING_HOURS)
    .sort((a, b) => a.block.start.localeCompare(b.block.start));

  let week: WeekHours = hoursFrom([]);
  let dirty = false;
  $: if (!dirty) week = hoursFrom(stored);
  $: valid = validHours(week);

  let busyNow = false;
  let error = '';
  let dialog: any;

  const stops = groups.map((g) => g.watch(() => [`block.${encodeHashToBase64(g.client.myPubKey)}`]));
  onDestroy(() => stops.forEach((stop) => stop()));
  onMount(() => {
    dialog.show();
  });

  function setDay(i: number, patch: Partial<WeekHours[number]>) {
    dirty = true;
    week = week.map((d, j) => (j === i ? { ...d, ...patch } : d));
  }
  const dayOfEvent = (e: Event) => Number((e.currentTarget as HTMLElement).dataset.i);
  const groupOfEvent = (e: Event) => (e.currentTarget as HTMLElement).dataset.id!;
  function onOn(e: Event) {
    setDay(dayOfEvent(e), { on: (e.target as HTMLInputElement).checked });
  }
  function onStart(e: Event) {
    setDay(dayOfEvent(e), { start: (e.target as HTMLInputElement).value });
  }
  function onEnd(e: Event) {
    setDay(dayOfEvent(e), { end: (e.target as HTMLInputElement).value });
  }

  async function saveHours() {
    if (!valid || busyNow) return;
    busyNow = true;
    error = '';
    try {
      const plan = planHours(week, calendar.viewerTz, stored);
      await home.batch(async () => {
        for (const content of plan.create) await saveBlock(home, content);
        for (const u of plan.update) await saveBlock(home, u.content, u.item);
        for (const item of plan.remove) await home.deleteEvent(item);
      });
      dirty = false;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busyNow = false;
    }
  }

  function whenOf(block: BlockContent): string {
    const e = eventFrom(block, calendar.viewerTz);
    return yourTime(e, calendar.viewerTz) ?? whenText(e);
  }

  function openBlock(m: Mine) {
    dispatch('open', { mode: 'block', groupId: m.groupId, item: m.item, block: m.block });
  }
  function addBlock() {
    const next = Temporal.Now.zonedDateTimeISO(calendar.viewerTz).round({ smallestUnit: 'hour', roundingMode: 'ceil' });
    const event = newEvent({ dateTime: next.toPlainDateTime().toString(), tz: calendar.viewerTz });
    dispatch('open', { mode: 'block', block: newBlock(event) });
  }

  function onShare(e: Event) {
    const id = groupOfEvent(e);
    const s = calendar.settings.busy(id);
    calendar.settings.setBusy(id, { ...s, share: (e.target as HTMLInputElement).checked });
    shown = shown;
  }
  function onShowGroup(e: Event) {
    const id = groupOfEvent(e);
    const s = calendar.settings.busy(id);
    calendar.settings.setBusy(id, { ...s, showGroup: (e.target as HTMLInputElement).checked });
    shown = shown;
  }
  let shown = 0;

  function onRequestClose(e: Event) {
    // Only the dialog itself closes it, not the Shoelace controls inside.
    if (e.target !== dialog) e.stopPropagation();
  }
  function afterHide(e: Event) {
    if (e.target === dialog) dispatch('close');
  }
</script>

<sl-dialog bind:this={dialog} class="my-time" label="My time" style="--width: 40rem" on:sl-request-close={onRequestClose} on:sl-after-hide={afterHide}>
  <section>
    <h3>Working hours</h3>
    {#each week as day, i}
      <div class="day">
        <sl-checkbox checked={day.on} data-i={i} on:sl-change={onOn}>{DAY_NAMES[i]}</sl-checkbox>
        <sl-input type="time" size="small" value={day.start} disabled={!day.on} data-i={i} on:sl-input={onStart}></sl-input>
        <sl-input type="time" size="small" value={day.end} disabled={!day.on} data-i={i} on:sl-input={onEnd}></sl-input>
      </div>
    {/each}
    {#if error}<div class="error">{error}</div>{/if}
    <sl-button size="small" variant="primary" disabled={!valid || busyNow} on:click={saveHours}>Save</sl-button>
  </section>

  <section>
    <h3>Blocked time</h3>
    {#each blocks as m (encodeHashToBase64(m.item.root))}
      <button class="row" type="button" on:click={() => openBlock(m)}>
        <span class="when">{whenOf(m.block)}</span>
        <span class="name">{m.block.category || 'Blocked time'}</span>
        <span class="level">{LEVELS[levelOf(m.block.level)] ?? 'Not available'}</span>
      </button>
    {/each}
    <sl-button size="small" on:click={addBlock}>Add blocked time</sl-button>
  </section>

  {#if groups.length > 1}
    <section>
      <h3>Busy in other groups</h3>
      {#key shown}
        {#each groups as g (g.meta.id)}
          <div class="group">
            <strong>{g.meta.name}</strong>
            <sl-switch checked={calendar.settings.busy(g.meta.id).share} data-id={g.meta.id} on:sl-change={onShare}>Share my busy time</sl-switch>
            <sl-switch checked={calendar.settings.busy(g.meta.id).showGroup} data-id={g.meta.id} on:sl-change={onShowGroup}>Show the group name</sl-switch>
          </div>
        {/each}
      {/key}
    </section>
  {/if}
</sl-dialog>

<style>
  .my-time::part(panel) {
    border-radius: var(--tempo-dialog-radius);
  }
  section {
    margin-bottom: 20px;
  }
  h3 {
    margin: 0 0 8px;
    font-size: 1rem;
  }
  .day {
    display: grid;
    grid-template-columns: 1fr 8rem 8rem;
    gap: 8px;
    align-items: center;
    margin-bottom: 4px;
  }
  .row {
    display: flex;
    gap: 12px;
    width: 100%;
    padding: 6px 8px;
    border: 0;
    border-bottom: 1px solid var(--sl-color-neutral-200);
    background: none;
    text-align: left;
    cursor: pointer;
    font: inherit;
    color: inherit;
  }
  .row:hover {
    background: var(--sl-color-neutral-100);
  }
  .when {
    flex: 0 0 14rem;
  }
  .name {
    flex: 1;
  }
  .level {
    color: var(--sl-color-neutral-600);
  }
  .group {
    display: flex;
    align-items: center;
    gap: 16px;
    flex-wrap: wrap;
    margin-bottom: 6px;
  }
  .error {
    color: #b00020;
    margin: 6px 0;
  }
</style>
