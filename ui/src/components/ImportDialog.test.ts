// @vitest-environment jsdom
import 'temporal-polyfill/global';
import { describe, expect, it } from 'vitest';
import { render, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import ImportDialog from './ImportDialog.svelte';
import { CalendarStore } from '../store/calendar-store';
import { GroupStore } from '../store/group-store';
import { FakeTempo } from '../store/fake';
import { Settings } from '../settings';
import { toIcs } from '../ics/export';
import { fromIcs } from '../ics/import';
import type { EventContent } from '../event/model';

const series: EventContent = {
  v: 1, title: 'Standup', tags: [], start: '2027-03-01T10:00', end: '2027-03-01T10:30', tz: 'Europe/Berlin',
  uid: 'standup-1', rrule: 'FREQ=DAILY;COUNT=3',
  overrides: { '2027-03-02T10:00': { start: '2027-03-02T11:00', end: '2027-03-02T11:30', title: 'Late' } },
};

async function importFile(text: string) {
  const fake = new FakeTempo();
  const g = new GroupStore({ id: 'g', name: 'g', color: '#000' }, fake.asClient(), { members: async () => [], nickname: async () => undefined });
  const m = new Map<string, string>();
  const calendar = new CalendarStore([g], 'UTC', new Settings({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) }));
  const { events, skipped } = fromIcs(text, 'UTC');
  let closed = false;
  const { component } = render(ImportDialog, { calendar, events, skipped });
  component.$on('close', () => (closed = true));
  const importButton = () =>
    [...document.body.querySelectorAll('sl-button')].find((b) => b.textContent?.trim() === 'Import') as HTMLElement & { disabled: boolean };
  await waitFor(() => expect(importButton()?.disabled).toBe(false));
  importButton().click();
  await waitFor(() => expect(closed).toBe(true));
  return fake;
}

describe('ImportDialog', () => {
  it('imports an exported repeating event with a moved occurrence into a new calendar', async () => {
    const fake = await importFile(toIcs([series], Temporal.Now.instant()));
    expect(fake.created).toHaveLength(1);
    const stored = JSON.parse(fake.created[0].content);
    expect(stored).toMatchObject({ title: 'Standup', rrule: 'FREQ=DAILY;COUNT=3', uid: 'standup-1' });
    expect(stored.overrides).toEqual(series.overrides);
  });
});

describe('ImportDialog group change', () => {
  it('shows no counts for the new group until its buckets are read', async () => {
    const stores = ['a', 'b'].map((id) => {
      const fake = new FakeTempo();
      return { fake, g: new GroupStore({ id, name: id, color: '#000' }, fake.asClient(), { members: async () => [], nickname: async () => undefined }) };
    });
    let release = () => {};
    stores[1].fake.getBucket = () => new Promise((r) => (release = () => r([])));
    const m = new Map<string, string>();
    const calendar = new CalendarStore(stores.map((s) => s.g), 'UTC', new Settings({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) }));
    const { events, skipped } = fromIcs(toIcs([series], Temporal.Now.instant()), 'UTC');
    render(ImportDialog, { calendar, events, skipped });
    await waitFor(() => expect(document.body.textContent).toContain('will be imported'));
    const select = document.body.querySelector('sl-select') as any;
    select.value = 'b';
    select.dispatchEvent(new CustomEvent('sl-change', { bubbles: true }));
    await tick();
    expect(document.body.textContent).toContain('Reading the group');
    expect(document.body.textContent).not.toContain('will be imported');
    release();
    await waitFor(() => expect(document.body.textContent).toContain('will be imported'));
  });
});
