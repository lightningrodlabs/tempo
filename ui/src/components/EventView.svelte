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
</script>

<DialogLayout>
  <h2 slot="title" class="title">{event.title}</h2>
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
</style>
