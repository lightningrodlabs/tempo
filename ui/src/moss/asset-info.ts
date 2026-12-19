import type { ActionHash } from '@holochain/client';
import type { AssetInfo } from '@theweave/api';
import { Temporal } from 'temporal-polyfill';
import type { Item } from '../tempo/client';
import { parseEvent, type EventContent } from '../event/model';
import iconSvg from '../../public/tempo-icon.svg?raw';
import type { Link, ViewName } from './links';

/** The Tempo icon, as Moss shows it beside a link. */
export const ICON_SRC = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(iconSvg)}`;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const short = (d: Temporal.PlainDate) => `${d.day} ${MONTHS[d.month - 1].slice(0, 3)} ${d.year}`;

function viewName(view: ViewName, date: string | undefined): string {
  if (!date) return 'Calendar';
  const d = Temporal.PlainDate.from(date);
  switch (view) {
    case 'month':
      return `Calendar, ${MONTHS[d.month - 1]} ${d.year}`;
    case 'week':
      // The calendar's week starts on Monday, the Schedule-X default.
      return `Calendar, week of ${short(d.subtract({ days: d.dayOfWeek - 1 }))}`;
    case '4days':
      return `Calendar, 4 days from ${short(d)}`;
    case 'day':
      return `Calendar, ${short(d)}`;
  }
}

/** The name and icon that Moss shows for an event. */
export function eventAssetInfo(event: EventContent): AssetInfo {
  return { name: event.title || 'Event', icon_src: ICON_SRC };
}

/** The name and icon that Moss shows for a link. Undefined for a missing or deleted event, one that does not parse, or a failed read. */
export async function assetInfo(
  link: Link,
  getItem: (root: ActionHash) => Promise<Item | null>,
): Promise<AssetInfo | undefined> {
  if (link.kind === 'view') return { name: viewName(link.view, link.date), icon_src: ICON_SRC };
  // A read that throws at once counts as a failed read, like one that rejects.
  const item = await Promise.resolve()
    .then(() => getItem(link.root))
    .catch(() => null);
  if (!item || item.deleted || item.record.kind !== 'event') return undefined;
  const event = parseEvent(item.record.content);
  if (!event) return undefined;
  return eventAssetInfo(event);
}
