import { describe, expect, it } from 'vitest';
import { covers } from './revision';
import { makeItem } from './fake';

const h = (b: number) => new Uint8Array(39).fill(b);

describe('covers', () => {
  it('is true for the same latest', () => {
    expect(covers(makeItem(5, 1, {}), makeItem(5, 2, {}))).toBe(true);
  });

  it('is true when the read holds the shown revision', () => {
    const read = { ...makeItem(5, 1, {}), latest: h(7), revisions: [h(5), h(6), h(7)] };
    const shown = { ...makeItem(5, 1, {}), latest: h(6) };
    expect(covers(read, shown)).toBe(true);
  });

  it('is false for a delete that the read did not see', () => {
    expect(covers(makeItem(5, 1, {}), makeItem(5, 1, {}, true))).toBe(false);
  });

  it('is false for an unrelated latest', () => {
    const read = { ...makeItem(5, 1, {}), revisions: [h(5)] };
    expect(covers(read, { ...makeItem(5, 1, {}), latest: h(9) })).toBe(false);
  });
});
