import 'temporal-polyfill/global';
import { describe, expect, it, vi } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { encodeHashToBase64 } from '@holochain/client';
import type { FrameNotification } from '@theweave/api';
import { GroupStore } from '../store/group-store';
import { FakeTempo } from '../store/fake';
import { Notifier } from './notifier';
import { SentLog } from './sent';

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
}

const alice = new Uint8Array(39).fill(2);
let n = 200;

function setup(fail = false) {
  const fake = new FakeTempo();
  const group = new GroupStore({ id: 'g1', name: 'Devs', color: '#000' }, fake.asClient(), {
    members: async () => [],
    nickname: async () => undefined,
  });
  const sent: FrameNotification[][] = [];
  const notify = async (list: FrameNotification[]) => {
    sent.push(list);
    if (fail) throw new Error('frame gone');
  };
  const log = new SentLog(new MemoryStorage() as unknown as Storage, 'g1');
  const notifier = new Notifier(group, notify, log, () => Temporal.Instant.from('2027-01-03T12:00:00Z'), 'UTC');
  const invite = (title: string) => {
    const root = new Uint8Array(39).fill(n++);
    const content = JSON.stringify({ v: 1, title, tags: [], start: '2027-01-04T10:00', end: '2027-01-04T11:00', tz: 'UTC' });
    const item = { root, latest: root, author: alice, timestamp: 1, deleted: false,
      record: { kind: 'event', creator: alice, edit: 'Anyone' as const, people: [fake.myPubKey], content } };
    fake.buckets.set(`invited.${encodeHashToBase64(fake.myPubKey)}`, [...(fake.buckets.get(`invited.${encodeHashToBase64(fake.myPubKey)}`) ?? []), item]);
    return item;
  };
  return { fake, notifier, sent, log, invite };
}

describe('Notifier', () => {
  it('refresh reads the months, the repeating bucket, my invitations and my answers', async () => {
    const { fake, notifier } = setup();
    await notifier.refresh();
    const me = encodeHashToBase64(fake.myPubKey);
    expect(fake.bucketReads.sort()).toEqual(['event.2027-01', 'event.2027-02', 'event.repeating', `invited.${me}`, `response.${me}`].sort());
  });

  it('does nothing before the first refresh', async () => {
    const { notifier, sent, log } = setup();
    await notifier.tick();
    expect(sent).toEqual([]);
    expect(log.isNew()).toBe(true);
  });

  it('the first tick sends no old invitations', async () => {
    const { notifier, sent, invite } = setup();
    invite('Old');
    await notifier.refresh();
    await notifier.tick();
    expect(sent).toEqual([]);
    await notifier.tick();
    expect(sent).toEqual([]);
  });

  it('a new invitation after the first tick is sent', async () => {
    const { notifier, sent, invite } = setup();
    await notifier.refresh();
    await notifier.tick();
    invite('New');
    await notifier.refresh();
    await notifier.tick();
    expect(sent.length).toBe(1);
    expect(sent[0][0]).toMatchObject({ title: 'You are scheduled' });
    expect(sent[0][0].body).toContain('New');
  });

  it('a failing notify does not resend', async () => {
    const { notifier, sent, invite } = setup(true);
    await notifier.refresh();
    await notifier.tick();
    invite('New');
    await notifier.refresh();
    await notifier.tick();
    await notifier.tick();
    expect(sent.length).toBe(1);
  });

  it('an invitation that arrives only by signal is sent on the next tick', async () => {
    const { notifier, sent, invite, fake } = setup();
    notifier['group'].watch(() => []);
    await notifier.refresh();
    await notifier.tick();
    const item = invite('Signal');
    fake.buckets.clear();
    fake.emit({ type: 'Changed', items: [item] });
    await notifier.tick();
    expect(sent.length).toBe(1);
    expect(sent[0][0].body).toContain('Signal');
  });

  it('a signal starts a tick at once, without waiting for the timer', async () => {
    vi.useFakeTimers();
    try {
      const { notifier, sent, invite, fake } = setup();
      const stop = notifier.start();
      await vi.advanceTimersByTimeAsync(10);
      const item = invite('Now');
      fake.buckets.clear();
      fake.emit({ type: 'Changed', items: [item] });
      await vi.advanceTimersByTimeAsync(10);
      expect(sent.length).toBe(1);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
