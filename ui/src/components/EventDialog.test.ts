// @vitest-environment jsdom
import 'temporal-polyfill/global';
import { describe, expect, it } from 'vitest';
import { render, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import { stringifyWal } from '@theweave/api';
import EventDialog from './EventDialog.svelte';
import { CalendarStore } from '../store/calendar-store';
import { GroupStore } from '../store/group-store';
import { FakeTempo, makeItem } from '../store/fake';
import { Settings } from '../settings';
import { mossContext } from '../contexts';
import type { Item } from '../tempo/client';

const ev = { v: 1, title: 'Standup', tags: [], start: '2026-12-17T10:00', end: '2026-12-17T11:00', tz: 'UTC' };
const peer = new Uint8Array(39).fill(9);

/** Opens the dialog on an event. `theirs` makes the event one the viewer may not change, so it opens read-only. */
async function open(opts: { theirs?: boolean; moss?: boolean; content?: object } = {}) {
  const fake = new FakeTempo();
  const g = new GroupStore({ id: 'g', name: 'g', color: '#000' }, fake.asClient(), { members: async () => [], nickname: async () => undefined });
  const base = makeItem(1, 1, { ...ev, ...opts.content });
  const item: Item = opts.theirs ? { ...base, record: { ...base.record, creator: peer, edit: 'Creator' } } : base;
  g.merge([item]);
  const m = new Map<string, string>();
  const calendar = new CalendarStore([g], 'UTC', new Settings({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) }));
  let closed = false;
  const { container, component } = render(EventDialog, {
    props: { calendar, draft: { mode: 'edit', groupId: 'g', item, event: { ...ev, ...opts.content } as any, occurrence: ev.start, series: { ...ev, ...opts.content } as any } },
    context: new Map([[mossContext, !!opts.moss]]),
  });
  component.$on('close', () => (closed = true));
  // The dialog opens on the next animation frame. A person sees it open before acting.
  await waitFor(() => expect((container.querySelector('sl-dialog.event-dialog') as any)?.open).toBe(true));
  /** A peer saves a newer version, read from the network. */
  const peerSaves = (change: object) =>
    g.merge([{ ...item, latest: new Uint8Array(39).fill(6), timestamp: 2, record: { ...item.record, content: JSON.stringify({ ...ev, ...change }) } }]);
  return { fake, g, item, container, peerSaves, closed: () => closed };
}

const title = (root: ParentNode) => root.querySelector('sl-input.title') as any;
/** Types into a Shoelace input, then lets Svelte update, as it does before a person's next click. */
async function type(el: any, value: string) {
  el.value = value;
  el.dispatchEvent(new CustomEvent('sl-input', { bubbles: true, composed: true }));
  await tick();
}
const button = (root: ParentNode, text: string) =>
  [...root.querySelectorAll('sl-button')].find((b) => b.textContent?.trim() === text) as HTMLElement & { disabled: boolean };
const saved = (fake: FakeTempo) => JSON.parse(fake.updated[fake.updated.length - 1].content);

describe('EventDialog edit form', () => {
  it('saves a changed title', async () => {
    const { fake, container, closed } = await open();
    await type(title(container), 'Retro');
    button(container, 'Save').click();
    await waitFor(() => expect(fake.updated.length).toBe(1));
    expect(saved(fake).title).toBe('Retro');
    await waitFor(() => expect(closed()).toBe(true));
  });

  it('shows no status icon while nothing is arriving or changed', async () => {
    const { container } = await open();
    expect(container.querySelector('.status.on')).toBeNull();
  });

  it('disables Save and turns the sync icon while a change is still arriving', async () => {
    const { g, item, container } = await open();
    g.mergeSignal([{ ...item, author: peer, latest: new Uint8Array(39).fill(7), timestamp: 3 }], peer);
    await waitFor(() => expect(container.querySelector('.status.on .spin')).toBeTruthy());
    expect(button(container, 'Save').disabled).toBe(true);
    expect(container.querySelector('.status.on')!.getAttribute('title')).toBe('This change is still arriving. You can edit it in a moment.');
  });

  it('warns when a peer changes the event, and saves over it when the person chooses to', async () => {
    const { fake, container, peerSaves } = await open();
    await type(title(container), 'Mine');
    peerSaves({ title: 'Theirs' });
    await waitFor(() => expect(container.querySelector('.status.on .warn')).toBeTruthy());
    expect(fake.updated.length).toBe(0);
    button(container, 'Save').click();
    await waitFor(() => expect(button(document.body, 'Save mine over theirs')).toBeTruthy());
    button(document.body, 'Save mine over theirs').click();
    await waitFor(() => expect(fake.updated.length).toBe(1));
    expect(saved(fake).title).toBe('Mine');
  });

  it('drops what was typed and shows the peer version when the person chooses to', async () => {
    const { fake, container, peerSaves } = await open();
    await type(title(container), 'Mine');
    peerSaves({ title: 'Theirs', location: 'Room 2' });
    await waitFor(() => expect(container.querySelector('.status.on')).toBeTruthy());
    button(container, 'Save').click();
    await waitFor(() => expect(button(document.body, 'Discard mine and show theirs')).toBeTruthy());
    button(document.body, 'Discard mine and show theirs').click();
    await waitFor(() => expect(title(container)?.value).toBe('Theirs'));
    expect(container.querySelector('.status.on')).toBeNull();
    expect(fake.updated.length).toBe(0);
  });

  it('asks before a delete over a peer change', async () => {
    const { fake, container, peerSaves } = await open();
    peerSaves({ title: 'Theirs' });
    await waitFor(() => expect(container.querySelector('.status.on')).toBeTruthy());
    button(container, 'Delete').click();
    await waitFor(() => expect(button(document.body, 'Delete it anyway')).toBeTruthy());
    expect(fake.deleted.length).toBe(0);
    button(document.body, 'Delete it anyway').click();
    await waitFor(() => expect(fake.deleted.length).toBe(1));
  });

  it('offers only to close when a peer deleted the event', async () => {
    const { g, item, fake, container, closed } = await open();
    g.merge([{ ...item, latest: new Uint8Array(39).fill(6), timestamp: 2, deleted: true }]);
    await waitFor(() => expect(container.querySelector('.status.on .warn')).toBeTruthy());
    button(container, 'Save').click();
    await waitFor(() => expect(button(document.body, 'Close the event')).toBeTruthy());
    expect(button(document.body, 'Save mine over theirs')).toBeUndefined();
    button(document.body, 'Close the event').click();
    await waitFor(() => expect(closed()).toBe(true));
    expect(fake.updated.length + fake.deleted.length).toBe(0);
  });
});

describe('EventDialog read-only view', () => {
  it('follows a peer change of the title, location and attachments', async () => {
    const { container, peerSaves } = await open({ theirs: true, moss: true });
    await waitFor(() => expect(container.querySelector('h2.title')?.textContent).toBe('Standup'));
    const wal = stringifyWal({ hrl: [new Uint8Array(39).fill(4), new Uint8Array(39).fill(5)], context: undefined });
    peerSaves({ title: 'Moved', location: 'Room 2', assets: [{ wal }] });
    await waitFor(() => expect(container.querySelector('h2.title')?.textContent).toBe('Moved'));
    expect(container.textContent).toContain('Room 2');
    await waitFor(() => expect((container.querySelector('wal-strip') as any)?.wals?.length).toBe(1));
  });
});

describe('EventDialog attachments', () => {
  it('saves without assets after the last attachment is removed', async () => {
    const wal = stringifyWal({ hrl: [new Uint8Array(39).fill(4), new Uint8Array(39).fill(5)], context: undefined });
    const { fake, container } = await open({ moss: true, content: { assets: [{ wal }] } });
    const strip = container.querySelector('wal-strip') as any;
    await waitFor(() => expect(strip.wals?.length).toBe(1));
    // The strip reports the list without the removed attachment.
    strip.dispatchEvent(new CustomEvent('wals-change', { detail: { wals: [] } }));
    await tick();
    button(container, 'Save').click();
    await waitFor(() => expect(fake.updated.length).toBe(1));
    expect(saved(fake).assets).toBeUndefined();
    expect(saved(fake).title).toBe('Standup');
  });
});
