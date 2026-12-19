import { describe, expect, it } from 'vitest';
import { NULL_HASH, type WAL } from '@theweave/api';
import { eventWal, parseLink, scheduleXView, viewName, viewWal, type ViewName } from './links';
import { FOUR_DAYS } from '../event/four-days';

const dna = new Uint8Array(39).fill(1);
const root = new Uint8Array(39).fill(2);

function viewWithContext(context: unknown): WAL {
  return { hrl: [dna, NULL_HASH], context } as WAL;
}

describe('links', () => {
  it('round-trips an event link, with and without an occurrence', () => {
    expect(parseLink(eventWal(dna, root, '2027-03-01'))).toEqual({ kind: 'event', root, occurrence: '2027-03-01' });
    const wal = eventWal(dna, root);
    expect(wal.context).toBeUndefined();
    expect(parseLink(wal)).toEqual({ kind: 'event', root, occurrence: undefined });
  });

  it('makes a view link with the null hash', () => {
    const wal = viewWal(dna, 'week', '2027-03-01');
    expect(wal.hrl[1]).toEqual(NULL_HASH);
    expect(parseLink(wal)).toEqual({ kind: 'view', view: 'week', date: '2027-03-01' });
  });

  it('rejects bad view links', () => {
    expect(parseLink(viewWithContext({ view: 'year', date: '2027-03-01' }))).toBeUndefined();
    expect(parseLink(viewWithContext({ view: 'week', date: '2027-13-45' }))).toBeUndefined();
    expect(parseLink(viewWithContext({ view: 'week', date: 'soon' }))).toBeUndefined();
    expect(parseLink(viewWithContext(undefined))).toBeUndefined();
  });

  it('returns undefined for malformed WALs without throwing', () => {
    expect(parseLink({ context: {} } as unknown as WAL)).toBeUndefined();
    expect(parseLink({ hrl: [dna] } as unknown as WAL)).toBeUndefined();
    expect(parseLink({ hrl: [dna, 'x'] } as unknown as WAL)).toBeUndefined();
  });

  it('reads an event link whose context is not an object as the whole event', () => {
    for (const context of ['text', 5, null, []]) {
      expect(parseLink({ hrl: [dna, root], context } as unknown as WAL)).toEqual({ kind: 'event', root, occurrence: undefined });
    }
  });

  it('drops a non-string occurrence and keeps the event', () => {
    const wal = { hrl: [dna, root], context: { occurrence: 5 } } as WAL;
    expect(parseLink(wal)).toEqual({ kind: 'event', root, occurrence: undefined });
  });

  it('maps view names both ways', () => {
    for (const v of ['month', 'week', '4days', 'day'] as ViewName[]) expect(viewName(scheduleXView(v))).toBe(v);
    expect(scheduleXView('month')).toBe('month-grid');
    expect(scheduleXView('4days')).toBe(FOUR_DAYS);
    expect(viewName('month-agenda')).toBe('month');
    expect(viewName('other')).toBeUndefined();
  });
});
