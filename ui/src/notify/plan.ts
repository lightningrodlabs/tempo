import { Temporal } from 'temporal-polyfill';
import { encodeHashToBase64, type AgentPubKey } from '@holochain/client';
import type { FrameNotification } from '@theweave/api';
import type { Item } from '../tempo/client';
import { parseEvent, type EventContent } from '../event/model';
import { isRepeating, occurrences } from '../event/repeat';
import { responsesOf, rootsOf, statusOf } from '../event/response';

export interface Planned {
  key: string;
  notification: FrameNotification;
}

export interface PlanInput {
  /** All items of the group: events and responses. */
  items: Item[];
  me: AgentPubKey;
  now: Temporal.Instant;
  sent: { has(key: string): boolean };
  groupName: string;
  /** The viewer's time zone, for the start time in a message. */
  tz: string;
}

const DEFAULT_REMINDERS = [10];
/** How far ahead an invitation looks for a coming occurrence of a repeating event. */
const HORIZON = { hours: 24 * 400 };
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** For example "Mon 4 Jan 11:00", or "Mon 4 Jan" for an all-day event. */
function when(e: EventContent, tz: string): string {
  const day = (d: Temporal.PlainDate) => `${DAYS[d.dayOfWeek - 1]} ${d.day} ${MONTHS[d.month - 1]}`;
  if (e.allDay) return day(Temporal.PlainDate.from(e.start));
  const z = Temporal.PlainDateTime.from(e.start).toZonedDateTime(e.tz!).withTimeZone(tz);
  return `${day(z.toPlainDate())} ${z.toPlainTime().toString({ smallestUnit: 'minute' })}`;
}

const startOf = (e: EventContent) => Temporal.PlainDateTime.from(e.start).toZonedDateTime(e.tz!).toInstant();

/** The invitations and reminders that are due now and not yet sent. */
export function planNotifications({ items, me, now, sent, groupName, tz }: PlanInput): Planned[] {
  const meKey = encodeHashToBase64(me);
  const out: Planned[] = [];
  const add = (key: string, notification: Omit<FrameNotification, 'icon_src'>) => {
    if (!sent.has(key)) out.push({ key, notification: { icon_src: undefined, ...notification } });
  };
  const responses = items.filter((i) => i.record.kind === 'response');

  for (const item of items) {
    if (item.deleted || item.record.kind !== 'event') continue;
    const e = parseEvent(item.record.content);
    if (!e) continue;
    const root = encodeHashToBase64(item.root);
    const mine = encodeHashToBase64(item.record.creator) === meKey;
    const invited = !mine && (!!e.everyone || item.record.people.some((p) => encodeHashToBase64(p) === meKey));
    if (!mine && !invited) continue;

    const roots = rootsOf(item);
    if (invited && responsesOf(responses, roots, me).length === 0) {
      const next = occurrences(e, now, now.add(HORIZON))[0];
      if (next) {
        add(`invite.${root}`, {
          title: 'You are scheduled',
          body: `${e.title} · ${when(next.event, tz)} · ${groupName}`,
          notification_type: 'scheduled',
          urgency: 'high',
          timestamp: Math.floor(item.timestamp / 1000),
        });
      }
    }

    if (e.allDay) continue;
    const reminders = e.reminders ?? DEFAULT_REMINDERS;
    if (!reminders.length) continue;
    const lead = Math.max(...reminders);
    for (const o of occurrences(e, now, now.add({ minutes: lead + 1 }))) {
      if (invited && statusOf(responses, roots, me, isRepeating(e) ? o.key : undefined) === 'declined') continue;
      const start = startOf(o.event);
      if (Temporal.Instant.compare(now, start) >= 0) continue;
      for (const m of [...reminders].sort((a, b) => a - b)) {
        if (Temporal.Instant.compare(start.subtract({ minutes: m }), now) > 0) continue;
        add(`remind.${root}.${o.key}.${m}`, {
          title: `In ${m} min: ${o.event.title}`,
          body: `${when(o.event, tz)} · ${groupName}`,
          notification_type: 'reminder',
          urgency: 'high',
          timestamp: now.epochMilliseconds,
        });
      }
    }
  }
  return out;
}
