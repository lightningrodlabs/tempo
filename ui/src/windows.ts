/**
 * One person can have Tempo open in several windows: a group's calendar, the merged view and an
 * event opened from the pocket. Own writes reach the other windows as a Saved signal of the node
 * (see `GroupStore.flush`). Work that must run once, such as reminders and the busy copy, runs in
 * the window that holds a Web Lock. Moss gives each kind of view its own origin, and a lock is per
 * origin, which fits: reminders run only in a group's view, and the busy copy only in the merged
 * view. The pattern comes from syn (packages/store/src/window-coordination.ts).
 */
/** The part of `navigator.locks` that Tempo uses. */
export interface LockManagerLike {
  request(name: string, options: { signal?: AbortSignal }, callback: (lock: object | null) => unknown): Promise<unknown>;
}

function defaultLocks(): LockManagerLike | undefined {
  return (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator?.locks;
}

/**
 * Runs `start` in the one window that holds the lock `name`. The other windows wait, and the next
 * takes over when the owner stops or closes. Returns the stop function. Without Web Locks, or when
 * the lock fails, the work runs at once, as it did before windows were coordinated.
 */
export function runAsOwner(name: string, start: () => () => void, locks: LockManagerLike | null | undefined = defaultLocks()): () => void {
  if (!locks) return start();
  const waiting = new AbortController();
  let release: (() => void) | undefined;
  let stopped = false;
  let stopWork: (() => void) | undefined;
  locks
    .request(name, { signal: waiting.signal }, () => {
      if (stopped) return undefined;
      stopWork = start();
      return new Promise<void>((r) => (release = r));
    })
    .catch((e) => {
      if (stopped || (e as { name?: string })?.name === 'AbortError') return;
      console.warn('[Tempo] no lock between windows, running here', e);
      stopWork = start();
    });
  return () => {
    stopped = true;
    waiting.abort();
    stopWork?.();
    stopWork = undefined;
    release?.();
  };
}
