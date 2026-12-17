import { encodeHashToBase64, type AgentPubKey } from '@holochain/client';
import { writable, type Readable, type Writable } from 'svelte/store';
import type { Item, TempoClient } from '../tempo/client';
import { parseEvent, serializeEvent, type EventContent } from '../event/model';
import { bucketsFor } from '../event/time';

export interface GroupMeta {
  id: string;
  name: string;
  color: string;
}

const KIND = 'event';

/** The events of one group's Tempo cell. */
export class GroupStore {
  private _items: Writable<Map<string, Item>> = writable(new Map());
  items: Readable<Map<string, Item>> = this._items;

  constructor(
    public meta: GroupMeta,
    public client: TempoClient,
    private peers: () => Promise<AgentPubKey[]>,
  ) {}

  /** Keeps, for each root, the item with the larger timestamp. A delete wins a tie. Never removes. */
  merge(items: Item[]): void {
    if (items.length === 0) return;
    this._items.update((map) => {
      const next = new Map(map);
      for (const item of items) {
        const key = encodeHashToBase64(item.root);
        const have = next.get(key);
        if (
          !have ||
          item.timestamp > have.timestamp ||
          (item.timestamp === have.timestamp && item.deleted && !have.deleted)
        ) {
          next.set(key, item);
        }
      }
      return next;
    });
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

  async createEvent(e: EventContent): Promise<Item> {
    const item = await this.client.createRecord({
      kind: KIND,
      edit: 'Anyone',
      people: [],
      content: serializeEvent(e),
      buckets: bucketsFor(KIND, e),
      related_to: [],
    });
    this.merge([item]);
    await this.tell(item);
    return item;
  }

  async updateEvent(item: Item, e: EventContent): Promise<Item> {
    const old = parseEvent(item.record.content);
    const have = new Set(old ? bucketsFor(KIND, old) : []);
    const updated = await this.client.updateRecord({
      root: item.root,
      previous: item.latest,
      people: item.record.people,
      content: serializeEvent(e, item.record.content),
      add_buckets: bucketsFor(KIND, e).filter((b) => !have.has(b)),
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

  /** Merges the items of incoming signals. Returns the stop function. */
  start(): () => void {
    return this.client.onSignal((s) => this.merge(s.items));
  }
}
