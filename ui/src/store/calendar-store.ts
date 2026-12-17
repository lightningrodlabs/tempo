import { derived, type Readable } from 'svelte/store';
import type { Temporal } from 'temporal-polyfill';
import { parseEvent } from '../event/model';
import { monthBuckets } from '../event/time';
import type { CalendarItem } from '../event/schedulex';
import type { GroupStore } from './group-store';

export const GROUP_COLORS = ['#3b6fd8', '#d8553b', '#2e9d5b', '#9b4fd1', '#d19b1f', '#1f9bb3', '#c43f86', '#6b7a33'];

/** The events of one or more groups, merged for one calendar view. */
export class CalendarStore {
  events: Readable<CalendarItem[]>;

  constructor(
    public groups: GroupStore[],
    public viewerTz: string,
  ) {
    this.events = derived(
      groups.map((g) => g.items),
      (maps) => {
        const out: CalendarItem[] = [];
        maps.forEach((map, i) => {
          for (const item of map.values()) {
            if (item.deleted || item.record.kind !== 'event') continue;
            const event = parseEvent(item.record.content);
            if (event) out.push({ groupId: groups[i].meta.id, item, event });
          }
        });
        return out;
      },
    );
  }

  group(id: string): GroupStore | undefined {
    return this.groups.find((g) => g.meta.id === id);
  }

  /**
   * Loads the events of a range of local dates. Buckets are UTC months, and a local date can
   * fall in the UTC day before or after, so the range grows by one day on each side.
   */
  async setRange(from: Temporal.PlainDate, to: Temporal.PlainDate): Promise<void> {
    const buckets = monthBuckets('event', from.subtract({ days: 1 }), to.add({ days: 1 }));
    await Promise.all(this.groups.map((g) => g.loadMonths(buckets)));
  }
}
