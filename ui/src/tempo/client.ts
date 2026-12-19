import {
  SignalType,
  type ActionHash,
  type AgentPubKey,
  type AppClient,
  type CellId,
  type DnaHash,
  CellType,
} from '@holochain/client';
import { toPlain } from '../plain';

export type EditRule = 'Creator' | 'People' | 'Anyone';

export interface TempoRecord {
  kind: string;
  creator: AgentPubKey;
  edit: EditRule;
  people: AgentPubKey[];
  content: string;
}

/** One record as the zome resolves it: the winning revision of its update tree. */
export interface Item {
  root: ActionHash;
  latest: ActionHash;
  author: AgentPubKey;
  /** Microseconds since the epoch. */
  timestamp: number;
  record: TempoRecord;
  deleted: boolean;
  /** Every revision of the update tree that the read found. */
  revisions?: ActionHash[];
  /** Set on an item made from a peer signal before any read has returned it. */
  provisional?: boolean;
}

/**
 * `Changed`: a peer's write, sent to this node. `Saved`: this person's own write, emitted on this
 * node by `announce`, which reaches every window of the person.
 */
export type TempoSignal = { type: 'Changed'; items: Item[]; from?: AgentPubKey } | { type: 'Saved'; items: Item[] };

export type CellRef = { role_name: string } | { cell_id: CellId };

export interface CreateInput {
  kind: string;
  edit: EditRule;
  people: AgentPubKey[];
  content: string;
  buckets: string[];
  related_to: ActionHash[];
}

export interface UpdateInput {
  root: ActionHash;
  previous: ActionHash;
  people: AgentPubKey[];
  content: string;
  add_buckets: string[];
}

const ZOME_NAME = 'tempo';

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** The tempo zome of one cell. */
export class TempoClient {
  constructor(
    public client: AppClient,
    public cell: CellRef,
  ) {}

  private dna?: Promise<DnaHash>;

  /** The DNA hash of the cell, read once from the app info. */
  dnaHash(): Promise<DnaHash> {
    this.dna ??= this.findDnaHash().catch((e) => {
      this.dna = undefined;
      throw e;
    });
    return this.dna;
  }

  private async findDnaHash(): Promise<DnaHash> {
    if ('cell_id' in this.cell) return this.cell.cell_id[0];
    const info = await this.client.appInfo();
    const cell = info?.cell_info[this.cell.role_name]?.find((c) => c.type === CellType.Provisioned);
    if (!cell) throw new Error(`No cell for role ${this.cell.role_name}`);
    return (cell.value as { cell_id: CellId }).cell_id[0];
  }

  get myPubKey(): AgentPubKey {
    return this.client.myPubKey;
  }

  private call<T>(fn_name: string, payload: unknown): Promise<T> {
    return this.client.callZome({
      ...this.cell,
      zome_name: ZOME_NAME,
      fn_name,
      // Moss clones the payload across an iframe bridge, which fails on proxies.
      payload: toPlain(payload),
    } as any) as Promise<T>;
  }

  createRecord(input: CreateInput): Promise<Item> {
    return this.call('create_record', input);
  }

  updateRecord(input: UpdateInput): Promise<Item> {
    return this.call('update_record', input);
  }

  deleteRecord(revision: ActionHash): Promise<void> {
    return this.call('delete_record', revision);
  }

  // Reads are local by default: gossip brings the data as fast as a network read in an
  // unsharded DHT, and a network read waits when no peer answers. Pass `local = false` only
  // when a read must ask other peers, for example once Holochain shards the DHT.

  getItem(root: ActionHash, local = true): Promise<Item | null> {
    return this.call('get_item', { input: root, local });
  }

  getBucket(bucket: string, local = true): Promise<Item[]> {
    return this.call('get_bucket', { input: bucket, local });
  }

  getRelated(base: ActionHash, kind: string, local = true): Promise<Item[]> {
    return this.call('get_related', { input: { base, kind }, local });
  }

  notify(peers: AgentPubKey[], signal: TempoSignal): Promise<void> {
    return this.call('notify', { peers, signal });
  }

  /** Tells every window of this person, on this node, about the items of their own write. */
  announce(items: Item[]): Promise<void> {
    return this.call('announce', items);
  }

  /** Calls `cb` for each Changed or Saved signal of this cell's tempo zome. Returns the unsubscribe function. */
  onSignal(cb: (signal: TempoSignal) => void): () => void {
    return this.client.on('signal', (signal: any) => {
      if (signal.type !== SignalType.App) return;
      const value = signal.value;
      if (value.zome_name !== ZOME_NAME) return;
      if ('cell_id' in this.cell && value.cell_id && !sameBytes(value.cell_id[0], this.cell.cell_id[0])) return;
      const payload = value.payload;
      if (payload && typeof payload === 'object' && (payload.type === 'Changed' || payload.type === 'Saved') && Array.isArray(payload.items)) {
        cb(payload as TempoSignal);
      }
    }) as unknown as () => void;
  }
}

/** Whether `me` has the edit right on `record`. The same rule the integrity zome enforces. */
export function mayEdit(record: TempoRecord, me: AgentPubKey): boolean {
  if (sameBytes(record.creator, me)) return true;
  if (record.edit === 'Anyone') return true;
  if (record.edit === 'People') return record.people.some((p) => sameBytes(p, me));
  return false;
}
