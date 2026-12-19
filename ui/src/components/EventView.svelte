<script lang="ts">
  import type { GroupStore } from '../store/group-store';
  import type { Item } from '../tempo/client';
  import { parseEvent, type EventContent } from '../event/model';
  import { whenText, yourTime } from '../event/time';
  import { isRepeating } from '../event/repeat';
  import { describeRule } from '../event/repeat-form';
  import { ruleLabel } from '../event/edit-rule';
  import { remindersText } from '../event/draft';
  import TagsField from './TagsField.svelte';
  import AnswerBar from './AnswerBar.svelte';
  import PeopleList from './PeopleList.svelte';
  import DialogLayout from './DialogLayout.svelte';
  import { getContext } from 'svelte';
  import type { WAL } from '@theweave/api';
  import '@theweave/elements/dist/elements/wal-to-pocket.js';
  import { compactPocket } from '../moss/pocket-size';
  import '@theweave/elements/dist/elements/wal-strip.js';
  import { walsOf } from '../event/assets';
  import { mossContext } from '../contexts';
  import { eventWal } from '../moss/links';
  import { pocketOccurrence } from '../moss/open';

  export let group: GroupStore;
  export let item: Item;
  /** The occurrence key, for a repeating event. */
  export let occurrence: string | undefined = undefined;
  /** The event as shown: the occurrence of a repeating event. */
  export let event: EventContent;
  export let viewerTz: string;

  /** The stored event, which holds the repeat rule. */
  $: series = parseEvent(item.record.content);
  $: rule = series && isRepeating(series) ? describeRule(series.rrule, series) : undefined;
  $: mine = yourTime(event, viewerTz);
  $: reminders = remindersText(event.reminders ?? [10]);

  let strip: HTMLElement | undefined;
  $: if (strip) (strip as any).wals = walsOf(event);

  const moss = getContext<boolean | undefined>(mossContext) ?? false;
  /** The link to this event, or to this occurrence of a repeating event, for the pocket button. */
  let wal: WAL | undefined;
  $: if (moss) linkTo(group, item, pocketOccurrence(series, occurrence));

  function linkTo(g: GroupStore, it: Item, at: string | undefined) {
    g.dnaHash()
      .then((dna) => (wal = eventWal(dna, it.root, at)))
      .catch((e) => console.error('[Tempo]', e));
  }
</script>

<DialogLayout>
  <svelte:fragment slot="title">
    <h2 class="title">{event.title}</h2>
    {#if moss && wal}<wal-to-pocket use:compactPocket wal={wal}></wal-to-pocket>{/if}
  </svelte:fragment>
  <svelte:fragment slot="when">
    <div>{whenText(event)}</div>
    {#if mine}<div class="note">{mine}</div>{/if}
    {#if rule}<div class="note">{rule}</div>{/if}
  </svelte:fragment>
  <svelte:fragment slot="details">
    {#if event.location}
      <div><div class="label">Location</div><div>{event.location}</div></div>
    {/if}
    {#if event.description}
      <div><div class="label">Description</div><div class="description">{event.description}</div></div>
    {/if}
    {#if event.tags.length}
      <div><div class="label">Tags</div><TagsField tags={event.tags} disabled /></div>
    {/if}
    {#if moss && walsOf(event).length}
      <div><div class="label">Attachments</div><wal-strip bind:this={strip} wide place="event"></wal-strip></div>
    {/if}
  </svelte:fragment>
  <svelte:fragment slot="right">
    <AnswerBar {group} {item} {occurrence} disabled={!!item.provisional} />
    <PeopleList {group} {item} {occurrence} people={item.record.people} everyone={!!event.everyone}
      external={event.external ?? []} />
  </svelte:fragment>
  <svelte:fragment slot="more">
    {#if !event.allDay && event.tz}<div>Time zone: {event.tz}</div>{/if}
    <div>Reminders: {reminders ? `${reminders} minutes before` : 'none'}</div>
    <div>Who can change this: {ruleLabel(item.record.edit)}</div>
  </svelte:fragment>
</DialogLayout>

<style>
  .title {
    flex: 1;
    margin: 0;
    font-size: 1.4rem;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .label {
    font-size: 13px;
    color: #555;
    margin-bottom: 2px;
  }
  .description {
    white-space: pre-line;
    overflow-wrap: anywhere;
  }
  .note {
    font-size: 13px;
    color: #555;
  }
  /* The pocket icon is 1.4em. With compactPocket's 4px padding, 14px text makes the button 30px, the height of a small button. */
  wal-to-pocket {
    font-size: 14px;
    line-height: 0;
  }
</style>
