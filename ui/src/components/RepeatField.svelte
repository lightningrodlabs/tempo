<script lang="ts">
  import '@shoelace-style/shoelace/dist/components/select/select.js';
  import '@shoelace-style/shoelace/dist/components/option/option.js';
  import '@shoelace-style/shoelace/dist/components/input/input.js';
  import '@shoelace-style/shoelace/dist/components/button/button.js';
  import type { EventContent } from '../event/model';
  import { describeRule, ruleFromForm, WEEKDAYS, type Freq, type RepeatForm } from '../event/repeat-form';

  export let form: RepeatForm;
  export let event: EventContent;
  export let disabled = false;

  const freqs: [Freq, string][] = [
    ['none', 'Does not repeat'],
    ['daily', 'Daily'],
    ['weekdays', 'Every weekday'],
    ['weekly', 'Weekly'],
    ['monthly-day', 'Monthly on the same day'],
    ['monthly-nth', 'Monthly on the same weekday'],
    ['yearly', 'Yearly'],
    ['custom', 'Custom (RRULE)'],
  ];
  const units: Partial<Record<Freq, string>> = { daily: 'days', weekly: 'weeks', 'monthly-day': 'months', 'monthly-nth': 'months', yearly: 'years' };
  const letters = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

  const value = (e: Event) => (e.target as HTMLInputElement).value;

  function setFreq(e: Event) {
    form = { ...form, freq: value(e) as Freq };
  }
  function setInterval(e: Event) {
    const n = Math.max(1, Math.floor(Number(value(e)) || 1));
    form = { ...form, interval: n };
  }
  function toggleDay(day: string) {
    const has = form.byDay.includes(day);
    const byDay = has ? form.byDay.filter((d) => d !== day) : [...form.byDay, day];
    if (byDay.length) form = { ...form, byDay: WEEKDAYS.filter((d) => byDay.includes(d)) };
  }
  function setEnd(e: Event) {
    const type = value(e);
    const start = event.start.slice(0, 10);
    form = {
      ...form,
      end: type === 'until' ? { type, date: start } : type === 'count' ? { type, count: 10 } : { type: 'never' },
    };
  }
  function setUntil(e: Event) {
    if (form.end.type === 'until' && value(e)) form = { ...form, end: { type: 'until', date: value(e) } };
  }
  function setCount(e: Event) {
    form = { ...form, end: { type: 'count', count: Math.max(1, Math.floor(Number(value(e)) || 1)) } };
  }
  function setCustom(e: Event) {
    form = { ...form, custom: value(e) };
  }

  $: summary = describeRule(ruleFromForm(form, event), event);
</script>

<div class="repeat">
  <div class="row">
    <sl-select label="Repeat" value={form.freq} {disabled} hoist on:sl-change={setFreq}>
      {#each freqs as [freq, label]}
        <sl-option value={freq}>{label}</sl-option>
      {/each}
    </sl-select>
    {#if units[form.freq]}
      <sl-input type="number" min="1" label="Every ({units[form.freq]})" value={String(form.interval)} {disabled}
        on:sl-change={setInterval}></sl-input>
    {/if}
  </div>

  {#if form.freq === 'weekly'}
    <div class="days">
      {#each WEEKDAYS as day, i}
        <sl-button size="small" variant={form.byDay.includes(day) ? 'primary' : 'default'} {disabled} title={day}
          on:click={() => toggleDay(day)}>{letters[i]}</sl-button>
      {/each}
    </div>
  {/if}

  {#if form.freq === 'custom'}
    <sl-input label="RRULE" placeholder="FREQ=WEEKLY;BYDAY=MO" value={form.custom} {disabled} on:sl-input={setCustom}></sl-input>
  {/if}

  {#if form.freq !== 'none' && form.freq !== 'custom'}
    <div class="row">
      <sl-select label="Ends" value={form.end.type} {disabled} hoist on:sl-change={setEnd}>
        <sl-option value="never">Never</sl-option>
        <sl-option value="until">On a date</sl-option>
        <sl-option value="count">After a number of times</sl-option>
      </sl-select>
      {#if form.end.type === 'until'}
        <sl-input type="date" label="Last date" value={form.end.date} {disabled} on:sl-change={setUntil}></sl-input>
      {:else if form.end.type === 'count'}
        <sl-input type="number" min="1" label="Times" value={String(form.end.count)} {disabled} on:sl-change={setCount}></sl-input>
      {/if}
    </div>
  {/if}

  {#if form.freq !== 'none'}<div class="summary">{summary}</div>{/if}
</div>

<style>
  .repeat {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
  }
  .row > * {
    flex: 1 1 12rem;
    min-width: 0;
  }
  .days {
    display: flex;
    gap: 4px;
  }
  .summary {
    font-size: 13px;
    color: var(--sl-color-neutral-600, #555);
  }
</style>
