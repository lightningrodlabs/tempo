import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { coalesce, SIGNAL_GAP_MS } from './sync';

type Req = { names: string[] };
const merge = (a: Req, b: Req): Req => ({ names: [...new Set([...a.names, ...b.names])] });
const only = (...names: string[]): Req => ({ names });
const ALL = only('all');

describe('coalesce', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A run that stays in flight until `finish` is called. */
  function slowRun() {
    const started: Req[] = [];
    const finishers: (() => void)[] = [];
    const run = (req: Req) => {
      started.push(req);
      return new Promise<void>((resolve) => finishers.push(resolve));
    };
    const finish = async () => {
      finishers.shift()!();
      await vi.advanceTimersByTimeAsync(0);
    };
    return { started, run, finish };
  }

  it('runs the first request at once', () => {
    const { started, run } = slowRun();
    coalesce(run, merge, SIGNAL_GAP_MS).request(ALL, false);
    expect(started).toEqual([ALL]);
  });

  it('has one run in flight and merges all later requests into one trailing run', async () => {
    const { started, run, finish } = slowRun();
    const queue = coalesce(run, merge, SIGNAL_GAP_MS);
    queue.request(ALL, false);
    queue.request(only('a'), false);
    queue.request(only('b'), false);
    queue.request(only('a'), false);
    expect(started).toHaveLength(1);

    await finish();
    expect(started).toEqual([ALL, only('a', 'b')]);
    await finish();
    expect(started).toHaveLength(2);
  });

  it('starts spaced runs at least one second apart', async () => {
    const { started, run, finish } = slowRun();
    const queue = coalesce(run, merge, SIGNAL_GAP_MS);
    queue.request(only('a'), true);
    expect(started).toHaveLength(1);
    await finish();

    // Twenty signals in 200 ms, after the first run ended.
    for (let i = 0; i < 20; i++) {
      queue.request(only('a'), true);
      await vi.advanceTimersByTimeAsync(10);
    }
    expect(started).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(SIGNAL_GAP_MS - 200 - 1);
    expect(started).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(started).toEqual([only('a'), only('a')]);
  });

  it('waits for the run in flight even after the gap has passed', async () => {
    const { started, run, finish } = slowRun();
    const queue = coalesce(run, merge, SIGNAL_GAP_MS);
    queue.request(only('a'), true);
    queue.request(only('b'), true);
    await vi.advanceTimersByTimeAsync(5 * SIGNAL_GAP_MS);
    expect(started).toHaveLength(1);
    await finish();
    expect(started).toEqual([only('a'), only('b')]);
  });

  it('runs a request that is not spaced as soon as nothing is in flight, with the spaced ones merged in', async () => {
    const { started, run, finish } = slowRun();
    const queue = coalesce(run, merge, SIGNAL_GAP_MS);
    queue.request(only('a'), true);
    await finish();
    queue.request(only('b'), true);
    queue.request(ALL, false);
    expect(started).toEqual([only('a'), only('b', 'all')]);
    await finish();
    await vi.advanceTimersByTimeAsync(5 * SIGNAL_GAP_MS);
    expect(started).toHaveLength(2);
  });

  it('goes on after a run that failed', async () => {
    const errors: unknown[] = [];
    let calls = 0;
    const run = async () => {
      calls++;
      if (calls === 1) throw new Error('conductor busy');
    };
    const queue = coalesce(run, merge, SIGNAL_GAP_MS, (e) => errors.push(e));
    queue.request(ALL, false);
    await vi.advanceTimersByTimeAsync(0);
    queue.request(ALL, false);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toBe(2);
    expect(errors).toHaveLength(1);
  });

  it('starts nothing after stop', async () => {
    const { started, run, finish } = slowRun();
    const queue = coalesce(run, merge, SIGNAL_GAP_MS);
    queue.request(only('a'), true);
    queue.request(only('b'), true);
    queue.stop();
    await finish();
    await vi.advanceTimersByTimeAsync(5 * SIGNAL_GAP_MS);
    queue.request(ALL, false);
    expect(started).toHaveLength(1);
  });
});
