import { describe, expect, it } from 'vitest';
import { encodeHashToBase64 } from '@holochain/client';
import { levelOf, newBlock, parseBlock, parseBusy, recordBuckets, serializeTimed } from './model';
import type { EventContent } from '../event/model';

const author = new Uint8Array(39).fill(7);
const timed = { v: 1, level: 'absolute', category: 'working-hours', start: '2027-03-01T09:00', end: '2027-03-01T17:00', tz: 'Europe/Berlin' };

describe('block and busy content', () => {
  it('parses a timed block and an all-day block', () => {
    expect(parseBlock(JSON.stringify(timed))?.category).toBe('working-hours');
    const day = parseBlock(JSON.stringify({ v: 1, level: 'tentative', category: 'Trip', start: '2027-03-01', end: '2027-03-03', allDay: true }));
    expect(day?.allDay).toBe(true);
  });

  it('rejects a block with an end before its start, and a busy record without a source', () => {
    expect(parseBlock(JSON.stringify({ ...timed, end: '2027-03-01T08:00' }))).toBeUndefined();
    expect(parseBusy(JSON.stringify({ v: 1, level: 'absolute', start: timed.start, end: timed.end, tz: timed.tz }))).toBeUndefined();
    expect(parseBusy(JSON.stringify({ v: 1, level: 'absolute', source: 's', start: timed.start, end: timed.end, tz: timed.tz }))?.source).toBe('s');
  });

  it('keeps unknown fields on serialize', () => {
    const next = { v: 1 as const, level: 'tentative', category: 'working-hours', start: timed.start, end: timed.end, tz: timed.tz };
    const out = JSON.parse(serializeTimed(next, JSON.stringify({ ...timed, extra: 1 })));
    expect(out.extra).toBe(1);
    expect(out.level).toBe('tentative');
  });

  it('an unknown level counts as absolute', () => {
    expect(levelOf('maybe')).toBe('absolute');
    expect(levelOf('prefer-not')).toBe('prefer-not');
    expect(levelOf('tentative')).toBe('tentative');
  });

  it('a repeating block goes in block.repeating and the author bucket', () => {
    const mine = `block.${encodeHashToBase64(author)}`;
    expect(recordBuckets('block', { ...timed, rrule: 'FREQ=WEEKLY' }, author)).toEqual(['block.repeating', mine]);
    expect(recordBuckets('block', timed, author)).toEqual(['block.2027-03', mine]);
  });

  it('a new block keeps the time of the event and drops the title', () => {
    const e: EventContent = { v: 1, title: 'Lunch', tags: ['x'], start: '2027-03-01T12:00', end: '2027-03-01T13:00', tz: 'Europe/Berlin' };
    const b = newBlock(e);
    expect(b).toEqual({ v: 1, level: 'absolute', category: '', start: e.start, end: e.end, tz: 'Europe/Berlin' });
  });
});
