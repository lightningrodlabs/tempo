import { describe, expect, it } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { makeItem } from '../store/fake';
import { matchEvents, searchBuckets, uniqueItems } from './search';

const dna = new Uint8Array(39).fill(9);
const options = { limit: 10, maxMatchesPerHit: 3 };
const base = { v: 1, tags: [], start: '2027-03-01T10:00', end: '2027-03-01T11:00', tz: 'UTC' };
const ev = (extra: object) => ({ ...base, title: 'Talk', ...extra });

describe('matchEvents', () => {
  it('sets lastModified in milliseconds from the microsecond timestamp', () => {
    const hits = matchEvents([makeItem(1, 5_000_123, ev({ title: 'Garden' }))], dna, 'garden', options);
    expect(hits[0].lastModified).toBe(5000);
  });

  it('matches the title with no matches, ignoring case', () => {
    const hits = matchEvents([makeItem(1, 1, ev({ title: 'Garden Party' }))], dna, 'garden', options);
    expect(hits).toHaveLength(1);
    expect(hits[0].assetInfo.name).toBe('Garden Party');
    expect(hits[0].matches).toBeUndefined();
    expect(hits[0].wal.hrl[1]).toEqual(new Uint8Array(39).fill(1));
  });

  it('labels a match in the location, description or a tag', () => {
    const items = [
      makeItem(1, 3, ev({ location: 'Old Mill' })),
      makeItem(2, 2, ev({ description: 'Bring a mill token' })),
      makeItem(3, 1, ev({ tags: ['mill-talk'] })),
    ];
    const hits = matchEvents(items, dna, 'MILL', options);
    expect(hits.map((h) => h.matches?.[0].label)).toEqual(['Location', 'Description', 'Tags']);
    expect(hits[0].matches?.[0].snippet.match.toLowerCase()).toBe('mill');
  });

  it('skips deleted, other kinds and unparsable items', () => {
    const other = makeItem(2, 1, ev({}));
    other.record.kind = 'note';
    const bad = makeItem(3, 1, ev({}));
    bad.record.content = 'not json';
    expect(matchEvents([makeItem(1, 1, ev({}), true), other, bad], dna, 'talk', options)).toEqual([]);
  });

  it('gives newest first, within the limit and the matches per hit', () => {
    const items = [1, 2, 3].map((n) => makeItem(n, n * 1000, ev({ title: `Talk ${n}` })));
    expect(matchEvents(items, dna, 'talk', { ...options, limit: 2 }).map((h) => h.assetInfo.name)).toEqual(['Talk 3', 'Talk 2']);
    const many = makeItem(1, 1, ev({ location: 'x', description: 'x', tags: ['x'] }));
    const [hit] = matchEvents([many], dna, 'x', { limit: 5, maxMatchesPerHit: 2 });
    expect(hit.matches).toHaveLength(2);
    expect(hit.matchCount).toBe(3);
  });

  it('gives nothing for an empty or blank filter', () => {
    const items = [makeItem(1, 1, ev({}))];
    expect(matchEvents(items, dna, '', options)).toEqual([]);
    expect(matchEvents(items, dna, '   ', options)).toEqual([]);
  });
});

describe('searchBuckets', () => {
  it('spans 12 months each way and adds the repeating bucket', () => {
    const buckets = searchBuckets(Temporal.PlainDate.from('2027-03-15'));
    expect(buckets).toHaveLength(26);
    expect(buckets.at(-1)).toBe('event.repeating');
    expect(new Set(buckets).size).toBe(26);
  });
});

describe('uniqueItems', () => {
  it('keeps one item per root, as one item can be in several month buckets', () => {
    const a = makeItem(1, 1, { title: 'a' });
    const b = makeItem(2, 1, { title: 'b' });
    expect(uniqueItems([[a, b], [a]]).map((i) => i.root[0])).toEqual([1, 2]);
  });
});
