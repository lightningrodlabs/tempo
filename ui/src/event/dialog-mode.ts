import type { AgentPubKey } from '@holochain/client';
import { mayEdit, type Item } from '../tempo/client';
import type { EditorDraft } from '../components/EventDialog.svelte';
import type { EventContent } from './model';
import { linkedEvent } from '../moss/open';

/**
 * Whether the event dialog shows the form: for a new event, or an event the viewer may change that is
 * not still arriving. Once the form shows, it stays, so a change by a peer does not lose what was typed.
 */
/** Whether a request to close is refused: the form closes only by its buttons, not by a click beside it or Escape. */
export function blocksClose(formShown: boolean, source: string): boolean {
  return formShown && (source === 'overlay' || source === 'keyboard');
}

export function showsForm(shown: boolean, item: Item | undefined, me: AgentPubKey): boolean {
  if (shown || !item) return true;
  return !item.provisional && mayEdit(item.record, me);
}

/**
 * The event that the read-only view shows: the clicked occurrence as the store holds it now, so a
 * change by a peer shows. Falls back to `opened` when the store has no readable event.
 */
export function shownEvent(item: Item | undefined, occurrence: string, opened: EventContent, viewerTz: string): EventContent {
  return (item && linkedEvent(item, occurrence, viewerTz)?.event) ?? opened;
}

/** The edit draft opened again on `item` as the store holds it now, dropping what was typed. Undefined when deleted. */
export function reopened(draft: EditorDraft, item: Item, viewerTz: string): EditorDraft | undefined {
  if (draft.mode !== 'edit') return undefined;
  const found = linkedEvent(item, draft.occurrence, viewerTz);
  if (!found) return undefined;
  return { ...draft, item, event: found.event, occurrence: found.occurrence, series: found.series };
}
