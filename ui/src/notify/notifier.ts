import { Temporal } from 'temporal-polyfill';
import { get } from 'svelte/store';
import { encodeHashToBase64 } from '@holochain/client';
import type { FrameNotification } from '@theweave/api';
import type { GroupStore } from '../store/group-store';
import { monthBuckets } from '../event/time';
import { planNotifications } from './plan';
import type { SentLog } from './sent';

const TICK_MS = 30_000;
const KEEP_MS = 30 * 24 * 60 * 60_000;

/** Sends the Moss notifications of one group: new invitations and reminders. */
export class Notifier {
  /** Whether a refresh succeeded, so that the first tick sees the real invitations. */
  private loaded = false;
  private unwatch: (() => void) | undefined;

  constructor(
    private group: GroupStore,
    private notify: (n: FrameNotification[]) => Promise<unknown>,
    private sent: SentLog,
    private now: () => Temporal.Instant = () => Temporal.Now.instant(),
    private tz: string = Intl.DateTimeFormat().resolvedOptions().timeZone,
  ) {}

  /** The buckets to read: this and next UTC month, the repeating events, the viewer's invitations. */
  private buckets(): string[] {
    const today = this.now().toZonedDateTimeISO('UTC').toPlainDate();
    const me = encodeHashToBase64(this.group.client.myPubKey);
    return [...monthBuckets('event', today, today.add({ months: 1 })), 'event.repeating', `invited.${me}`];
  }

  /** Reads the buckets through the store. */
  async refresh(): Promise<void> {
    const unwatch = this.unwatch ? undefined : this.group.watch(() => this.buckets());
    try {
      await this.group.refresh();
    } finally {
      unwatch?.();
    }
    this.loaded = true;
  }

  async tick(): Promise<void> {
    if (!this.loaded) return;
    const now = this.now();
    const planned = planNotifications({
      items: [...get(this.group.confirmed).values()],
      me: this.group.client.myPubKey,
      now,
      sent: this.sent,
      groupName: this.group.meta.name,
      tz: this.tz,
    });
    const first = this.sent.isNew();
    // Each key goes in the log before the call, so a failed or repeated call never sends twice.
    for (const p of planned) p.keys.forEach((k) => this.sent.add(k, now.epochMilliseconds));
    if (first) this.sent.add('started', now.epochMilliseconds);
    // On the first run on this device, the invitations that already exist are not news.
    const send = planned.filter((p) => !(first && p.key.startsWith('invite.'))).map((p) => p.notification);
    if (!send.length) return;
    console.info('[Tempo] sending notifications', send.map((n) => `${n.title}: ${n.body}`));
    try {
      await this.notify(send);
    } catch (e) {
      console.warn('[Tempo] notification failed', e);
    }
  }

  /** Watches the buckets in the store and ticks on each confirmed change and every 30 seconds. Returns the stop function. */
  start(): () => void {
    this.sent.prune(this.now().epochMilliseconds - KEEP_MS);
    const unwatch = this.group.watch(() => this.buckets());
    this.unwatch = unwatch;
    const tick = () => this.tick().catch((e) => console.warn('[Tempo] notifier tick failed', e));
    const unsubscribe = this.group.confirmed.subscribe(tick);
    const t = setInterval(tick, TICK_MS);
    this.group
      .refresh()
      .then(() => {
        this.loaded = true;
        return this.tick();
      })
      .catch((e) => console.warn('[Tempo] notifier refresh failed', e));
    return () => {
      clearInterval(t);
      unsubscribe();
      unwatch();
      this.unwatch = undefined;
    };
  }
}
