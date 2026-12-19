import { encodeHashToBase64, type ActionHash } from '@holochain/client';
import type { CreateInput, Item, TempoClient, TempoSignal, UpdateInput } from '../tempo/client';

/** Test double of TempoClient. Buckets are set by the test. */
export class FakeTempo {
  myPubKey = new Uint8Array(39).fill(1);
  buckets = new Map<string, Item[]>();
  bucketReads: string[] = [];
  /** Items by root (base64), for getItem. */
  items = new Map<string, Item>();
  itemReads: string[] = [];
  created: CreateInput[] = [];
  /** The items that createRecord returned, in order. */
  createdItems: Item[] = [];
  related = new Map<string, Item[]>();
  relatedReads: [string, string][] = [];
  updated: UpdateInput[] = [];
  deleted: ActionHash[] = [];
  notified: { peers: unknown[]; signal: TempoSignal }[] = [];
  /** The items of each `announce`, which reaches every window on this node as a Saved signal. */
  announced: Item[][] = [];
  private handlers: ((s: TempoSignal) => void)[] = [];
  private next = 10;

  asClient(): TempoClient {
    return this as unknown as TempoClient;
  }

  /** The DNA of the fake group, for links to its events. */
  async dnaHash() {
    return new Uint8Array(39).fill(3);
  }

  async getItem(root: ActionHash) {
    const key = encodeHashToBase64(root);
    this.itemReads.push(key);
    return this.items.get(key) ?? null;
  }

  async getBucket(bucket: string) {
    this.bucketReads.push(bucket);
    return this.buckets.get(bucket) ?? [];
  }

  async getRelated(base: ActionHash, kind: string) {
    this.relatedReads.push([encodeHashToBase64(base), kind]);
    return this.related.get(`${encodeHashToBase64(base)}|${kind}`) ?? [];
  }

  async createRecord(input: CreateInput): Promise<Item> {
    this.created.push(input);
    const root = new Uint8Array(39).fill(this.next++);
    const item: Item = { root, latest: root, author: this.myPubKey, timestamp: this.next, deleted: false,
      record: { kind: input.kind, creator: this.myPubKey, edit: input.edit, people: input.people, content: input.content } };
    this.createdItems.push(item);
    return item;
  }

  async updateRecord(input: UpdateInput): Promise<Item> {
    this.updated.push(input);
    const latest = new Uint8Array(39).fill(this.next++);
    // A record this fake created keeps its kind, creator and edit rule, as the zome does.
    const first = this.createdItems.find((i) => encodeHashToBase64(i.root) === encodeHashToBase64(input.root));
    return { root: input.root, latest, author: this.myPubKey, timestamp: this.next, deleted: false,
      record: { kind: first?.record.kind ?? 'event', creator: first?.record.creator ?? this.myPubKey, edit: first?.record.edit ?? 'Anyone',
        people: input.people, content: input.content } };
  }

  async deleteRecord(revision: ActionHash) {
    this.deleted.push(revision);
  }

  async notify(peers: unknown[], signal: TempoSignal) {
    this.notified.push({ peers, signal });
  }

  async announce(items: Item[]) {
    this.announced.push(items);
    this.emit({ type: 'Saved', items });
  }

  onSignal(cb: (s: TempoSignal) => void) {
    this.handlers.push(cb);
    return () => {
      this.handlers = this.handlers.filter((h) => h !== cb);
    };
  }

  emit(s: TempoSignal) {
    this.handlers.forEach((h) => h(s));
  }
}

export function makeItem(rootByte: number, timestamp: number, content: object, deleted = false): Item {
  const root = new Uint8Array(39).fill(rootByte);
  return { root, latest: root, author: root, timestamp, deleted,
    record: { kind: 'event', creator: root, edit: 'Anyone', people: [], content: JSON.stringify(content) } };
}
