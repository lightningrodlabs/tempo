import { deStringifyWal, stringifyWal, type WAL } from '@theweave/api';
import type { EventContent } from './model';

/** The assets attached to `e`, skipping entries that do not decode. */
export function walsOf(e: EventContent): WAL[] {
  const wals: WAL[] = [];
  for (const a of e.assets ?? []) {
    try {
      wals.push(deStringifyWal(a.wal));
    } catch {
      // An entry that does not decode is skipped.
    }
  }
  return wals;
}

/** `e` with `wals` as its assets, keeping other fields of entries that were already there. An empty list removes the field. */
export function withWals(e: EventContent, wals: WAL[]): EventContent {
  const { assets: _assets, ...rest } = e;
  if (wals.length === 0) return rest;
  const before = new Map((e.assets ?? []).map((a) => [a.wal, a]));
  return { ...rest, assets: wals.map((w) => { const s = stringifyWal(w); return before.get(s) ?? { wal: s }; }) };
}
