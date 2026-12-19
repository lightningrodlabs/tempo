import { describe, expect, it } from 'vitest';
import { CellType, SignalType, type AppClient } from '@holochain/client';
import { mayEdit, TempoClient } from './client';

function fakeClient() {
  const calls: any[] = [];
  let handler: ((s: any) => void) | undefined;
  const client = {
    myPubKey: new Uint8Array(39),
    callZome: async (req: any) => {
      calls.push(req);
      return [];
    },
    on: (_e: string, cb: (s: any) => void) => {
      handler = cb;
      return () => {};
    },
  } as unknown as AppClient;
  return { client, calls, emit: (s: any) => handler?.(s) };
}

describe('TempoClient', () => {
  it('calls the tempo zome by role name', async () => {
    const f = fakeClient();
    const c = new TempoClient(f.client, { role_name: 'tempo' });
    await c.getBucket('event.2026-12');
    expect(f.calls[0]).toMatchObject({ role_name: 'tempo', zome_name: 'tempo', fn_name: 'get_bucket' });
  });

  it('reads the DNA hash of the role cell once', async () => {
    const f = fakeClient();
    const dna = new Uint8Array(39).fill(7);
    let reads = 0;
    (f.client as any).appInfo = async () => {
      reads++;
      return {
        cell_info: {
          tempo: [{ type: CellType.Provisioned, value: { cell_id: [dna, new Uint8Array(39)] } }],
        },
      };
    };
    const c = new TempoClient(f.client, { role_name: 'tempo' });
    expect(await c.dnaHash()).toEqual(dna);
    expect(await c.dnaHash()).toEqual(dna);
    expect(reads).toBe(1);
  });

  it('reads locally by default, and from the network only when asked', async () => {
    const f = fakeClient();
    const c = new TempoClient(f.client, { role_name: 'tempo' });
    const root = new Uint8Array(39).fill(3);
    await c.getBucket('event.2026-12');
    await c.getItem(root);
    await c.getRelated(root, 'response');
    await c.getBucket('event.2026-12', false);
    expect(f.calls.map((x: any) => x.payload)).toEqual([
      { input: 'event.2026-12', local: true },
      { input: root, local: true },
      { input: { base: root, kind: 'response' }, local: true },
      { input: 'event.2026-12', local: false },
    ]);
  });

  it('passes only tempo signals of type Changed', () => {
    const f = fakeClient();
    const c = new TempoClient(f.client, { role_name: 'tempo' });
    const got: any[] = [];
    c.onSignal((s) => got.push(s));
    f.emit({ type: SignalType.App, value: { zome_name: 'profiles', payload: { type: 'Changed', items: [] } } });
    f.emit({ type: SignalType.App, value: { zome_name: 'tempo', payload: { type: 'Changed', items: [] } } });
    f.emit({ type: SignalType.App, value: { zome_name: 'tempo', payload: 'junk' } });
    expect(got.length).toBe(1);
  });
});

describe('mayEdit', () => {
  const k = (n: number) => new Uint8Array(39).fill(n);
  const rec = (edit: 'Creator' | 'People' | 'Anyone', people: Uint8Array[]) =>
    ({ kind: 'event', creator: k(1), edit, people, content: '{}' }) as any;
  it.each([
    ['Creator', [], 1, true],
    ['Creator', [k(2)], 2, false],
    ['People', [k(2)], 2, true],
    ['People', [k(2)], 3, false],
    ['Anyone', [], 3, true],
  ] as const)('%s with people %j for agent %i is %s', (edit, people, me, ok) => {
    expect(mayEdit(rec(edit, people as any), k(me))).toBe(ok);
  });
});
