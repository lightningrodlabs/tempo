import { encodeHashToBase64 } from '@holochain/client'
import { Temporal } from 'temporal-polyfill'
import { idOf, type ScheduleXEvent } from '../event/schedulex'
import { toViewer } from '../event/time'
import type { Level } from './model'
import type { Range, TimeBox } from './view'

export interface BackgroundEvent {
  start: Temporal.PlainDate | Temporal.ZonedDateTime
  end: Temporal.PlainDate | Temporal.ZonedDateTime
  style: Record<string, string>
  title?: string
}

const creatorOf = (box: TimeBox) => encodeHashToBase64(box.item.record.creator)

/** `Busy: <name>`, or `Busy: <name> (<group>)` with a label, or `Busy` without a known name. */
export function boxTitle(box: TimeBox, names: Map<string, string>): string {
  const name = names.get(creatorOf(box))
  if (!name) return 'Busy'
  return box.label ? `Busy: ${name} (${box.label})` : `Busy: ${name}`
}

/** A Schedule-X event for a box: id `busy-<groupId>-<root>-<occurrence>`, calendar `busy`, no drag, no resize. */
export function boxEvent(box: TimeBox, names: Map<string, string>, tz: string): ScheduleXEvent & { _options: object } {
  const r = toViewer(box.time, tz)
  const end = box.time.allDay ? (r.end as Temporal.PlainDate).subtract({ days: 1 }) : r.end
  const classes = ['tempo-busy']
  if (box.level !== 'absolute') classes.push('tempo-soft')
  return {
    id: idOf(`busy-${box.groupId}`, box.item.root, box.occurrence),
    title: boxTitle(box, names),
    start: r.start,
    end,
    calendarId: 'busy',
    _options: { disableDND: true, disableResize: true, additionalClasses: classes },
  }
}

const HATCH = (color: string, angle = 45) =>
  `repeating-linear-gradient(${angle}deg, ${color}, ${color} 3px, transparent 3px, transparent 8px)`

/** The fill of blocked time: prefer not is a light single hatch, the other levels a darker cross-hatch. */
export function bandBackground(level: Level): string {
  if (level !== 'prefer-not') {
    const c = 'rgba(128, 128, 128, 0.5)'
    return `${HATCH(c)}, ${HATCH(c, -45)}`
  }
  return HATCH('rgba(128, 128, 128, 0.25)')
}
const OUTSIDE = 'rgba(128, 128, 128, 0.12)'

/** Schedule-X background events for the bands and the outside time, in the viewer's zone. */
export function backgroundEvents(bands: TimeBox[], outside: Range[], tz: string): BackgroundEvent[] {
  const out: BackgroundEvent[] = bands.map((b) => {
    const r = toViewer(b.time, tz)
    const end = b.time.allDay ? (r.end as Temporal.PlainDate).subtract({ days: 1 }) : r.end
    const e: BackgroundEvent = { start: r.start, end, style: { background: bandBackground(b.level) } }
    if (b.label) e.title = b.label
    return e
  })
  for (const r of outside)
    out.push({
      start: r.from.toZonedDateTimeISO(tz),
      end: r.to.toZonedDateTimeISO(tz),
      style: { background: OUTSIDE },
    })
  return out
}
