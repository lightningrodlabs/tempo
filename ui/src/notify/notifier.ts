import { Temporal } from 'temporal-polyfill';
import { get } from 'svelte/store';
import { encodeHashToBase64 } from '@holochain/client';
import type { FrameNotification } from '@theweave/api';
import type { GroupStore } from '../store/group-store';
import { monthBuckets } from '../event/time';
import { planNotifications } from './plan';
import type { SentLog } from './sent';

const REFRESH_MS = 60_000;
const TICK_MS = 30_000;
const KEEP_MS = 30 * 24 * 60 * 60_000;

/** Sends the Moss notifications of one group: new invitations and reminders. */
export class Notifier {
  /** Whether a refresh succeeded, so that the first tick sees the real invitations. */
  private loaded = false;

  constructor(
    private group: GroupStore,
    private notify: (n: FrameNotification[]) => Promise<unknown>,
    private sent: SentLog,
    private now: () => Temporal.Instant = () => Temporal.Now.instant(),
    private tz: string = Intl.DateTimeFormat().resolvedOptions().timeZone,
  ) {}

  /** Loads this and next UTC month, the repeating events, the viewer's invitations and answers. */
  async refresh(): Promise<void> {
    const today = this.now().toZonedDateTimeISO('UTC').toPlainDate();
    const me = encodeHashToBase64(this.group.client.myPubKey);
    await this.group.loadMonths([
      ...monthBuckets('event', today, today.add({ months: 1 })),
      'event.repeating',
      `invited.${me}`,
      `response.${me}`,
    ]);
    this.loaded = true;
  }

  async tick(): Promise<void> {
    if (!this.loaded) return;
    const now = this.now();
    const planned = planNotifications({
      items: [...get(this.group.items).values()],
      me: this.group.client.myPubKey,
      now,
      sent: this.sent,
      groupName: this.group.meta.name,
      tz: this.tz,
    });
    const first = this.sent.isNew();
    // Each key goes in the log before the call, so a failed or repeated call never sends twice.
    for (const p of planned) this.sent.add(p.key, now.epochMilliseconds);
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

  /** Refreshes every minute, ticks every 30 seconds and on each peer signal. Returns the stop function. */
  start(): () => void {
    const refresh = () => {
      this.sent.prune(this.now().epochMilliseconds - KEEP_MS);
      return this.refresh().catch((e) => console.warn('[Tempo] notifier refresh failed', e));
    };
    refresh().then(() => this.tick());
    const r = setInterval(refresh, REFRESH_MS);
    const t = setInterval(() => this.tick(), TICK_MS);
    // A peer's signal carries the new records: merge them and tick at once, so an invitation
    // does not wait for the timer. Merging twice (the calendar merges too) changes nothing.
    const unsubscribe = this.group.client.onSignal((s) => {
      this.group.mergeSignal(s.items);
      this.tick().catch((e) => console.warn('[Tempo] notifier tick failed', e));
    });
    return () => {
      clearInterval(r);
      clearInterval(t);
      unsubscribe();
    };
  }
}
