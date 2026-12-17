/** Syncs that peer signals start are at least this far apart. */
export const SIGNAL_GAP_MS = 1000;

/**
 * Runs `run` for requests, with at most one run in flight and at most one waiting.
 * A request made while a run is in flight or waiting merges into the one waiting run.
 * A `spaced` request does not start sooner than `gapMs` after the start of the last spaced run.
 * A request that is not spaced starts as soon as no run is in flight.
 */
export function coalesce<R>(
  run: (request: R) => Promise<void>,
  merge: (a: R, b: R) => R,
  gapMs: number,
  onError: (e: unknown) => void = () => {},
): { request: (request: R, spaced: boolean) => void; stop: () => void } {
  let inFlight = false;
  let stopped = false;
  let waiting: { request: R; spaced: boolean } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastSpacedStart = -Infinity;

  const pump = () => {
    if (stopped || inFlight || !waiting) return;
    const wait = waiting.spaced ? lastSpacedStart + gapMs - Date.now() : 0;
    if (wait > 0) {
      timer ??= setTimeout(() => {
        timer = undefined;
        pump();
      }, wait);
      return;
    }
    clearTimeout(timer);
    timer = undefined;
    const { request, spaced } = waiting;
    waiting = undefined;
    if (spaced) lastSpacedStart = Date.now();
    inFlight = true;
    run(request)
      .catch(onError)
      .finally(() => {
        inFlight = false;
        pump();
      });
  };

  return {
    request(request, spaced) {
      if (stopped) return;
      waiting = waiting
        ? { request: merge(waiting.request, request), spaced: waiting.spaced && spaced }
        : { request, spaced };
      pump();
    },
    stop() {
      stopped = true;
      waiting = undefined;
      clearTimeout(timer);
    },
  };
}
