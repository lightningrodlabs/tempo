import { describe, expect, it } from 'vitest';
import { encodeHashToBase64 } from '@holochain/client';
import { eventFrom, levelToSave, saveBlock } from './save';
import { parseBlock, recordBuckets, type BlockContent } from './model';
import { GroupStore } from '../store/group-store';
import { FakeTempo } from '../store/fake';

function setup() {
  const fake = new FakeTempo();
  const g = new GroupStore({ id: 'A', name: 'A', color: '#123456' }, fake.asClient(), { members: async () => [fake.myPubKey], nickname: async () => undefined });
  return { fake, g };
}

const block: BlockContent = { v: 1, level: 'absolute', category: 'Gym', start: '2027-03-01T09:00', end: '2027-03-01T10:00', tz: 'Europe/Berlin' };

describe('saveBlock', () => {
  it('creates a record of kind block in its buckets', async () => {
    const { fake, g } = setup();
    await saveBlock(g, block);
    const c = fake.created[0];
    expect(c.kind).toBe('block');
    expect(c.edit).toBe('Creator');
    expect(c.people).toEqual([]);
    expect(c.buckets).toEqual(recordBuckets('block', block, fake.myPubKey));
    expect(parseBlock(c.content)?.category).toBe('Gym');
  });

  it('updates an item and adds the bucket of a new month', async () => {
    const { fake, g } = setup();
    const item = await saveBlock(g, block);
    const moved = { ...block, start: '2027-04-02T09:00', end: '2027-04-02T10:00' };
    await saveBlock(g, moved, item);
    const u = fake.updated[0];
    expect(u.add_buckets).toEqual(['block.2027-04']);
    expect(parseBlock(u.content)?.start).toBe('2027-04-02T09:00');
    expect(encodeHashToBase64(u.root)).toBe(encodeHashToBase64(item.root));
  });
});

describe('eventFrom', () => {
  it('keeps the times and uses the category as the title', () => {
    const e = eventFrom({ ...block, rrule: 'FREQ=DAILY' }, 'UTC');
    expect(e.title).toBe('Gym');
    expect([e.start, e.end, e.tz, e.rrule]).toEqual([block.start, block.end, 'Europe/Berlin', 'FREQ=DAILY']);
  });

  it('takes the viewer zone for a timed block without one, and none for all day', () => {
    const { tz: _t, ...noTz } = block;
    expect(eventFrom(noTz, 'UTC').tz).toBe('UTC');
    expect(eventFrom({ ...noTz, start: '2027-03-01', end: '2027-03-02', allDay: true }, 'UTC').tz).toBeUndefined();
  });
});

describe('levelToSave', () => {
  it('keeps the stored text when the person did not change the level', () => {
    expect(levelToSave('maybe', undefined)).toBe('maybe');
    expect(levelToSave('tentative', undefined)).toBe('tentative');
  });
  it('writes the chosen level when the person changed it', () => {
    expect(levelToSave('maybe', 'prefer-not')).toBe('prefer-not');
    expect(levelToSave('absolute', 'tentative')).toBe('tentative');
  });
});
