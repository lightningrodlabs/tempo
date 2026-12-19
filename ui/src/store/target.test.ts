import { describe, expect, it } from 'vitest';
import { shownGroups, startGroup } from './target';

const groups = [{ meta: { id: 'a' } }, { meta: { id: 'b' } }, { meta: { id: 'c' } }];
const ids = (list: { meta: { id: string } }[]) => list.map((g) => g.meta.id);

describe('shownGroups', () => {
  it('leaves out the groups the filter hides', () => {
    expect(ids(shownGroups(groups, ['b']))).toEqual(['a', 'c']);
  });
  it('gives all groups when the filter hides every one', () => {
    expect(ids(shownGroups(groups, ['a', 'b', 'c']))).toEqual(['a', 'b', 'c']);
  });
});

describe('startGroup', () => {
  it('starts on the last group when it is shown', () => {
    expect(startGroup(shownGroups(groups, []), 'b')).toBe('b');
  });
  it('starts on the first shown group when the last one is hidden', () => {
    expect(startGroup(shownGroups(groups, ['a', 'b']), 'b')).toBe('c');
  });
  it('starts on the first shown group when there is no last one', () => {
    expect(startGroup(shownGroups(groups, ['a']), null)).toBe('b');
  });
});
