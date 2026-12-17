import { encodeHashToBase64, type AgentPubKey } from '@holochain/client';
import { get, writable, type Readable, type Writable } from 'svelte/store';
import type { EditRule, Item, TempoClient } from '../tempo/client';
import { parseEvent, serializeEvent, type EventContent } from '../event/model';
import { bucketsFor } from '../event/time';
import { isRepeating } from '../event/repeat';
import type { Plan } from '../event/scope';
import { responsesOf, rootsOf, type Status } from '../event/response';
import type { ActionHash } from '@holochain/client';
import { covers } from './revision';

/** The members of a group, as its profiles know them. */
export interface Directory {
  members(): Promise<AgentPubKey[]>;
  nickname(agent: AgentPubKey): Promise<string | undefined>;
}

export interface GroupMeta {
  id: string;
  name: string;
  color: string;
}

const KIND = 'event';

const invited = (people: AgentPubKey[]) => people.map((a) => `invited.${encodeHashToBase64(a)}`);
const sameKey = (a: AgentPubKey, b: AgentPubKey) => encodeHashToBase64(a) === encodeHashToBase64(b);

/** The buckets of an event: the repeating bucket, or one per UTC month that it touches. */
export function eventBuckets(e: EventContent): string[] {
  return isRepeating(e) ? [`${KIND}.repeating`] : bucketsFor(KIND, e);
}
/** How long a signal item shows without a read that confirms it. */
const OVERLAY_MS = 60_000;
/** When to read a signaled record, in ms after the signal, until a read confirms it. */
const CONFIRM_MS = [2_000, 10_000, 30_000, 55_000];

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
  /** Counts own writes. */
  private seq = 0;
  /** The `seq` of the last own write of each root. */
  private written = new Map<string, number>();
  /** Timers that publish again when an overlay expires. */
  private expiry = new Set<ReturnType<typeof setTimeout>>();

  constructor(
    public meta: GroupMeta,
    public client: TempoClient,
    public directory: Directory,
  ) {}

  /** The other members, who get a signal after each write. */
  private async peers(): Promise<AgentPubKey[]> {
    return (await this.directory.members()).filter((a) => !sameKey(a, this.client.myPubKey));
  }

  private publish(): void {
    const map = new Map(this.resolved);
    for (const [key, o] of this.overlays) {
      if (this.now() - o.at > OVERLAY_MS) this.overlays.delete(key);
      else map.set(key, o.item);
    }
    this._items.set(map);
  }

  /** Notes an own write, so reads that began before it do not undo it. */
  private wrote(item: Item): void {
    this.written.set(encodeHashToBase64(item.root), ++this.seq);
  }

  /**
   * Takes items as the zome resolved them (reads and own writes). They replace what is shown
   * for their root, even an item with a newer timestamp, because the creator's revision wins a
   * fork. Roots that a read does not return stay. A read passes `since`, the value of `seq`
   * when it began, and its items for roots written after that are skipped.
   */
  merge(items: Item[], since?: number): void {
    if (items.length === 0) return;
    for (const item of items) {
      const key = encodeHashToBase64(item.root);
      if (since !== undefined && (this.written.get(key) ?? 0) > since) continue;
      this.resolved.set(key, item);
      const o = this.overlays.get(key);
      if (o && covers(item, o.item)) this.overlays.delete(key);
    }
    this.publish();
  }

  /** Shows items from a peer signal until a read includes their revision, or for 60 s. */
  mergeSignal(items: Item[]): void {
    for (const item of items) {
      const key = encodeHashToBase64(item.root);
      const have = this.resolved.get(key);
      if (have && covers(have, item)) continue;
      const shown = this.overlays.get(key);
      if (shown && covers(shown.item, item)) continue;
      this.overlays.set(key, { item, at: this.now() });
      const t = setTimeout(() => {
        this.expiry.delete(t);
        this.publish();
      }, OVERLAY_MS + 1);
      this.expiry.add(t);
    }
    this.publish();
  }

  async loadMonths(buckets: string[]): Promise<void> {
    const since = this.seq;
    const results = await Promise.all(buckets.map((b) => this.client.getBucket(b)));
    this.merge(results.flat(), since);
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
      buckets: [...eventBuckets(e), ...(e.everyone ? [] : invited(opts.people ?? []))],
      related_to: [],
    });
    this.wrote(item);
    this.merge([item]);
    await this.tell(item);
    return item;
  }

  async updateEvent(item: Item, e: EventContent, people: AgentPubKey[] = item.record.people): Promise<Item> {
    const old = parseEvent(item.record.content);
    const have = new Set([...(old ? eventBuckets(old) : []), ...(old?.everyone ? [] : invited(item.record.people))]);
    const want = [...eventBuckets(e), ...(e.everyone ? [] : invited(people))];
    const updated = await this.client.updateRecord({
      root: item.root,
      previous: item.latest,
      people,
      content: serializeEvent(e, item.record.content),
      add_buckets: want.filter((b) => !have.has(b)),
    });
    this.wrote(updated);
    this.merge([updated]);
    await this.tell(updated);
    return updated;
  }

  async deleteEvent(item: Item): Promise<void> {
    await this.client.deleteRecord(item.latest);
    const gone = { ...item, deleted: true };
    this.wrote(gone);
    this.merge([gone]);
    await this.tell(gone);
  }

  /**
   * Writes a plan for a repeating event. A new series keeps the edit rule of `item`. Both the
   * series and a new series get `people`, which defaults to the people of `item`.
   */
  async apply(item: Item, plan: Plan, people: AgentPubKey[] = item.record.people): Promise<void> {
    if (plan.remove) {
      await this.deleteEvent(item);
      return;
    }
    if (plan.update) await this.updateEvent(item, plan.update, people);
    if (plan.create) {
      // The new series keeps the root of the first series, so answers to it still count.
      const splitFrom = plan.create.splitFrom ?? rootsOf(item)[1] ?? encodeHashToBase64(item.root);
      await this.createEvent({ ...plan.create, splitFrom }, { edit: item.record.edit, people });
    }
  }

  /** Loads the responses to the event `root`. */
  async loadResponses(root: ActionHash): Promise<void> {
    this.merge(await this.client.getRelated(root, 'response'));
  }

  /** Loads all of the viewer's own responses in this group. */
  async loadMyResponses(): Promise<void> {
    this.merge(await this.client.getBucket(`response.${encodeHashToBase64(this.client.myPubKey)}`));
  }

  /**
   * Answers the event, or one occurrence of it. Updates the viewer's earlier answer with the same
   * scope, or creates a new response.
   */
  async respond(event: Item, status: Status, occurrence?: string): Promise<Item> {
    const eventRoot = encodeHashToBase64(event.root);
    const content = JSON.stringify({ v: 1, event: eventRoot, status, ...(occurrence ? { occurrence } : {}) });
    const own = responsesOf(get(this.items).values(), eventRoot, this.client.myPubKey)
      .filter((r) => r.content.occurrence === occurrence)
      .sort((a, b) => b.item.timestamp - a.item.timestamp)[0];
    const item = own
      ? await this.client.updateRecord({ root: own.item.root, previous: own.item.latest, people: [], content, add_buckets: [] })
      : await this.client.createRecord({
          kind: 'response',
          edit: 'Creator',
          people: [],
          content,
          buckets: [`response.${encodeHashToBase64(this.client.myPubKey)}`],
          related_to: [event.root],
        });
    this.wrote(item);
    this.merge([item]);
    await this.tell(item);
    return item;
  }

  /** Whether a read returned a revision tree that includes `item`. */
  private confirmed(item: Item): boolean {
    const have = this.resolved.get(encodeHashToBase64(item.root));
    return !!have && covers(have, item);
  }

  /**
   * Reads each signaled root a few times, until a read returns it, so it does not drop when
   * its 60 s overlay ends. Gossip usually brings the record within seconds.
   */
  private confirm(items: Item[], timers: Set<ReturnType<typeof setTimeout>>): void {
    for (const item of items) {
      const attempt = (i: number) => {
        const t = setTimeout(async () => {
          timers.delete(t);
          if (this.confirmed(item)) return;
          try {
            const since = this.seq;
            const read = await this.client.getItem(item.root);
            if (read) this.merge([read], since);
          } catch (e) {
            console.warn('[Tempo] could not read a signaled record', e);
          }
          if (!this.confirmed(item) && i + 1 < CONFIRM_MS.length) attempt(i + 1);
        }, CONFIRM_MS[i] - (CONFIRM_MS[i - 1] ?? 0));
        timers.add(t);
      };
      attempt(0);
    }
  }

  /** Merges the items of incoming signals and reads them until confirmed. Returns the stop function. */
  start(): () => void {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const unsubscribe = this.client.onSignal((s) => {
      this.mergeSignal(s.items);
      this.confirm(s.items, timers);
    });
    return () => {
      unsubscribe();
      timers.forEach(clearTimeout);
      this.expiry.forEach(clearTimeout);
      this.expiry.clear();
    };
  }
}
