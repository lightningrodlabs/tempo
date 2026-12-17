import { describe, expect, it } from 'vitest';
import { encodeHashToBase64 } from '@holochain/client';
import { followForward } from './forward';
import { makeItem } from '../store/fake';
import type { Item } from '../tempo/client';

const series = (start: string) => ({ v: 1, title: 'Standup', tags: [], start, end: start.replace('10:00', '11:00'), tz: 'UTC', rrule: 'FREQ=DAILY' });
const root = (byte: number) => encodeHashToBase64(new Uint8Array(39).fill(byte));

/** A successor lookup over `links`, from a root to the items that replace it. */
const lookup = (links: Record<string, Item[]>) => async (r: string) => links[r] ?? [];

describe('followForward', () => {
  it('returns the root when it has no successor', async () => {
    expect(await followForward(root(2), lookup({}))).toBe(root(2));
  });

  it('a deleted record moves on, even for an occurrence before the successor', async () => {
    const next = makeItem(3, 2, series('2026-12-20T10:00'));
    const deleted = async (r: string) => r === root(2);
    expect(await followForward(root(2), lookup({ [root(2)]: [next] }), '2026-12-05T10:00', deleted)).toBe(root(3));
  });

  it('a deleted successor moves on to its own successor', async () => {
    const mid = makeItem(3, 2, series('2026-12-10T10:00'), true);
    const last = makeItem(4, 3, series('2026-12-20T10:00'));
    const links = { [root(2)]: [mid], [root(3)]: [last] };
    expect(await followForward(root(2), lookup(links), '2026-12-15T10:00')).toBe(root(4));
  });

  it('a series split twice, with an occurrence in the middle part, returns the middle root', async () => {
    const links = {
      [root(2)]: [makeItem(3, 2, series('2026-12-10T10:00'))],
      [root(3)]: [makeItem(4, 3, series('2026-12-20T10:00'))],
    };
    expect(await followForward(root(2), lookup(links), '2026-12-15T10:00')).toBe(root(3));
    expect(await followForward(root(2), lookup(links), '2026-12-05T10:00')).toBe(root(2));
  });

  it('without an occurrence it returns the last root', async () => {
    const links = {
      [root(2)]: [makeItem(3, 2, series('2026-12-10T10:00'))],
      [root(3)]: [makeItem(4, 3, series('2026-12-20T10:00'))],
    };
    expect(await followForward(root(2), lookup(links))).toBe(root(4));
  });

  it('takes the newest of several successors', async () => {
    const links = { [root(2)]: [makeItem(3, 5, series('2026-12-10T10:00')), makeItem(4, 9, series('2026-12-10T10:00')), makeItem(5, 2, series('2026-12-10T10:00'))] };
    expect(await followForward(root(2), lookup(links))).toBe(root(4));
  });

  it('a loop of two records stops', async () => {
    const links = {
      [root(2)]: [makeItem(3, 2, series('2026-12-10T10:00'))],
      [root(3)]: [makeItem(2, 3, series('2026-12-10T10:00'))],
    };
    const r = await followForward(root(2), lookup(links));
    expect([root(2), root(3)]).toContain(r);
  });

  it('stops after 50 steps', async () => {
    let reads = 0;
    const endless = async (r: string) => {
      reads++;
      const byte = new Uint8Array(39).fill(0);
      byte.set([reads % 256, Math.floor(reads / 256) + 1], 0);
      return [{ ...makeItem(7, reads, series('2026-12-10T10:00')), root: byte }];
    };
    await followForward(root(2), endless);
    expect(reads).toBe(50);
  });
});
