import { derived, writable, type Readable, type Writable } from 'svelte/store';
import { Temporal } from 'temporal-polyfill';
import { parseEvent } from '../event/model';
import { monthBuckets } from '../event/time';
import type { CalendarItem } from '../event/schedulex';
import { isRepeating, occurrences } from '../event/repeat';
import { rootsOf, statusOf } from '../event/response';
import { encodeHashToBase64 } from '@holochain/client';
import type { GroupStore } from './group-store';
import type { Settings } from '../settings';
import type { Item } from '../tempo/client';
import { othersBoxes, outsideHours, ownBands, visible, type Range, type TimeBox } from '../busy/view';
import { memberNames } from './names';

export const GROUP_COLORS = ['#3b6fd8', '#d8553b', '#2e9d5b', '#9b4fd1', '#d19b1f', '#1f9bb3', '#c43f86', '#6b7a33'];

/** The events of one or more groups, merged for one calendar view. */
const sameKey = (a: Uint8Array, b: Uint8Array) => encodeHashToBase64(a) === encodeHashToBase64(b);

export class CalendarStore {
  events: Readable<CalendarItem[]>;
  names: Readable<Map<string, string>>;
  /** The busy records and blocks of others, in every group. */
  boxes: Readable<TimeBox[]>;
  /** The viewer's own blocks, and in a store of one group also their busy copies. */
  bands: Readable<TimeBox[]>;
  /** The time outside the viewer's working hours. */
  outside: Readable<Range[]>;
  /** The instants the view shows, padded. Repeating events expand over it. */
  range: Writable<{ from: Temporal.Instant; to: Temporal.Instant } | undefined> = writable(undefined);

  /** The first and last dates of the buckets to read. */
  private bounds: { first: Temporal.PlainDate; last: Temporal.PlainDate } | undefined;

  constructor(
    public groups: GroupStore[],
    public viewerTz: string,
    public settings: Settings,
  ) {
    this.names = memberNames(groups);
    const items = groups.map((g) => g.items);
    // One group shows its own busy copies, as there are no source events to show.
    const withCopies = groups.length === 1;
    const perGroup = (fn: (groupId: string, items: Item[], g: GroupStore, range: Range) => TimeBox[]) =>
      derived([this.range, settings.hidden, ...items], ([range, hidden, ...maps]) =>
        range ? visible(maps.flatMap((m, i) => fn(groups[i].meta.id, [...m.values()], groups[i], range)), hidden) : [],
      );
    this.boxes = perGroup((id, list, g, range) => othersBoxes(id, list, g.client.myPubKey, range));
    this.bands = perGroup((id, list, g, range) => ownBands(id, list, g.client.myPubKey, range, withCopies));
    this.outside = derived([this.range, ...items], ([range, ...maps]) =>
      range && groups.length ? outsideHours(maps.flatMap((m) => [...m.values()]), groups[0].client.myPubKey, range, withCopies) : [],
    );
    const shown = derived([this.range, ...groups.map((g) => g.items)], ([range, ...maps]) => {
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
    this.events = derived([shown, settings.hidden], ([list, hidden]) => visible(list, hidden));
  }

  group(id: string): GroupStore | undefined {
    return this.groups.find((g) => g.meta.id === id);
  }

  /**
   * Loads the events of a range of local dates. Buckets are UTC months, and a local date can
   * fall in the UTC day before or after, so the range grows by one day on each side.
   */
  /** The days the view shows, from `from` to the end of `to`, without the padding of the reads. */
  private shownDays: { from: Temporal.PlainDate; to: Temporal.PlainDate } | undefined;

  /** The exact range of the view, as instants in the viewer's zone. Undefined before the first. */
  viewRange(): { from: Temporal.Instant; to: Temporal.Instant } | undefined {
    const d = this.shownDays;
    if (!d) return undefined;
    return {
      from: d.from.toZonedDateTime(this.viewerTz).toInstant(),
      to: d.to.add({ days: 1 }).toZonedDateTime(this.viewerTz).toInstant(),
    };
  }

  async setRange(from: Temporal.PlainDate, to: Temporal.PlainDate): Promise<void> {
    this.shownDays = { from, to };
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
      if (!r) return [];
      const months = (kind: string) => [...monthBuckets(kind, r.first, r.last), `${kind}.repeating`];
      return [...months('event'), ...months('busy'), ...months('block')];
    };
    const stops = this.groups.map((g) => {
      const mine = `block.${encodeHashToBase64(g.client.myPubKey)}`;
      return g.watch(() => {
        const list = interest();
        return list.length ? [...list, mine] : [];
      });
    });
    return () => stops.forEach((s) => s());
  }
}
