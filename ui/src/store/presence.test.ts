import { describe, expect, it } from 'vitest';
import { signalTargets } from './presence';

const id = (s: string) => s;

describe('signalTargets', () => {
  it('keeps the peers that are online or inactive', () => {
    const statuses = { a: { status: 'online' }, b: { status: 'offline' }, c: { status: 'inactive' } };
    expect(signalTargets(['a', 'b', 'c', 'd'], id, statuses)).toEqual(['a', 'c']);
  });

  it('keeps every peer before Moss reports a status', () => {
    expect(signalTargets(['a', 'b'], id, undefined)).toEqual(['a', 'b']);
    expect(signalTargets(['a', 'b'], id, {})).toEqual(['a', 'b']);
  });

  it('drops a peer that is offline', () => {
    expect(signalTargets(['a', 'b'], id, { a: { status: 'offline' }, b: { status: 'online' } })).toEqual(['b']);
  });
});
