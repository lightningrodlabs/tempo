import { describe, expect, it } from 'vitest';
import { SentLog } from './sent';

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
}

const storage = () => new MemoryStorage() as unknown as Storage;

describe('SentLog', () => {
  it('remembers keys across instances on the same storage', () => {
    const s = storage();
    new SentLog(s, 'g1').add('invite.x', 100);
    expect(new SentLog(s, 'g1').has('invite.x')).toBe(true);
    expect(new SentLog(s, 'g2').has('invite.x')).toBe(false);
  });

  it('isNew is true only before the first add', () => {
    const log = new SentLog(storage(), 'g1');
    expect(log.isNew()).toBe(true);
    log.add('started', 1);
    expect(log.isNew()).toBe(false);
  });

  it('prune drops old keys', () => {
    const log = new SentLog(storage(), 'g1');
    log.add('old', 10);
    log.add('new', 100);
    log.prune(50);
    expect(log.has('old')).toBe(false);
    expect(log.has('new')).toBe(true);
    expect(log.isNew()).toBe(false);
  });

  it('prune keeps invitation keys, so an old invitation is not sent again', () => {
    const log = new SentLog(storage(), 'g1');
    log.add('invite.x', 10);
    log.add('remind.x.k.10', 10);
    log.prune(50);
    expect(log.has('invite.x')).toBe(true);
    expect(log.has('remind.x.k.10')).toBe(false);
  });

  it('survives a broken stored value', () => {
    const s = storage();
    s.setItem('tempo.sent.g1', '{nope');
    const log = new SentLog(s, 'g1');
    expect(log.has('x')).toBe(false);
    log.add('x', 1);
    expect(log.has('x')).toBe(true);
  });
});
