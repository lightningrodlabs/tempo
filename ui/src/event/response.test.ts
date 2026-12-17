import { describe, expect, it } from 'vitest';
import { encodeHashToBase64 } from '@holochain/client';
import type { Item } from '../tempo/client';
import { parseResponse, statusOf } from './response';

const me = new Uint8Array(39).fill(1);
const other = new Uint8Array(39).fill(2);
const eventRoot = new Uint8Array(39).fill(9);
const rootB64 = encodeHashToBase64(eventRoot);
let n = 50;

function response(author: Uint8Array, timestamp: number, status: string, occurrence?: string): Item {
  const root = new Uint8Array(39).fill(n++);
  return {
    root, latest: root, author, timestamp, deleted: false,
    record: { kind: 'response', creator: author, edit: 'Creator', people: [], content: JSON.stringify({ v: 1, event: rootB64, status, occurrence }) },
  };
}

describe('parseResponse', () => {
  it('reads a response', () => {
    expect(parseResponse(JSON.stringify({ v: 1, event: rootB64, status: 'maybe' }))).toEqual({ v: 1, event: rootB64, status: 'maybe' });
  });
  it('rejects an unknown status', () => {
    expect(parseResponse(JSON.stringify({ v: 1, event: rootB64, status: 'perhaps' }))).toBeUndefined();
    expect(parseResponse('{')).toBeUndefined();
    expect(parseResponse(JSON.stringify({ v: 1, status: 'maybe' }))).toBeUndefined();
  });
});

describe('statusOf', () => {
  it('an occurrence answer beats the series answer', () => {
    const list = [response(me, 5, 'accepted'), response(me, 1, 'declined', '2027-01-05T09:00')];
    expect(statusOf(list, rootB64, me, '2027-01-05T09:00')).toBe('declined');
    expect(statusOf(list, rootB64, me, '2027-01-06T09:00')).toBe('accepted');
    expect(statusOf(list, rootB64, me)).toBe('accepted');
  });

  it('the newest answer wins', () => {
    expect(statusOf([response(me, 1, 'accepted'), response(me, 2, 'maybe')], rootB64, me)).toBe('maybe');
  });

  it('an answer by someone else does not count', () => {
    expect(statusOf([response(other, 1, 'accepted')], rootB64, me)).toBeUndefined();
    const forged = { ...response(me, 1, 'accepted'), author: other };
    expect(statusOf([forged], rootB64, me)).toBeUndefined();
  });

  it('an answer to the series a split came from counts', () => {
    const list = [response(me, 1, 'declined')];
    expect(statusOf(list, ['uhCkkNEWROOT', rootB64], me)).toBe('declined');
  });

  it('a deleted answer does not count', () => {
    expect(statusOf([{ ...response(me, 1, 'accepted'), deleted: true }], rootB64, me)).toBeUndefined();
  });
});
