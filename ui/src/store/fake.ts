import type { ActionHash } from '@holochain/client';
import type { CreateInput, Item, TempoClient, TempoSignal, UpdateInput } from '../tempo/client';

/** Test double of TempoClient. Buckets are set by the test. */
export class FakeTempo {
  myPubKey = new Uint8Array(39).fill(1);
  buckets = new Map<string, Item[]>();
  bucketReads: string[] = [];
  created: CreateInput[] = [];
  updated: UpdateInput[] = [];
  deleted: ActionHash[] = [];
  notified: { peers: unknown[]; signal: TempoSignal }[] = [];
  private handlers: ((s: TempoSignal) => void)[] = [];
  private next = 10;

  asClient(): TempoClient {
    return this as unknown as TempoClient;
  }

  async getBucket(bucket: string) {
    this.bucketReads.push(bucket);
    return this.buckets.get(bucket) ?? [];
  }

  async createRecord(input: CreateInput): Promise<Item> {
    this.created.push(input);
    const root = new Uint8Array(39).fill(this.next++);
    return { root, latest: root, author: this.myPubKey, timestamp: this.next, deleted: false,
      record: { kind: input.kind, creator: this.myPubKey, edit: input.edit, people: input.people, content: input.content } };
  }

  async updateRecord(input: UpdateInput): Promise<Item> {
    this.updated.push(input);
    const latest = new Uint8Array(39).fill(this.next++);
    return { root: input.root, latest, author: this.myPubKey, timestamp: this.next, deleted: false,
      record: { kind: 'event', creator: this.myPubKey, edit: 'Anyone', people: input.people, content: input.content } };
  }

  async deleteRecord(revision: ActionHash) {
    this.deleted.push(revision);
  }

  async notify(peers: unknown[], signal: TempoSignal) {
    this.notified.push({ peers, signal });
  }

  onSignal(cb: (s: TempoSignal) => void) {
    this.handlers.push(cb);
    return () => {};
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
