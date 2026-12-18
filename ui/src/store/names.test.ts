import { describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { encodeHashToBase64 } from '@holochain/client';
import { GroupStore, type Directory } from './group-store';
import { FakeTempo } from './fake';
import { memberNames } from './names';

const key = (n: number) => new Uint8Array(39).fill(n);

function group(id: string, directory: Directory) {
  return new GroupStore({ id, name: id, color: '#000' }, new FakeTempo().asClient(), directory);
}

describe('memberNames', () => {
  it('memberNames holds the nicknames of two groups, and skips a group whose directory throws', async () => {
    const nick = (names: Record<number, string>) => async (a: Uint8Array) => names[a[0]];
    const a = group('a', { members: async () => [key(2), key(3)], nickname: nick({ 2: 'Ann', 3: 'Bo' }) });
    const b = group('b', { members: async () => [key(4), key(5)], nickname: nick({ 4: 'Cy' }) });
    const members = vi.fn(async () => { throw new Error('offline'); });
    const c = group('c', { members, nickname: async () => 'never' });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const names = memberNames([a, b, c]);
    const stop = names.subscribe(() => {});
    await vi.waitFor(() => expect(get(names).size).toBe(3));
    expect(Object.fromEntries(get(names))).toEqual({
      [encodeHashToBase64(key(2))]: 'Ann',
      [encodeHashToBase64(key(3))]: 'Bo',
      [encodeHashToBase64(key(4))]: 'Cy',
    });
    expect(error).toHaveBeenCalled();
    stop();
    names.subscribe(() => {})();
    expect(members).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });
});
