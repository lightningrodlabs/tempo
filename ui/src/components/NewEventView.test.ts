// @vitest-environment jsdom
import 'temporal-polyfill/global';
import { describe, expect, it } from 'vitest';
import { render, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import NewEventView from './NewEventView.svelte';
import { CalendarStore } from '../store/calendar-store';
import { GroupStore } from '../store/group-store';
import { FakeTempo } from '../store/fake';
import { Settings } from '../settings';

/** The Moss creatable "Event", with its three answers to Moss recorded. */
async function open() {
  const fake = new FakeTempo();
  const g = new GroupStore({ id: 'g', name: 'g', color: '#000' }, fake.asClient(), { members: async () => [], nickname: async () => undefined });
  const m = new Map<string, string>();
  const calendar = new CalendarStore([g], 'UTC', new Settings({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) }));
  const answers: string[] = [];
  const { container } = render(NewEventView, {
    calendar,
    weave: {} as any,
    resolve: async () => void answers.push('resolve'),
    reject: async () => void answers.push('reject'),
    cancel: async () => void answers.push('cancel'),
  });
  await waitFor(() => expect((container.querySelector('sl-dialog.event-dialog') as any)?.open).toBe(true));
  return { fake, container, answers };
}

const button = (root: ParentNode, text: string) =>
  [...root.querySelectorAll('sl-button')].find((b) => b.textContent?.trim() === text) as HTMLElement;

describe('NewEventView', () => {
  it('offers no switch to blocked time', async () => {
    const { container } = await open();
    expect(container.querySelector('sl-radio-button[value="block"]')).toBeNull();
    expect(container.textContent).not.toContain('Blocked time');
  });

  it('tells Moss the creatable was cancelled when the dialog closes without a save', async () => {
    const { container, answers } = await open();
    button(container, 'Cancel').click();
    await waitFor(() => expect(answers).toEqual(['cancel']));
  });

  it('gives Moss the link of the saved event and does not cancel', async () => {
    const { fake, container, answers } = await open();
    const title = container.querySelector('sl-input.title') as any;
    title.value = 'Planning';
    title.dispatchEvent(new CustomEvent('sl-input', { bubbles: true, composed: true }));
    await tick();
    // Shoelace clicks its inner button, which turns enabled only after its own update.
    const save = button(container, 'Save') as any;
    await save.updateComplete;
    save.click();
    await waitFor(() => expect(answers).toEqual(['resolve']));
    expect(fake.created).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 10));
    expect(answers).toEqual(['resolve']);
  });
});
