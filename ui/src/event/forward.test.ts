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
    expect(await followForward(root(2), lookup(links))).toBe(root(3));
  });

  it('a following split that moves the time later on the same day takes the edited occurrence', async () => {
    const links = { [root(2)]: [makeItem(3, 2, { ...series('2026-12-10T10:00'), start: '2026-12-10T14:00', end: '2026-12-10T15:00' })] };
    expect(await followForward(root(2), lookup(links), '2026-12-10T10:00')).toBe(root(3));
    expect(await followForward(root(2), lookup(links), '2026-12-09T10:00')).toBe(root(2));
  });

  it('after a split into A and B and a rule change of A, an occurrence in B goes to B', async () => {
    // A (root 2) split into B (root 3), then A' (root 4) replaced A, which was deleted.
    const b = makeItem(3, 2, series('2026-12-10T10:00'));
    const aPrime = makeItem(4, 3, series('2026-12-01T10:00'));
    const links = { [root(2)]: [b, aPrime] };
    const deleted = async (r: string) => r === root(2);
    expect(await followForward(root(2), lookup(links), '2026-12-15T10:00', deleted)).toBe(root(3));
    expect(await followForward(root(2), lookup(links), '2026-12-05T10:00', deleted)).toBe(root(4));
  });

  it('among qualifying successors with the same start, the newest wins', async () => {
    const links = { [root(2)]: [makeItem(3, 2, series('2026-12-10T10:00')), makeItem(4, 5, series('2026-12-10T10:00'))] };
    expect(await followForward(root(2), lookup(links), '2026-12-15T10:00')).toBe(root(4));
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
