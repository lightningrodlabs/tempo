import 'temporal-polyfill/global';
import { describe, expect, it } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { encodeHashToBase64 } from '@holochain/client';
import { makeItem } from '../store/fake';
import { othersBoxes, ownBlocks, outsideHours, ownBands, visible, type Range } from './view';

const me = new Uint8Array(39).fill(1);
const time = { start: '2027-03-01T10:00', end: '2027-03-01T11:00', tz: 'UTC' };

function rec(kind: 'busy' | 'block', root: number, content: object, creator?: Uint8Array) {
  const item = makeItem(root, 1, { v: 1, ...content });
  item.record.kind = kind;
  if (creator) item.record.creator = creator;
  return item;
}

const at = (s: string, tz = 'UTC') => Temporal.PlainDateTime.from(s).toZonedDateTime(tz).toInstant();
const range = (from: string, to: string, tz = 'UTC'): Range => ({ from: at(from, tz), to: at(to, tz) });
const week = range('2027-02-28T00:00', '2027-03-07T00:00');
const show = (rs: Range[], tz = 'UTC') =>
  rs.map((r) => [r.from.toZonedDateTimeISO(tz).toPlainDateTime().toString(), r.to.toZonedDateTimeISO(tz).toPlainDateTime().toString()]);

describe('othersBoxes', () => {
  it('boxes hold the busy records and blocks of others, and not mine', () => {
    const items = [
      rec('busy', 2, { ...time, level: 'tentative', source: 's', group: 'Work' }),
      rec('block', 3, { ...time, level: 'prefer-not', category: 'Gym' }),
      rec('busy', 4, { ...time, level: 'absolute', source: 's' }, me),
      rec('block', 5, { ...time, level: 'absolute', category: 'Mine' }, me),
      makeItem(6, 1, { v: 1, title: 'Event', tags: [], ...time }),
      rec('busy', 7, { ...time, level: 'absolute', source: 's' }),
    ];
    items[5].deleted = true;
    const boxes = othersBoxes('g', items, me, week);
    expect(boxes.map((b) => [b.groupId, b.item.root[0], b.level, b.label, b.occurrence, b.time.start])).toEqual([
      ['g', 2, 'tentative', 'Work', '2027-03-01T10:00', '2027-03-01T10:00'],
      ['g', 3, 'prefer-not', undefined, '2027-03-01T10:00', '2027-03-01T10:00'],
    ]);
  });

  it('boxes skip working hours and outside records', () => {
    const items = [
      rec('block', 2, { ...time, level: 'prefer-not', category: 'working-hours' }),
      rec('busy', 3, { ...time, level: 'prefer-not', source: 's', outside: true }),
      rec('busy', 4, { ...time, level: 'maybe', source: 's' }),
    ];
    const boxes = othersBoxes('g', items, me, week);
    expect(boxes.map((b) => [b.item.root[0], b.level])).toEqual([[4, 'absolute']]);
  });

  it('a repeating busy record gives one box for each occurrence in the range, without its exdates', () => {
    const items = [rec('busy', 2, { ...time, level: 'absolute', source: 's', rrule: 'FREQ=DAILY', exdates: ['2027-03-02T10:00'] })];
    const boxes = othersBoxes('g', items, me, range('2027-03-01T00:00', '2027-03-04T00:00'));
    expect(boxes.map((b) => b.occurrence)).toEqual(['2027-03-01T10:00', '2027-03-03T10:00']);
    expect(boxes[1].time.start).toBe('2027-03-03T10:00');
    expect(boxes[1].time.rrule).toBeUndefined();
  });
});

describe('ownBands', () => {
  it('own bands hold my blocks, and my busy copies only with withCopies', () => {
    const items = [
      rec('block', 2, { ...time, level: 'absolute', category: 'Trip' }, me),
      rec('block', 3, { ...time, level: 'prefer-not', category: 'working-hours' }, me),
      rec('busy', 4, { ...time, level: 'tentative', source: 's', group: 'Work' }, me),
      rec('busy', 5, { ...time, level: 'prefer-not', source: 's', outside: true }, me),
      rec('block', 6, { ...time, level: 'absolute', category: 'Other' }),
    ];
    expect(ownBands('g', items, me, week, false).map((b) => [b.item.root[0], b.label, b.level])).toEqual([[2, 'Trip', 'absolute']]);
    expect(ownBands('g', items, me, week, true).map((b) => [b.item.root[0], b.label, b.level])).toEqual([
      [2, 'Trip', 'absolute'],
      [4, 'Work', 'tentative'],
    ]);
  });
});

describe('outsideHours', () => {
  const monday = { start: '2027-03-01T09:00', end: '2027-03-01T17:00', tz: 'UTC', level: 'prefer-not', category: 'working-hours' };

  it('outside hours are the range minus the working hours', () => {
    const items = [rec('block', 2, monday, me)];
    const out = outsideHours(items, me, range('2027-02-28T20:00', '2027-03-03T00:00'), false);
    expect(show(out)).toEqual([
      ['2027-02-28T20:00:00', '2027-03-01T09:00:00'],
      ['2027-03-01T17:00:00', '2027-03-03T00:00:00'],
    ]);
  });

  it('outside hours keep the wall time across a daylight saving change', () => {
    const tz = 'Europe/Berlin';
    const weekdays = { ...monday, start: '2027-03-22T09:00', end: '2027-03-22T17:00', tz, rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR' };
    const items = [rec('block', 2, weekdays, me)];
    const out = outsideHours(items, me, range('2027-03-26T00:00', '2027-03-30T00:00', tz), false);
    expect(show(out, tz)).toEqual([
      ['2027-03-26T00:00:00', '2027-03-26T09:00:00'],
      ['2027-03-26T17:00:00', '2027-03-29T09:00:00'],
      ['2027-03-29T17:00:00', '2027-03-30T00:00:00'],
    ]);
  });

  it('counts my outside busy copies only with withCopies, and not the working hours of others', () => {
    const copy = { ...monday, source: 's', outside: true };
    delete (copy as any).category;
    const items = [rec('busy', 2, copy, me), rec('block', 3, monday)];
    const r = range('2027-03-01T00:00', '2027-03-02T00:00');
    expect(outsideHours(items, me, r, false)).toEqual([]);
    expect(show(outsideHours(items, me, r, true))).toEqual([
      ['2027-03-01T00:00:00', '2027-03-01T09:00:00'],
      ['2027-03-01T17:00:00', '2027-03-02T00:00:00'],
    ]);
  });

  it('no working hours gives no outside time', () => {
    const items = [rec('block', 2, { ...time, level: 'absolute', category: 'Trip' }, me)];
    expect(outsideHours(items, me, week, true)).toEqual([]);
  });
});

describe('visible', () => {
  it('visible drops a hidden group and a hidden creator', () => {
    const a = makeItem(2, 1, {});
    const b = makeItem(3, 1, {});
    const list = [
      { groupId: 'g1', item: a },
      { groupId: 'g2', item: a },
      { groupId: 'g1', item: b },
    ];
    const out = visible(list, { groups: ['g2'], people: [encodeHashToBase64(b.record.creator)] });
    expect(out).toEqual([list[0]]);
    expect(visible(list, { groups: [], people: [] })).toBe(list);
  });
});

describe('ownBlocks', () => {
  it('keeps the live decoded blocks of the viewer', () => {
    const ok = rec('block', 2, { level: 'absolute', category: 'Gym', ...time }, me);
    const deleted = { ...rec('block', 3, { level: 'absolute', category: 'x', ...time }, me), deleted: true };
    const other = rec('block', 4, { level: 'absolute', category: 'x', ...time }, new Uint8Array(39).fill(9));
    const broken = rec('block', 5, { level: 'absolute' }, me);
    const busy = rec('busy', 6, { level: 'absolute', source: 's', ...time }, me);
    const out = ownBlocks([ok, deleted, other, broken, busy], me);
    expect(out.map((o) => o.item)).toEqual([ok]);
    expect(out[0].block.category).toBe('Gym');
  });
});
