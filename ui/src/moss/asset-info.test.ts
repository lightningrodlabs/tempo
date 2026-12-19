import { describe, expect, it } from 'vitest';
import type { ActionHash } from '@holochain/client';
import { makeItem } from '../store/fake';
import type { Item } from '../tempo/client';
import { assetInfo } from './asset-info';

const root = new Uint8Array(39).fill(2);
const talk = { v: 1, title: 'Talk', tags: [], start: '2027-03-01T10:00', end: '2027-03-01T11:00', tz: 'UTC' };

const reader = (item: Item | null) => async (_root: ActionHash) => item;

describe('assetInfo', () => {
  it('names an event by its title, with the Tempo icon', async () => {
    const info = await assetInfo({ kind: 'event', root }, reader(makeItem(2, 1, talk)));
    expect(info?.name).toBe('Talk');
    expect(info?.icon_src).toMatch(/^data:image\/svg\+xml/);
  });

  it('gives nothing for a deleted or missing event', async () => {
    expect(await assetInfo({ kind: 'event', root }, reader(makeItem(2, 1, talk, true)))).toBeUndefined();
    expect(await assetInfo({ kind: 'event', root }, reader(null))).toBeUndefined();
  });

  it('gives nothing when the read fails', async () => {
    const failing = async () => {
      throw new Error('no cell');
    };
    expect(await assetInfo({ kind: 'event', root }, failing)).toBeUndefined();
  });

  it('gives nothing for an event whose content does not parse', async () => {
    expect(await assetInfo({ kind: 'event', root }, reader(makeItem(2, 1, { title: 'no fields' })))).toBeUndefined();
  });

  it('names a view by the view and date, without reading', async () => {
    const none = async () => {
      throw new Error('read');
    };
    const name = async (view: 'month' | 'week' | '4days' | 'day', date?: string) =>
      (await assetInfo({ kind: 'view', view, date }, none))?.name;
    expect(await name('week', '2027-03-01')).toBe('Calendar, week of 1 Mar 2027');
    // The week starts on Monday, as in the calendar: a Wednesday names its Monday.
    expect(await name('week', '2027-03-03')).toBe('Calendar, week of 1 Mar 2027');
    expect(await name('week', '2027-03-07')).toBe('Calendar, week of 1 Mar 2027');
    expect(await name('month', '2027-03-01')).toBe('Calendar, March 2027');
    expect(await name('4days', '2027-03-01')).toBe('Calendar, 4 days from 1 Mar 2027');
    expect(await name('day', '2027-03-01')).toBe('Calendar, 1 Mar 2027');
    expect(await name('week')).toBe('Calendar');
    expect((await assetInfo({ kind: 'view', view: 'day', date: '2027-03-01' }, none))?.icon_src).toMatch(/^data:image\/svg\+xml/);
  });
});

describe('assetInfo reads', () => {
  it('gives undefined when the read throws at once instead of rejecting', async () => {
    const throws = (() => {
      throw new Error('no client');
    }) as unknown as (root: ActionHash) => Promise<Item | null>;
    expect(await assetInfo({ kind: 'event', root: new Uint8Array(39) }, throws)).toBeUndefined();
  });
});
