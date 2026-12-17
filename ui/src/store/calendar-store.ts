import { derived, writable, type Readable, type Writable } from 'svelte/store';
import { Temporal } from 'temporal-polyfill';
import { parseEvent } from '../event/model';
import { monthBuckets } from '../event/time';
import type { CalendarItem } from '../event/schedulex';
import { isRepeating, occurrences } from '../event/repeat';
import { rootsOf, statusOf } from '../event/response';
import { encodeHashToBase64 } from '@holochain/client';
import type { GroupStore } from './group-store';

export const GROUP_COLORS = ['#3b6fd8', '#d8553b', '#2e9d5b', '#9b4fd1', '#d19b1f', '#1f9bb3', '#c43f86', '#6b7a33'];

/** The events of one or more groups, merged for one calendar view. */
const sameKey = (a: Uint8Array, b: Uint8Array) => encodeHashToBase64(a) === encodeHashToBase64(b);

export class CalendarStore {
  events: Readable<CalendarItem[]>;
  /** The instants the view shows, padded. Repeating events expand over it. */
  range: Writable<{ from: Temporal.Instant; to: Temporal.Instant } | undefined> = writable(undefined);

  /** The first and last dates of the buckets to read. */
  private bounds: { first: Temporal.PlainDate; last: Temporal.PlainDate } | undefined;

  constructor(
    public groups: GroupStore[],
    public viewerTz: string,
  ) {
    this.events = derived([this.range, ...groups.map((g) => g.items)], ([range, ...maps]) => {
      const out: CalendarItem[] = [];
      maps.forEach((map, i) => {
        const groupId = groups[i].meta.id;
        const me = groups[i].client.myPubKey;
        const responses = [...map.values()].filter((it) => it.record.kind === 'response');
        const status = (item: (typeof responses)[number], occurrence: string) =>
          responses.length ? statusOf(responses, rootsOf(item), me, occurrence) : undefined;
        for (const item of map.values()) {
          if (item.deleted || item.record.kind !== 'event') continue;
          const series = parseEvent(item.record.content);
          if (!series) continue;
          const invited =
            !sameKey(item.record.creator, me) && (!!series.everyone || item.record.people.some((p) => sameKey(p, me)));
          if (!range) {
            // Before the first range, show single events as they are.
            if (!isRepeating(series))
              out.push({ groupId, item, event: series, occurrence: series.start, series, myStatus: status(item, series.start), invited });
            continue;
          }
          for (const o of occurrences(series, range.from, range.to)) {
            out.push({ groupId, item, event: o.event, occurrence: o.key, series, myStatus: status(item, o.key), invited });
          }
        }
      });
      return out;
    });
  }

  group(id: string): GroupStore | undefined {
    return this.groups.find((g) => g.meta.id === id);
  }

  /**
   * Loads the events of a range of local dates. Buckets are UTC months, and a local date can
   * fall in the UTC day before or after, so the range grows by one day on each side.
   */
  async setRange(from: Temporal.PlainDate, to: Temporal.PlainDate): Promise<void> {
    const first = from.subtract({ days: 1 });
    const last = to.add({ days: 1 });
    this.bounds = { first, last };
    this.range.set({
      from: first.toZonedDateTime(this.viewerTz).toInstant(),
      to: last.add({ days: 1 }).toZonedDateTime(this.viewerTz).toInstant(),
    });
    await Promise.all(this.groups.map((g) => g.refresh()));
  }

  /** Registers the buckets of the range in every group. Returns the function that stops it. */
  watch(): () => void {
    const interest = () => {
      const r = this.bounds;
      return r ? [...monthBuckets('event', r.first, r.last), 'event.repeating'] : [];
    };
    const stops = this.groups.map((g) => g.watch(interest));
    return () => stops.forEach((s) => s());
  }
}
