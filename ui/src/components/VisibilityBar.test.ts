// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { render, waitFor } from '@testing-library/svelte';
import VisibilityBar from './VisibilityBar.svelte';
import { CalendarStore } from '../store/calendar-store';
import { GroupStore } from '../store/group-store';
import { FakeTempo } from '../store/fake';
import { Settings } from '../settings';

/** Two windows on one storage. The storage event goes only to the other window, as in a browser. */
function twoWindows() {
  const m = new Map<string, string>();
  const targets = [new EventTarget(), new EventTarget()];
  const storage = (i: number) => ({
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => {
      m.set(k, v);
      const e = new Event('storage') as Event & { key: string };
      e.key = k;
      targets[1 - i].dispatchEvent(e);
    },
  });
  return { settings: [new Settings(storage(0)), new Settings(storage(1))], targets };
}

function calendar(settings: Settings) {
  const groups = ['a', 'b'].map((id) => {
    const fake = new FakeTempo();
    return new GroupStore({ id, name: id.toUpperCase(), color: '#000' }, fake.asClient(), { members: async () => [], nickname: async () => undefined });
  });
  return new CalendarStore(groups, 'UTC', settings);
}

describe('VisibilityBar between windows', () => {
  it('unchecks a group that another window hides', async () => {
    const { settings, targets } = twoWindows();
    settings[1].watchOtherWindows(targets[1]);
    const { container } = render(VisibilityBar, { calendar: calendar(settings[1]) });
    const item = () => [...container.querySelectorAll('sl-menu-item')].find((i) => i.textContent?.trim() === 'A') as any;
    await waitFor(() => expect(item()?.checked).toBe(true));
    settings[0].toggleGroup('a');
    await waitFor(() => expect(item().checked).toBe(false));
    expect(container.querySelector('.icon.active')).toBeTruthy();
  });
});
