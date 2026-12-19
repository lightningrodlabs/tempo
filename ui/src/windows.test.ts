import { describe, expect, it } from 'vitest';
import { runAsOwner, type LockManagerLike } from './windows';

const flush = () => new Promise((r) => setTimeout(r, 0));

/** A lock manager that grants each name to one holder at a time, in the order of the requests. */
function fakeLocks(): LockManagerLike {
  const queues = new Map<string, { cb: (lock: object | null) => unknown; signal?: AbortSignal; done: (v: unknown) => void }[]>();
  const held = new Set<string>();
  const next = (name: string) => {
    const q = queues.get(name) ?? [];
    while (q.length && !held.has(name)) {
      const r = q.shift()!;
      if (r.signal?.aborted) continue;
      held.add(name);
      Promise.resolve(r.cb({})).then((v) => {
        held.delete(name);
        r.done(v);
        next(name);
      });
    }
  };
  return {
    request(name, options, cb) {
      return new Promise((done, fail) => {
        options.signal?.addEventListener('abort', () => fail(new DOMException('aborted', 'AbortError')));
        const q = queues.get(name) ?? [];
        q.push({ cb, signal: options.signal, done });
        queues.set(name, q);
        next(name);
      });
    },
  };
}

describe('runAsOwner', () => {
  it('runs the work in one window and hands it over when that window stops', async () => {
    const locks = fakeLocks();
    const log: string[] = [];
    const work = (who: string) => () => {
      log.push(`start ${who}`);
      return () => log.push(`stop ${who}`);
    };
    const stopA = runAsOwner('n', work('a'), locks);
    const stopB = runAsOwner('n', work('b'), locks);
    await flush();
    expect(log).toEqual(['start a']);
    stopA();
    await flush();
    expect(log).toEqual(['start a', 'stop a', 'start b']);
    stopB();
    await flush();
    expect(log).toEqual(['start a', 'stop a', 'start b', 'stop b']);
  });

  it('never starts a window that stops while it waits', async () => {
    const locks = fakeLocks();
    const log: string[] = [];
    const stopA = runAsOwner('n', () => (log.push('start a'), () => log.push('stop a')), locks);
    const stopB = runAsOwner('n', () => (log.push('start b'), () => log.push('stop b')), locks);
    await flush();
    stopB();
    stopA();
    await flush();
    expect(log).toEqual(['start a', 'stop a']);
  });

  it('runs the work at once without Web Locks', () => {
    const log: string[] = [];
    const stop = runAsOwner('n', () => (log.push('start'), () => log.push('stop')), null);
    expect(log).toEqual(['start']);
    stop();
    expect(log).toEqual(['start', 'stop']);
  });
});
