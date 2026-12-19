// @vitest-environment jsdom
import 'temporal-polyfill/global';
import { describe, expect, it } from 'vitest';
import { render, waitFor } from '@testing-library/svelte';
import EventDialog from './EventDialog.svelte';
import { CalendarStore } from '../store/calendar-store';
import { GroupStore } from '../store/group-store';
import { FakeTempo, makeItem } from '../store/fake';
import { Settings } from '../settings';

const ev = { v: 1, title: 'Standup', tags: [], start: '2026-12-17T10:00', end: '2026-12-17T11:00', tz: 'UTC' };

function type(el: any, value: string) {
  el.value = value;
  el.dispatchEvent(new CustomEvent('sl-input', { bubbles: true, composed: true }));
}
const button = (root: ParentNode, text: string) =>
  [...root.querySelectorAll('sl-button')].find((b) => b.textContent?.trim() === text) as HTMLElement | undefined;

describe('EventDialog conflicts', () => {
  it('saves over a peer change after the person chooses to', async () => {
    const fake = new FakeTempo();
    const g = new GroupStore({ id: 'g', name: 'g', color: '#000' }, fake.asClient(), { members: async () => [], nickname: async () => undefined });
    const item = makeItem(1, 1, ev);
    g.merge([item]);
    const m = new Map<string, string>();
    const cal = new CalendarStore([g], 'UTC', new Settings({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) }));
    const { container } = render(EventDialog, {
      calendar: cal,
      draft: { mode: 'edit', groupId: 'g', item, event: ev as any, occurrence: ev.start, series: ev as any },
    });
    await waitFor(() => expect(container.querySelector('sl-input.title')).toBeTruthy());
    type(container.querySelector('sl-input.title'), 'Mine');

    // A peer saves a newer version while the form is open.
    g.merge([{ ...item, latest: new Uint8Array(39).fill(6), timestamp: 2, record: { ...item.record, content: JSON.stringify({ ...ev, title: 'Theirs' }) } }]);
    await waitFor(() => expect(container.querySelector('.status.on')).toBeTruthy());

    button(container, 'Save')!.click();
    await waitFor(() => expect(button(document.body, 'Save mine over theirs')).toBeTruthy());
    button(document.body, 'Save mine over theirs')!.click();
    await waitFor(() => expect(fake.updated.length).toBe(1));
    expect(JSON.parse(fake.updated[0].content).title).toBe('Mine');
  });
});
