import { columnAt, dayColumns, startFor } from './day-columns';

/** The width of the start handle, the same as the Schedule-X end handle. */
const HANDLE = 15;

export interface StartHandleOptions {
  /** The last day (inclusive) of an event whose start can move, else undefined. */
  lastDay(id: string): string | undefined;
  /** Called when a drag puts the event's first day on `start`. */
  move(id: string, start: string): void;
}

type Press = MouseEvent | TouchEvent;
const point = (e: Press) => ('touches' in e ? (e.touches[0] ?? e.changedTouches[0]) : e);

/**
 * Stops the click that follows the next mouse release. A resize that ends over the event it
 * started on makes the browser send that event a click, and Schedule-X would open it.
 */
export function swallowClickAfterRelease() {
  window.addEventListener(
    'mouseup',
    () => {
      const stop = (c: Event) => {
        c.stopPropagation();
        c.preventDefault();
      };
      window.addEventListener('click', stop, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', stop, true), 0);
    },
    { capture: true, once: true },
  );
}

/**
 * A handle on the left edge of each `.tempo-resizable` date grid event. Dragging it moves the
 * event's first day to the day under the pointer, never past its last day.
 */
export function startHandle(root: HTMLElement, options: StartHandleOptions) {
  let opts = options;

  function press(e: Press) {
    if ('button' in e && e.button !== 0) return;
    const target = e.target instanceof Element ? e.target : null;
    if (!target || target.closest('.sx__date-grid-event-resize-handle')) return;
    const el = target.closest<HTMLElement>('.sx__date-grid-event.tempo-resizable');
    if (!el || el.matches('.sx__date-grid-event--overflow-left, .sx__date-grid-event--copy')) return;
    const r = el.getBoundingClientRect();
    if (point(e).clientX - r.left > Math.min(HANDLE, r.width / 2)) return;
    const id = el.dataset.eventId;
    const last = id ? opts.lastDay(id) : undefined;
    if (!id || !last) return;
    const cols = dayColumns(root);
    const first = columnAt(cols, point(e).clientX);
    if (!first) return;
    // Keep Schedule-X from starting a drag or opening the event.
    e.stopPropagation();
    e.preventDefault();
    swallowClickAfterRelease();

    const ghost = document.createElement('div');
    const style = getComputedStyle(el);
    Object.assign(ghost.style, {
      position: 'fixed',
      top: `${r.top}px`,
      height: `${r.height}px`,
      background: style.backgroundColor,
      borderRadius: style.borderRadius,
      opacity: '0.7',
      pointerEvents: 'none',
      zIndex: '10',
    });
    document.body.append(ghost);
    const right = cols.find((c) => c.date === last)?.right ?? r.right;
    let start = first.date;
    const place = (x: number) => {
      start = startFor(last, columnAt(cols, x)!.date);
      const left = cols.find((c) => c.date === start)!.left;
      ghost.style.left = `${left}px`;
      ghost.style.width = `${right - left}px`;
    };
    place(point(e).clientX);

    const onMove = (m: Press) => {
      m.preventDefault();
      place(point(m).clientX);
    };
    const onEnd = (u: Press) => {
      // The release must not reach Schedule-X, which would open the event.
      u.stopPropagation();
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('mouseup', onEnd, true);
      window.removeEventListener('touchend', onEnd, true);
      ghost.remove();
      if (start !== first.date) opts.move(id, start);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('touchmove', onMove, { passive: false });
    window.addEventListener('mouseup', onEnd, true);
    window.addEventListener('touchend', onEnd, true);
  }

  root.addEventListener('mousedown', press, true);
  root.addEventListener('touchstart', press, { capture: true, passive: false });
  return {
    update(next: StartHandleOptions) {
      opts = next;
    },
    destroy() {
      root.removeEventListener('mousedown', press, true);
      root.removeEventListener('touchstart', press, true);
    },
  };
}

/**
 * Makes the Schedule-X end handle count days from the left edge of the day it is on, so the
 * event ends on the day under the pointer. Schedule-X counts whole day widths from the press.
 */
export function snapResize<P extends { createDateGridEventResizer(ev: unknown, update: unknown, ui: Press): void }>(
  plugin: P,
  root: () => HTMLElement | undefined,
): P {
  const start = plugin.createDateGridEventResizer.bind(plugin);
  plugin.createDateGridEventResizer = (ev, update, ui) => {
    // Without this, the drag selects the text it passes over.
    ui.preventDefault();
    swallowClickAfterRelease();
    const el = root();
    const p = point(ui);
    const col = el && columnAt(dayColumns(el), p.clientX);
    if (!col) return start(ev, update, ui);
    start(ev, update, { clientX: col.left, clientY: p.clientY } as MouseEvent);
  };
  return plugin;
}
