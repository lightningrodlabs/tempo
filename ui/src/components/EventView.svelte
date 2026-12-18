<script lang="ts">
  import '@shoelace-style/shoelace/dist/components/details/details.js';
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

<div class="title-row">
  <h2 class="title">{event.title}</h2>
</div>

<div class="columns">
  <div class="grid">
    <div class="left">
      <section>
        <div>{whenText(event)}</div>
        {#if mine}<div class="note">{mine}</div>{/if}
        {#if rule}<div class="note">{rule}</div>{/if}
      </section>
      {#if event.location || event.description || event.tags.length}
        <section>
          {#if event.location}
            <div class="field"><div class="label">Location</div><div>{event.location}</div></div>
          {/if}
          {#if event.description}
            <div class="field"><div class="label">Description</div><div class="description">{event.description}</div></div>
          {/if}
          {#if event.tags.length}
            <div class="field"><div class="label">Tags</div><TagsField tags={event.tags} disabled /></div>
          {/if}
        </section>
      {/if}
    </div>
    <div class="right">
      <AnswerBar {group} {item} {occurrence} disabled={!!item.provisional} />
      <PeopleList {group} {item} {occurrence} people={item.record.people} everyone={!!event.everyone}
        external={event.external ?? []} />
    </div>
  </div>
</div>

<sl-details class="more" summary="More">
  <div class="more-fields">
    {#if !event.allDay && event.tz}<div>Time zone: {event.tz}</div>{/if}
    <div>Reminders: {reminders ? `${reminders} minutes before` : 'none'}</div>
    <div>Who can change this: {ruleLabel(item.record.edit)}</div>
  </div>
</sl-details>

<style>
  .title-row {
    padding-right: 2.5rem;
    padding-bottom: 16px;
  }
  .title {
    margin: 0;
    font-size: 1.4rem;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .columns {
    container-type: inline-size;
  }
  .grid {
    display: grid;
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
    gap: 24px;
  }
  .right {
    border-left: 1px solid #e3e3e8;
    padding-left: 24px;
  }
  @container (max-width: 40rem) {
    .grid {
      grid-template-columns: minmax(0, 1fr);
    }
    .right {
      border-left: none;
      padding-left: 0;
      border-top: 1px solid #e3e3e8;
      padding-top: 12px;
    }
  }
  .left,
  .right,
  section {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }
  .left > section + section {
    border-top: 1px solid #e3e3e8;
    padding-top: 12px;
  }
  .right {
    gap: 16px;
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
  .more {
    display: block;
    margin-top: 16px;
    padding-top: 16px;
    border-top: 1px solid #e3e3e8;
  }
  .more::part(base) {
    border: none;
  }
  .more::part(header) {
    padding: 0;
  }
  .more::part(content) {
    padding: 12px 0 0;
  }
  .more-fields {
    display: flex;
    flex-direction: column;
    gap: 8px;
    font-size: 14px;
  }
</style>
