import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { encodeHashToBase64 } from '@holochain/client';
import { BusySync } from './sync';
import { parseBusy } from './model';
import { Settings } from '../settings';
import { GroupStore } from '../store/group-store';
import { FakeTempo } from '../store/fake';
import { serializeEvent, type EventContent } from '../event/model';
import type { Item } from '../tempo/client';

const NOW = Temporal.Instant.from('2026-12-17T08:00:00Z');
const ev: EventContent = { v: 1, title: 'Secret', tags: [], start: '2026-12-18T10:00', end: '2026-12-18T11:00', tz: 'UTC' };

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

function group(id: string) {
  const fake = new FakeTempo();
  const g = new GroupStore({ id, name: `Group ${id}`, color: '#123456' }, fake.asClient(), { members: async () => [fake.myPubKey], nickname: async () => undefined });
  return { fake, g };
}

function myEvent(fake: FakeTempo, root: number, content: EventContent = ev, deleted = false): Item {
  const r = new Uint8Array(39).fill(root);
  return { root: r, latest: r, author: fake.myPubKey, timestamp: root, deleted,
    record: { kind: 'event', creator: fake.myPubKey, edit: 'Anyone', people: [], content: serializeEvent(content) } };
}

function setup(n = 2) {
  const gs = Array.from({ length: n }, (_, i) => group(String.fromCharCode(65 + i)));
  // All groups share one identity, so every event they hold is mine.
  const settings = new Settings(memory());
  const sync = new BusySync(gs.map((x) => x.g), settings, () => NOW, 'UTC');
  return { gs, settings, sync };
}

const busyOf = (fake: FakeTempo) => fake.createdItems.filter((i) => i.record.kind === 'busy');

/** Lets the fake group read and settle. */
async function load(sync: BusySync) {
  const p = sync.load();
  await vi.advanceTimersByTimeAsync(2000);
  await p;
}

/** Advances the fake clock and yields to real async work (crypto) until `done()` holds. */
async function until(done: () => boolean, steps = 400, stepMs = 500) {
  for (let i = 0; i < steps && !done(); i++) {
    await vi.advanceTimersByTimeAsync(stepMs);
    await new Promise<void>((r) => setImmediate(r));
  }
  expect(done()).toBe(true);
}

/** Lets pending timers and real async work settle for a few steps. */
async function settle(steps = 20) {
  for (let i = 0; i < steps; i++) {
    await vi.advanceTimersByTimeAsync(1000);
    await new Promise<void>((r) => setImmediate(r));
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('BusySync', () => {
  it('copies my event of group A into group B as a busy record without a title', async () => {
    const { gs, sync } = setup();
    gs[0].fake.buckets.set('event.2026-12', [myEvent(gs[0].fake, 5)]);
    await load(sync);
    await sync.run();
    const made = busyOf(gs[1].fake);
    expect(made).toHaveLength(1);
    expect(made[0].record.edit).toBe('Creator');
    const content = parseBusy(made[0].record.content)!;
    expect(content.start).toBe(ev.start);
    expect(content.level).toBe('absolute');
    expect(made[0].record.content).not.toContain('Secret');
    expect(busyOf(gs[0].fake)).toHaveLength(0);
  });

  it('a second run writes nothing', async () => {
    const { gs, sync } = setup();
    gs[0].fake.buckets.set('event.2026-12', [myEvent(gs[0].fake, 5)]);
    await load(sync);
    await sync.run();
    await sync.run();
    expect(gs[1].fake.created).toHaveLength(1);
    expect(gs[1].fake.updated).toHaveLength(0);
    expect(gs[1].fake.deleted).toHaveLength(0);
  });

  it('a deleted source event removes its copy', async () => {
    const { gs, sync } = setup();
    gs[0].fake.buckets.set('event.2026-12', [myEvent(gs[0].fake, 5)]);
    await load(sync);
    await sync.run();
    gs[0].fake.buckets.set('event.2026-12', [myEvent(gs[0].fake, 5, ev, true)]);
    await load(sync);
    await sync.run();
    expect(gs[1].fake.deleted).toHaveLength(1);
  });

  it('share off removes the copies of that group and leaves the others', async () => {
    const { gs, settings, sync } = setup(3);
    gs[0].fake.buckets.set('event.2026-12', [myEvent(gs[0].fake, 5)]);
    await load(sync);
    await sync.run();
    expect(busyOf(gs[1].fake)).toHaveLength(1);
    expect(busyOf(gs[2].fake)).toHaveLength(1);
    settings.setBusy('B', { share: false, showGroup: false });
    await sync.run();
    expect(gs[1].fake.deleted).toHaveLength(1);
    expect(gs[2].fake.deleted).toHaveLength(0);
  });

  it('does nothing before every group loaded', async () => {
    const { gs, sync } = setup();
    gs[0].fake.buckets.set('event.2026-12', [myEvent(gs[0].fake, 5)]);
    gs[1].fake.getBucket = async () => {
      throw new Error('offline');
    };
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await load(sync);
    await sync.run();
    quiet.mockRestore();
    for (const x of gs) {
      expect(x.fake.created).toHaveLength(0);
      expect(x.fake.deleted).toHaveLength(0);
      expect(x.fake.updated).toHaveLength(0);
    }
  });

  it('two copies with one source collapse to one on the next run', async () => {
    const { gs, sync } = setup();
    gs[0].fake.buckets.set('event.2026-12', [myEvent(gs[0].fake, 5)]);
    await load(sync);
    await sync.run();
    const copy = busyOf(gs[1].fake)[0];
    const twin: Item = { ...copy, root: new Uint8Array(39).fill(77), latest: new Uint8Array(39).fill(77), timestamp: copy.timestamp + 1 };
    gs[1].fake.buckets.set('busy.' + encodeHashToBase64(gs[1].fake.myPubKey), [copy, twin]);
    await load(sync);
    await sync.run();
    expect(gs[1].fake.deleted).toHaveLength(1);
    expect(encodeHashToBase64(gs[1].fake.deleted[0])).toBe(encodeHashToBase64(twin.latest));
  });

  it('a failed write in one group does not stop the other group', async () => {
    const { gs, sync } = setup(3);
    gs[1].fake.buckets.set('event.2026-12', [myEvent(gs[1].fake, 6)]);
    gs[0].fake.createRecord = async () => {
      throw new Error('write failed');
    };
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    await load(sync);
    await sync.run();
    expect(quiet).toHaveBeenCalled();
    expect(quiet.mock.calls[0][0]).toContain('[Tempo]');
    quiet.mockRestore();
    expect(busyOf(gs[2].fake)).toHaveLength(1);
  });

  it('a change during a run gives one more run, never two at once', async () => {
    const { gs, settings, sync } = setup();
    gs[0].fake.buckets.set('event.2026-12', [myEvent(gs[0].fake, 5)]);
    await load(sync);
    let open = 0;
    let most = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const real = gs[1].fake.createRecord.bind(gs[1].fake);
    gs[1].fake.createRecord = async (input) => {
      open++;
      most = Math.max(most, open);
      await gate;
      open--;
      return real(input);
    };
    const stop = sync.start();
    await until(() => open === 1);
    settings.setBusy('B', { share: false, showGroup: false });
    await settle(10);
    release();
    // Under the 5 s debounce and the 30 s refresh: only the rerun in the same run can remove the copy.
    await until(() => gs[1].fake.deleted.length === 1, 60, 50);
    await settle();
    stop();
    expect(most).toBe(1);
    // The copy made by the first run is removed by the one more run, once.
    expect(busyOf(gs[1].fake)).toHaveLength(1);
    expect(gs[1].fake.deleted).toHaveLength(1);
  });

  it('reads again after a failed first read, then writes', async () => {
    const { gs, settings, sync } = setup();
    gs[0].fake.buckets.set('event.2026-12', [myEvent(gs[0].fake, 5)]);
    const real = gs[1].fake.getBucket.bind(gs[1].fake);
    let fail = true;
    gs[1].fake.getBucket = async (b: string) => {
      if (fail) throw new Error('offline');
      return real(b);
    };
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const stop = sync.start();
    await until(() => quiet.mock.calls.length > 0);
    await settle(5);
    expect(busyOf(gs[1].fake)).toHaveLength(0);
    fail = false;
    settings.setBusy('B', { share: true, showGroup: false });
    await until(() => busyOf(gs[1].fake).length === 1);
    stop();
    quiet.mockRestore();
    expect(busyOf(gs[1].fake)).toHaveLength(1);
  });

  it('stop while the first read is pending leads to no writes and no deletes', async () => {
    const { gs, sync } = setup();
    gs[0].fake.buckets.set('event.2026-12', [myEvent(gs[0].fake, 5)]);
    const stop = sync.start();
    stop();
    await settle(10);
    await sync.run();
    expect(busyOf(gs[1].fake)).toHaveLength(0);
    expect(gs[1].fake.deleted).toHaveLength(0);
    expect(gs[0].fake.deleted).toHaveLength(0);
  });
});
