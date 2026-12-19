import { get } from 'svelte/store';
import type { AgentPubKey, ActionHash } from '@holochain/client';
import { parseEvent, type EventContent } from '../event/model';
import type { EditRule, Item } from '../tempo/client';
import { isRepeating } from '../event/repeat';
import { planDelete, planEdit, type Scope } from '../event/scope';
import { changedSince, currentItem, type GroupStore } from './group-store';

/** The localStorage key of the group of the last new event. */
export const LAST_GROUP = 'tempo.lastGroup';

export const CHANGED = 'Someone changed this event while you edited it. Close it and open it again to see the change.';

export type Change =
  | { kind: 'create'; event: EventContent; edit: EditRule; people: AgentPubKey[] }
  | { kind: 'update'; item: Item; opened?: ActionHash; series: EventContent; occurrence: string;
      event: EventContent; edit: EditRule; people: AgentPubKey[] }
  | { kind: 'delete'; item: Item; opened?: ActionHash; series: EventContent; occurrence: string };

/** The fields to store for a single event: without the repeat fields when the rule is removed. */
export function single(e: EventContent): EventContent {
  const { rrule, ...rest } = e;
  return rrule ? e : (rest as EventContent);
}

/** Whether a change of an update or delete of a repeating series needs a scope. A change of rule replaces the whole series. */
export function needsScope(c: Change): boolean {
  if (c.kind === 'create') return false;
  if (!isRepeating(c.series)) return false;
  return c.kind === 'delete' || c.edit === c.item.record.edit;
}

/** Saves a change. Returns the new item for a create, else undefined. */
export async function saveChange(group: GroupStore, c: Change, scope?: Scope): Promise<Item | undefined> {
  if (c.kind === 'create') return group.createEvent(single(c.event), { edit: c.edit, people: c.people });
  const base = currentItem(get(group.items), c.item);
  if (c.opened && changedSince(c.opened, base)) throw new Error(CHANGED);
  const repeating = isRepeating(c.series);
  if (c.kind === 'update' && c.edit !== base.record.edit) {
    const content = repeating ? planEdit(c.series, c.occurrence, 'all', c.event).update! : single(c.event);
    await group.replace(base, content, { edit: c.edit, people: c.people });
    return;
  }
  if (!repeating) {
    if (c.kind === 'delete') await group.deleteEvent(base);
    else await group.updateEvent(base, single(c.event), c.people);
    return;
  }
  if (!scope) throw new Error('Choose which events to change');
  const plan = c.kind === 'delete' ? planDelete(c.series, c.occurrence, scope) : planEdit(c.series, c.occurrence, scope, c.event);
  await group.apply(base, plan, c.kind === 'update' ? c.people : undefined);
}

/**
 * The change moved onto `current`, the newer record a peer saved, so that it saves over it. A repeating
 * change is planned on the newer series. Undefined when the record was deleted.
 */
export function rebase(c: Change, current: Item): Change | undefined {
  if (c.kind === 'create' || current.deleted) return undefined;
  const series = parseEvent(current.record.content) ?? c.series;
  return { ...c, item: current, opened: current.latest, series };
}
