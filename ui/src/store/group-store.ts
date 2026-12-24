import { decodeHashFromBase64, encodeHashToBase64, type AgentPubKey } from '@holochain/client';
import { get, writable, type Readable, type Writable } from 'svelte/store';
import type { EditRule, Item, TempoClient } from '../tempo/client';
import { parseEvent, serializeEvent, type EventContent } from '../event/model';
import { bucketsFor } from '../event/time';
import { isRepeating } from '../event/repeat';
import type { Plan } from '../event/scope';
import { answerRoot, responsesOf, successorAnswerRoots, type Status } from '../event/response';
import { followForward, successorBucket } from '../event/forward';
import type { ActionHash, DnaHash } from '@holochain/client';
import { covers } from './revision';
import { coalesce, SIGNAL_GAP_MS } from './sync';
import { signalTargets, type Statuses } from './presence';

/** The most items in one signal. */
export const SIGNAL_CHUNK = 20;
/** The most items taken from one received signal. */
export const SIGNAL_MAX_ITEMS = 100;

/** The members of a group, as its profiles know them. */
export interface Directory {
  members(): Promise<AgentPubKey[]>;
  nickname(agent: AgentPubKey): Promise<string | undefined>;
  /** The profile picture as a data URL, if the member has one. */
  avatar?(agent: AgentPubKey): Promise<string | undefined>;
  /** The last presence Moss reported, or undefined where Moss gives none. */
  online?(): Statuses | undefined;
}

export interface GroupMeta {
  id: string;
  name: string;
  color: string;
  /** The group's icon from Moss, when it has one. */
  icon?: string;
}

const KIND = 'event';

const invited = (people: AgentPubKey[]) => people.map((a) => `invited.${encodeHashToBase64(a)}`);
const sameKey = (a: AgentPubKey, b: AgentPubKey) => encodeHashToBase64(a) === encodeHashToBase64(b);
const samePeople = (a: AgentPubKey[], b: AgentPubKey[]) =>
  a.length === b.length && a.every((p, i) => sameKey(p, b[i]));

/** JSON with the keys of each object sorted, so two contents compare by value. */
function canonical(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(canonical).join(',')}]`;
  if (x && typeof x === 'object') {
    const entries = Object.entries(x).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(x);
}

/** Whether the stored `json` already holds `e`. */
const sameContent = (json: string, e: EventContent) => canonical(JSON.parse(json)) === canonical(JSON.parse(serializeEvent(e, json)));

/** The buckets of an event: the repeating bucket, or one per UTC month that it touches. */
/** The copy of `item` that the store holds now, or `item` itself if the store no longer has its root. */
export function currentItem(items: Map<string, Item>, item: Item): Item {
  return items.get(encodeHashToBase64(item.root)) ?? item;
}

/**
 * Whether the record changed since an editor opened it at revision `opened`: `current`, the
 * store's copy, has another latest revision or is deleted. A provisional item that a read
 * confirms keeps its latest revision, so that is not a change.
 */
export function changedSince(opened: ActionHash, current: Item): boolean {
  return current.deleted || encodeHashToBase64(current.latest) !== encodeHashToBase64(opened);
}

/** The bucket that holds every repeating event, whatever its dates. */
export const REPEATING_BUCKET = `${KIND}.repeating`;

export function eventBuckets(e: EventContent): string[] {
  return isRepeating(e) ? [REPEATING_BUCKET] : bucketsFor(KIND, e);
}
/** How long a signal item shows without a read that confirms it. */
const OVERLAY_MS = 60_000;
/** When to read a signaled record, in ms after the signal, until a read confirms it. */
const CONFIRM_MS = [2_000, 10_000, 30_000, 55_000];
/** How often a visible page reads every watched bucket. */
const REFRESH_MS = 30_000;
/** How often a hidden page reads them. */
const HIDDEN_REFRESH_MS = 120_000;

/** A caller of `refresh`, waiting for the run that reads for it. */
interface Waiter {
  resolve: () => void;
  reject: (e: unknown) => void;
}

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
  /** The timer that publishes again when the overlay of a root expires. One per root. */
  private expiry = new Map<string, ReturnType<typeof setTimeout>>();
  /** Items as reads and own writes resolved them, without signal items. */
  private _confirmed: Writable<Map<string, Item>> = writable(new Map());
  confirmed: Readable<Map<string, Item>> = this._confirmed;
  /** Whether the page is on screen. Replaced in tests. */
  visible: () => boolean = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

  /** What each watcher reads. */
  private interests = new Set<() => string[]>();
  private stopSync: (() => void) | undefined;
  private reader: ReturnType<typeof coalesce<boolean>> | undefined;
  /** Callers of `refresh` whose run has not started. */
  private pending: Waiter[] = [];
  /** Counts stops of the sync, so work that began before a stop can tell. */
  private epoch = 0;
  /** When the last read began. */
  private lastRead = 0;
  /** Timers that read signaled records until a read confirms them. */
  private confirmTimers = new Set<ReturnType<typeof setTimeout>>();

  constructor(
    public meta: GroupMeta,
    public client: TempoClient,
    public directory: Directory,
  ) {}

  /** The DNA hash of this group's cell. */
  dnaHash(): Promise<DnaHash> {
    return this.client.dnaHash();
  }

  /** The other members who are online, or all of them while no status is known. They get the signals. */
  private async peers(): Promise<AgentPubKey[]> {
    const others = (await this.directory.members()).filter((a) => !sameKey(a, this.client.myPubKey));
    return signalTargets(others, encodeHashToBase64, this.directory.online?.());
  }

  /** Items of own writes that wait for the end of the outermost `batch`. */
  private queued: Item[] = [];
  /** How many `batch` calls are open. */
  private depth = 0;

  private publish(): void {
    const map = new Map(this.resolved);
    for (const [key, o] of this.overlays) {
      if (this.now() - o.at > OVERLAY_MS) this.dropOverlay(key);
      else map.set(key, { ...o.item, provisional: true });
    }
    this._confirmed.set(new Map(this.resolved));
    this._items.set(map);
  }

  private dropOverlay(key: string): void {
    this.overlays.delete(key);
    clearTimeout(this.expiry.get(key));
    this.expiry.delete(key);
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
      if (o && covers(item, o.item)) this.dropOverlay(key);
    }
    this.publish();
  }

  /**
   * Shows items from a peer signal until a read includes their revision, or for 60 s. Takes at
   * most SIGNAL_MAX_ITEMS items. Returns the items it shows.
   */
  mergeSignal(items: Item[], from?: AgentPubKey): Item[] {
    if (items.length > SIGNAL_MAX_ITEMS) {
      console.warn(`[Tempo] a signal has ${items.length} items, only the first ${SIGNAL_MAX_ITEMS} are taken`);
      items = items.slice(0, SIGNAL_MAX_ITEMS);
    }
    const kept: Item[] = [];
    for (const item of items) {
      // The sender wrote what it signals, except a delete, which another editor may make.
      if (from && !item.deleted && encodeHashToBase64(item.author) !== encodeHashToBase64(from)) continue;
      const key = encodeHashToBase64(item.root);
      const have = this.resolved.get(key);
      if (have && covers(have, item)) continue;
      const shown = this.overlays.get(key);
      if (shown && covers(shown.item, item)) continue;
      this.overlays.set(key, { item, at: this.now() });
      kept.push(item);
      clearTimeout(this.expiry.get(key));
      this.expiry.set(
        key,
        setTimeout(() => {
          this.expiry.delete(key);
          this.publish();
        }, OVERLAY_MS + 1),
      );
    }
    this.publish();
    return kept;
  }

  async loadMonths(buckets: string[]): Promise<void> {
    const since = this.seq;
    const results = await Promise.all(buckets.map((b) => this.client.getBucket(b)));
    this.merge(results.flat(), since);
  }

  /** Signals `item` to the peers, or queues it while a `batch` is open. */
  private async tell(item: Item): Promise<void> {
    this.queued.push(item);
    if (this.depth === 0) await this.flush();
  }

  /** Sends the queued items to the online peers, in signals of at most SIGNAL_CHUNK items. */
  private async flush(): Promise<void> {
    const items = this.queued;
    this.queued = [];
    if (items.length === 0) return;
    // This person's other windows first: they are on this node and need no peer list.
    for (let i = 0; i < items.length; i += SIGNAL_CHUNK) {
      try {
        await this.client.announce(items.slice(i, i + SIGNAL_CHUNK));
      } catch (e) {
        console.warn('[Tempo] announce failed', e);
      }
    }
    try {
      const peers = await this.peers();
      for (let i = 0; i < items.length; i += SIGNAL_CHUNK) {
        try {
          await this.client.notify(peers, { type: 'Changed', items: items.slice(i, i + SIGNAL_CHUNK) });
        } catch (e) {
          console.warn('[Tempo] notify failed', e);
        }
      }
    } catch (e) {
      console.warn('[Tempo] notify failed', e);
    }
  }

  /**
   * Runs `fn`, whose writes queue their signals. At the end the peers are resolved once and the
   * items go out in chunks. A nested call joins the outer one. If `fn` throws, the writes that
   * succeeded still signal, then the error is thrown again.
   */
  async batch<T>(fn: () => Promise<T>): Promise<T> {
    this.depth++;
    try {
      return await fn();
    } finally {
      this.depth--;
      if (this.depth === 0) await this.flush();
    }
  }

  /** Creates an event with `e.uid`, or a new uid. `buckets` are extra buckets to link it into. */
  async createEvent(e: EventContent, opts: { edit?: EditRule; people?: AgentPubKey[]; buckets?: string[] } = {}): Promise<Item> {
    const content: EventContent = { ...e, uid: e.uid ?? crypto.randomUUID() };
    const item = await this.client.createRecord({
      kind: KIND,
      edit: opts.edit ?? 'Anyone',
      people: opts.people ?? [],
      content: serializeEvent(content),
      buckets: [...eventBuckets(e), ...(e.everyone ? [] : invited(opts.people ?? [])), ...(opts.buckets ?? [])],
      related_to: [],
    });
    this.wrote(item);
    this.merge([item]);
    await this.tell(item);
    return item;
  }

  /** Updates the event. The uid, `replaces` and `answerRoots` of the record stay when `e` leaves them out. */
  async updateEvent(item: Item, e: EventContent, people: AgentPubKey[] = item.record.people): Promise<Item> {
    const old = parseEvent(item.record.content);
    const identity = { uid: e.uid ?? old?.uid, replaces: e.replaces ?? old?.replaces, answerRoots: e.answerRoots ?? old?.answerRoots };
    const have = new Set([...(old ? eventBuckets(old) : []), ...(old?.everyone ? [] : invited(item.record.people))]);
    const want = [...eventBuckets(e), ...(e.everyone ? [] : invited(people))];
    const updated = await this.client.updateRecord({
      root: item.root,
      previous: item.latest,
      people,
      content: serializeEvent({ ...e, ...identity }, item.record.content),
      add_buckets: want.filter((b) => !have.has(b)),
    });
    this.wrote(updated);
    this.merge([updated]);
    await this.tell(updated);
    return updated;
  }

  /** Creates a record of `kind` with no people. The rule is Creator unless `edit` gives another. */
  async createOther(kind: string, content: string, buckets: string[], edit: EditRule = 'Creator'): Promise<Item> {
    const item = await this.client.createRecord({ kind, edit, people: [], content, buckets, related_to: [] });
    this.wrote(item);
    this.merge([item]);
    await this.tell(item);
    return item;
  }

  /** Updates a record of any kind. */
  async updateOther(item: Item, content: string, addBuckets: string[]): Promise<Item> {
    const updated = await this.client.updateRecord({
      root: item.root,
      previous: item.latest,
      people: item.record.people,
      content,
      add_buckets: addBuckets,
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
  apply(item: Item, plan: Plan, people: AgentPubKey[] = item.record.people): Promise<void> {
    return this.batch(async () => {
      if (plan.remove) {
        await this.deleteEvent(item);
        return;
      }
      // The new series is written first, so a failed create leaves the old series whole.
      if (plan.create) {
        // The new series keeps the root of the first series, so answers to it still count.
        const root = encodeHashToBase64(item.root);
        const splitFrom = plan.create.splitFrom ?? answerRoot(item);
        await this.createEvent(
          { ...plan.create, splitFrom, uid: crypto.randomUUID(), replaces: root, answerRoots: successorAnswerRoots(item) },
          { edit: item.record.edit, people, buckets: [successorBucket(root)] },
        );
      }
      if (plan.update) await this.updateEvent(item, plan.update, people);
    });
  }

  /**
   * Replaces `item` with a new record that has `e`, the edit rule and the people of `opts`. A
   * record's rule never changes, so a new rule needs a new record. The new record keeps the
   * uid, counts the answers to the old one and links from the old root's successor bucket.
   * Then the old record is deleted. The writes signal together. Only the creator of `item` can
   * replace it. A retry after a failed delete reuses the new record that the first try wrote,
   * if it has the same rule. A new record of an earlier try with another rule is deleted.
   */
  replace(item: Item, e: EventContent, opts: { edit: EditRule; people: AgentPubKey[] }): Promise<Item> {
    return this.batch(async () => {
      if (!sameKey(item.record.creator, this.client.myPubKey)) throw new Error('Only the organizer can change who can change this event');
      const root = encodeHashToBase64(item.root);
      const uid = parseEvent(item.record.content)?.uid;
      const content: EventContent = {
        ...e,
        uid: uid ?? e.uid,
        replaces: root,
        splitFrom: answerRoot(item),
        answerRoots: successorAnswerRoots(item),
      };
      const earlier = uid ? await this.ownReplacements(root, uid) : [];
      // An earlier try with another rule left a record that this replace does not use.
      for (const stale of earlier.filter((i) => i.record.edit !== opts.edit)) await this.deleteEvent(stale);
      let next = earlier.find((i) => i.record.edit === opts.edit);
      if (!next) {
        next = await this.createEvent(content, { edit: opts.edit, people: opts.people, buckets: [successorBucket(root)] });
      } else if (!sameContent(next.record.content, content) || !samePeople(next.record.people, opts.people)) {
        // Edits made between the failed try and this one are kept.
        next = await this.updateEvent(next, content, opts.people);
      }
      await this.deleteEvent(item);
      return next;
    });
  }

  /**
   * The live records of mine that earlier tries to `replace` `root` wrote, as a local read of the
   * successor bucket finds them. They have the old record's uid. A split-off series also
   * replaces `root`, but it has a new uid.
   */
  private async ownReplacements(root: string, uid: string): Promise<Item[]> {
    const found = (await this.client.getBucket(successorBucket(root))).filter((i) => {
      if (i.deleted || i.record.kind !== KIND || !sameKey(i.record.creator, this.client.myPubKey)) return false;
      const c = parseEvent(i.record.content);
      return c?.replaces === root && c.uid === uid;
    });
    this.merge(found);
    return found;
  }

  /**
   * The root that a link to `root` should open now, for `occurrence` if given. Follows the
   * successor buckets with local reads.
   */
  async current(root: ActionHash, occurrence?: string): Promise<ActionHash> {
    const deleted = async (r: string) => {
      const known = this.resolved.get(r);
      if (known) return known.deleted;
      return !!(await this.client.getItem(decodeHashFromBase64(r)))?.deleted;
    };
    const found = await followForward(
      encodeHashToBase64(root),
      (r) => this.client.getBucket(successorBucket(r)),
      occurrence,
      deleted,
    );
    return decodeHashFromBase64(found);
  }

  /** Reads the item `root` locally and shows it. Returns it, or null when the cell does not hold it. */
  async loadItem(root: ActionHash): Promise<Item | null> {
    const since = this.seq;
    const item = await this.client.getItem(root);
    if (item) this.merge([item], since);
    return item;
  }

  /** Loads the responses to the event `root`. */
  async loadResponses(root: ActionHash): Promise<void> {
    this.merge(await this.client.getRelated(root, 'response'));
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
  private isConfirmed(item: Item): boolean {
    const have = this.resolved.get(encodeHashToBase64(item.root));
    return !!have && covers(have, item);
  }

  /**
   * Reads each signaled root a few times, until a read returns it, so it does not drop when
   * its 60 s overlay ends. Gossip usually brings the record within seconds.
   */
  private confirm(items: Item[]): void {
    const timers = this.confirmTimers;
    for (const item of items) {
      const attempt = (i: number) => {
        const epoch = this.epoch;
        const t = setTimeout(async () => {
          timers.delete(t);
          if (this.isConfirmed(item)) return;
          try {
            const since = this.seq;
            const read = await this.client.getItem(item.root);
            if (read) this.merge([read], since);
          } catch (e) {
            console.warn('[Tempo] could not read a signaled record', e);
          }
          if (epoch !== this.epoch) return;
          if (!this.isConfirmed(item) && i + 1 < CONFIRM_MS.length) attempt(i + 1);
        }, CONFIRM_MS[i] - (CONFIRM_MS[i - 1] ?? 0));
        timers.add(t);
      };
      attempt(0);
    }
  }

  /** The buckets of every watcher, and the viewer's responses, without repeats. */
  private buckets(): string[] {
    const all = new Set<string>();
    for (const interest of this.interests) interest().forEach((b) => all.add(b));
    all.add(`response.${encodeHashToBase64(this.client.myPubKey)}`);
    return [...all];
  }

  private async readAll(): Promise<void> {
    const waiters = this.pending;
    this.pending = [];
    this.lastRead = Date.now();
    try {
      const since = this.seq;
      const results = await Promise.all(this.buckets().map((b) => this.client.getBucket(b)));
      this.merge(results.flat(), since);
      waiters.forEach((x) => x.resolve());
    } catch (e) {
      waiters.forEach((x) => x.reject(e));
    }
  }

  private request(spaced: boolean): Promise<void> {
    this.reader ??= coalesce<boolean>(
      () => this.readAll(),
      () => true,
      SIGNAL_GAP_MS,
    );
    return new Promise<void>((resolve, reject) => {
      this.pending.push({ resolve, reject });
      this.reader!.request(true, spaced);
    });
  }

  /** One read of the buckets of all watchers and the viewer's responses. Calls are coalesced. */
  refresh(): Promise<void> {
    return this.request(false);
  }

  /**
   * Registers the buckets that `interest` names (asked at each read). The first watch starts
   * the signal subscription and the timed reads. The last unwatch stops them and every timer.
   */
  watch(interest: () => string[]): () => void {
    this.interests.add(interest);
    if (this.interests.size === 1) this.startSync();
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.interests.delete(interest);
      if (this.interests.size === 0) this.stopSyncing();
    };
  }

  private startSync(): void {
    const unsubscribe = this.client.onSignal((s) => {
      // This person's own write, from another window: it is on this node already.
      if (s.type === 'Saved') return this.merge(s.items);
      this.confirm(this.mergeSignal(s.items, s.from));
      this.request(true).catch((e) => console.warn('[Tempo] signal read failed', e));
    });
    this.lastRead = Date.now();
    const timer = setInterval(() => {
      if (this.visible() || Date.now() - this.lastRead >= HIDDEN_REFRESH_MS) this.refresh().catch((e) => console.warn('[Tempo] read failed', e));
    }, REFRESH_MS);
    const onVisible = () => {
      if (this.visible()) this.refresh().catch((e) => console.warn('[Tempo] read failed', e));
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
    this.stopSync = () => {
      unsubscribe();
      clearInterval(timer);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
    };
  }

  private stopSyncing(): void {
    this.stopSync?.();
    this.stopSync = undefined;
    this.confirmTimers.forEach(clearTimeout);
    this.confirmTimers.clear();
    this.expiry.forEach(clearTimeout);
    this.expiry.clear();
    this.reader?.stop();
    this.reader = undefined;
    // Callers still waiting for a run that will not start are released.
    this.pending.forEach((x) => x.resolve());
    this.pending = [];
    this.epoch++;
  }
}
