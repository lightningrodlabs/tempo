import { describe, expect, it } from 'vitest';
import { stringifyWal, type WAL } from '@theweave/api';
import { walsOf, withWals } from './assets';
import { parseEvent, serializeEvent, type EventContent } from './model';
import { duplicateOf } from './draft';

const hash = (n: number) => new Uint8Array(39).fill(n);
const wal = (n: number): WAL => ({ hrl: [hash(n), hash(n + 1)], context: 'c' });
const base: EventContent = { v: 1, title: 'T', tags: [], start: '2026-12-17T10:00', end: '2026-12-17T11:00', tz: 'UTC' };

describe('walsOf', () => {
  it('decodes entries and skips bad ones', () => {
    const e = { ...base, assets: [{ wal: stringifyWal(wal(1)) }, { wal: '%%%' }, { wal: stringifyWal(wal(3)) }] };
    expect(walsOf(e)).toEqual([wal(1), wal(3)]);
  });
  it('is empty without assets', () => {
    expect(walsOf(base)).toEqual([]);
  });
});

describe('withWals', () => {
  it('keeps other fields of an entry already there', () => {
    const s = stringifyWal(wal(1));
    const e = { ...base, assets: [{ wal: s, note: 'x' }] };
    const out = withWals(e, [wal(1), wal(3)]);
    expect(out.assets).toEqual([{ wal: s, note: 'x' }, { wal: stringifyWal(wal(3)) }]);
  });
  it('removes the field for an empty list', () => {
    const out = withWals({ ...base, assets: [{ wal: stringifyWal(wal(1)) }] }, []);
    expect(out).not.toHaveProperty('assets');
  });
});

describe('assets in the model', () => {
  it('drops bad assets', () => {
    expect(parseEvent(JSON.stringify({ ...base, assets: 'x' }))).not.toHaveProperty('assets');
    expect(parseEvent(JSON.stringify({ ...base, assets: [{ wal: 1 }] }))).not.toHaveProperty('assets');
    expect(parseEvent(JSON.stringify({ ...base, assets: [{ wal: 'a' }] }))?.assets).toEqual([{ wal: 'a' }]);
  });
  it('serializeEvent keeps an unknown field of the previous JSON', () => {
    const prev = JSON.stringify({ ...base, futureField: 1 });
    expect(JSON.parse(serializeEvent({ ...base }, prev)).futureField).toBe(1);
  });
  it('removing the last attachment removes assets from the saved JSON', () => {
    const prev = JSON.stringify({ ...base, assets: [{ wal: stringifyWal(wal(1)) }] });
    const next = withWals(parseEvent(prev)!, []);
    expect(JSON.parse(serializeEvent(next, prev))).not.toHaveProperty('assets');
  });
  it('duplicateOf keeps assets', () => {
    expect(duplicateOf({ ...base, assets: [{ wal: 'a' }] }).assets).toEqual([{ wal: 'a' }]);
  });
});

describe('withWals duplicates', () => {
  it('keeps one entry for a link given twice', () => {
    const w: WAL = { hrl: [new Uint8Array(39).fill(1), new Uint8Array(39).fill(2)], context: undefined };
    const e = withWals({ v: 1, title: 't', tags: [], start: '2027-03-01T10:00', end: '2027-03-01T11:00', tz: 'UTC' }, [w, w]);
    expect(e.assets).toEqual([{ wal: stringifyWal(w) }]);
  });
});
