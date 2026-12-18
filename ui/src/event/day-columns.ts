/** One day column of the week grid, by its date and its horizontal edges in pixels. */
export interface Column {
  date: string;
  left: number;
  right: number;
}

/** The column under `x`. Left of the grid it is the first column, right of it the last. */
export function columnAt(cols: Column[], x: number): Column | undefined {
  if (!cols.length) return undefined;
  return cols.find((c) => x >= c.left && x < c.right) ?? (x < cols[0].left ? cols[0] : cols[cols.length - 1]);
}

/** The new first day of an all-day event when its start is dragged to `date`. It never passes `last`, the last day. */
export function startFor(last: string, date: string): string {
  return date > last ? last : date;
}

/** The day columns of the week grid in `root`, from the `data-time-grid-date` columns. */
export function dayColumns(root: Element): Column[] {
  return [...root.querySelectorAll<HTMLElement>('[data-time-grid-date]')].map((el) => {
    const r = el.getBoundingClientRect();
    return { date: el.dataset.timeGridDate!, left: r.left, right: r.right };
  });
}
