import { Temporal } from 'temporal-polyfill';
import { get } from 'svelte/store';
import { encodeHashToBase64 } from '@holochain/client';
import type { GroupStore } from '../store/group-store';
import type { Settings } from '../settings';
import { monthBuckets } from '../event/time';
import { HORIZON_DAYS, reconcile, sourceId, wantedBusy, type Source } from './wanted';
import { recordBuckets, serializeTimed, type BusyContent } from './model';

export const DEBOUNCE_MS = 5000;

const sameKey = (a: Uint8Array, b: Uint8Array) => encodeHashToBase64(a) === encodeHashToBase64(b);

/** Writes the viewer's busy copies into each group, from their time in the other groups. */
export class BusySync {
  private loaded = false;
  private running = false;
  private again = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  private watching: (() => void)[] = [];

  constructor(
    private groups: GroupStore[],
    private settings: Settings,
    private now: () => Temporal.Instant = () => Temporal.Now.instant(),
    private tz: string = Intl.DateTimeFormat().resolvedOptions().timeZone,
  ) {}

  private today(): Temporal.PlainDate {
    return this.now().toZonedDateTimeISO(this.tz).toPlainDate();
  }

  private buckets(g: GroupStore): string[] {
    const today = this.today();
    const me = encodeHashToBase64(g.client.myPubKey);
    return [...monthBuckets('event', today, today.add({ days: HORIZON_DAYS })), 'event.repeating', `block.${me}`, `busy.${me}`];
  }

  /** Watches the buckets, reads once, then runs after each change. Returns the stop function. */
  start(): () => void {
    if (this.groups.length < 2) return () => {};
    this.stopped = false;
    this.watching = this.groups.map((g) => g.watch(() => this.buckets(g)));
    const unsub: (() => void)[] = [];
    let ready = false;
    const ask = () => {
      if (ready) this.request(DEBOUNCE_MS);
    };
    for (const g of this.groups) unsub.push(g.confirmed.subscribe(ask));
    unsub.push(this.settings.busyChanged.subscribe(ask));
    ready = true;
    this.pass()
      .catch((e) => console.warn('[Tempo] busy sync failed', e));
    return () => {
      this.stopped = true;
      clearTimeout(this.timer);
      this.timer = undefined;
      unsub.forEach((u) => u());
      this.watching.forEach((u) => u());
      this.watching = [];
    };
  }

  private request(delay: number) {
    if (this.stopped) return;
    if (this.running) {
      this.again = true;
      return;
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.pass().catch((e) => console.warn('[Tempo] busy sync failed', e));
    }, delay);
  }

  /** Reads first if an earlier read failed, then runs. */
  private async pass(): Promise<void> {
    if (!this.loaded) await this.load();
    if (this.stopped) return;
    await this.run();
  }

  /** Reads every group. Sets the loaded flag only if every read succeeded. */
  async load(): Promise<void> {
    // Without `start`, the watch lasts for this read only.
    const temp = this.watching.length ? [] : this.groups.map((g) => g.watch(() => this.buckets(g)));
    const results = await Promise.allSettled(this.groups.map((g) => g.refresh()));
    temp.forEach((u) => u());
    for (const r of results) if (r.status === 'rejected') console.warn('[Tempo] busy sync read failed', r.reason);
    // A stop releases waiting reads without reading, so nothing was read then.
    this.loaded = !this.stopped && results.every((r) => r.status === 'fulfilled');
  }

  /** One pass over every group. Does nothing before a successful `load`. */
  async run(): Promise<void> {
    if (this.groups.length < 2 || !this.loaded || this.stopped) return;
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    try {
      do {
        this.again = false;
        for (const g of this.groups) {
          try {
            await this.runGroup(g);
          } catch (e) {
            console.error(`[Tempo] busy copy failed in ${g.meta.name}`, e);
          }
        }
      } while (this.again && !this.stopped);
    } finally {
      this.running = false;
    }
  }

  private async runGroup(g: GroupStore): Promise<void> {
    const me = g.client.myPubKey;
    const setting = this.settings.busy(g.meta.id);
    const sources: Source[] = this.groups
      .filter((o) => o !== g)
      .map((o) => ({ groupId: o.meta.id, groupName: o.meta.name, items: [...get(o.confirmed).values()] }));
    const wanted = setting.share ? wantedBusy(sources, me, this.today(), this.tz, setting.showGroup) : [];
    const salt = this.settings.salt();
    const contents: BusyContent[] = [];
    for (const w of wanted) contents.push({ ...w.content, source: await sourceId(salt, w.key) } as BusyContent);
    const mine = [...get(g.confirmed).values()].filter((i) => i.record.kind === 'busy' && !i.deleted && sameKey(i.record.creator, me));
    const plan = reconcile(contents, mine);
    if (!plan.create.length && !plan.update.length && !plan.remove.length) return;
    await g.batch(async () => {
      for (const c of plan.create) await g.createOther('busy', serializeTimed(c), recordBuckets('busy', c, me));
      for (const u of plan.update) {
        const have = new Set(recordBuckets('busy', JSON.parse(u.item.record.content), me));
        const add = recordBuckets('busy', u.content, me).filter((b) => !have.has(b));
        await g.updateOther(u.item, serializeTimed(u.content, u.item.record.content), add);
      }
      for (const item of plan.remove) await g.deleteEvent(item);
    });
  }
}
