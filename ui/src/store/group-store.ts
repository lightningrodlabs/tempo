import { encodeHashToBase64, type AgentPubKey } from '@holochain/client';
import { writable, type Readable, type Writable } from 'svelte/store';
import type { EditRule, Item, TempoClient } from '../tempo/client';
import { parseEvent, serializeEvent, type EventContent } from '../event/model';
import { bucketsFor } from '../event/time';
import { isRepeating } from '../event/repeat';
import type { Plan } from '../event/scope';

export interface GroupMeta {
  id: string;
  name: string;
  color: string;
}

const KIND = 'event';

/** The buckets of an event: the repeating bucket, or one per UTC month that it touches. */
export function eventBuckets(e: EventContent): string[] {
  return isRepeating(e) ? [`${KIND}.repeating`] : bucketsFor(KIND, e);
}
/** How long a signal item shows without a read that confirms it. */
const OVERLAY_MS = 60_000;

/** The events of one group's Tempo cell. */
export class GroupStore {
  private _items: Writable<Map<string, Item>> = writable(new Map());
  /** Each root as zome reads and own writes resolve it, plus signal items not yet confirmed. */
  items: Readable<Map<string, Item>> = this._items;
  /** Milliseconds now. Replaced in tests. */
  now: () => number = () => Date.now();

  /** Items as the zome resolved them. These follow the zome's fork rule. */
  private resolved = new Map<string, Item>();
  /** Items from peer signals, shown until a read catches up or they expire. */
  private overlays = new Map<string, { item: Item; at: number }>();

  constructor(
    public meta: GroupMeta,
    public client: TempoClient,
    private peers: () => Promise<AgentPubKey[]>,
  ) {}

  private publish(): void {
    const map = new Map(this.resolved);
    for (const [key, o] of this.overlays) {
      if (this.now() - o.at > OVERLAY_MS) this.overlays.delete(key);
      else map.set(key, o.item);
    }
    this._items.set(map);
  }

  /**
   * Takes items as the zome resolved them (reads and own writes). They replace what is shown
   * for their root, even an item with a newer timestamp, because the creator's revision wins a
   * fork. Roots that a read does not return stay.
   */
  merge(items: Item[]): void {
    if (items.length === 0) return;
    for (const item of items) {
      const key = encodeHashToBase64(item.root);
      this.resolved.set(key, item);
      const o = this.overlays.get(key);
      if (o && item.timestamp >= o.item.timestamp) this.overlays.delete(key);
    }
    this.publish();
  }

  /** Shows items from a peer signal until a read returns a revision at least as new, or for 60 s. */
  mergeSignal(items: Item[]): void {
    for (const item of items) {
      const key = encodeHashToBase64(item.root);
      const have = this.resolved.get(key);
      if (have && have.timestamp >= item.timestamp) continue;
      this.overlays.set(key, { item, at: this.now() });
    }
    this.publish();
  }

  async loadMonths(buckets: string[]): Promise<void> {
    const results = await Promise.all(buckets.map((b) => this.client.getBucket(b)));
    this.merge(results.flat());
  }

  private async tell(item: Item): Promise<void> {
    try {
      await this.client.notify(await this.peers(), { type: 'Changed', items: [item] });
    } catch (e) {
      console.warn('[Tempo] notify failed', e);
    }
  }

  async createEvent(e: EventContent, opts: { edit?: EditRule; people?: AgentPubKey[] } = {}): Promise<Item> {
    const item = await this.client.createRecord({
      kind: KIND,
      edit: opts.edit ?? 'Anyone',
      people: opts.people ?? [],
      content: serializeEvent(e),
      buckets: eventBuckets(e),
      related_to: [],
    });
    this.merge([item]);
    await this.tell(item);
    return item;
  }

  async updateEvent(item: Item, e: EventContent): Promise<Item> {
    const old = parseEvent(item.record.content);
    const have = new Set(old ? eventBuckets(old) : []);
    const updated = await this.client.updateRecord({
      root: item.root,
      previous: item.latest,
      people: item.record.people,
      content: serializeEvent(e, item.record.content),
      add_buckets: eventBuckets(e).filter((b) => !have.has(b)),
    });
    this.merge([updated]);
    await this.tell(updated);
    return updated;
  }

  async deleteEvent(item: Item): Promise<void> {
    await this.client.deleteRecord(item.latest);
    const gone = { ...item, deleted: true };
    this.merge([gone]);
    await this.tell(gone);
  }

  /** Writes a plan for a repeating event. A new series keeps the edit rule and people of `item`. */
  async apply(item: Item, plan: Plan): Promise<void> {
    if (plan.remove) {
      await this.deleteEvent(item);
      return;
    }
    if (plan.update) await this.updateEvent(item, plan.update);
    if (plan.create) await this.createEvent(plan.create, { edit: item.record.edit, people: item.record.people });
  }

  /** Merges the items of incoming signals. Returns the stop function. */
  start(): () => void {
    return this.client.onSignal((s) => this.mergeSignal(s.items));
  }
}
