import type { EditRule } from '../tempo/client';

/** The rules a "Who can change this" select offers, with their labels. */
export const RULES: [EditRule, string][] = [
  ['Creator', 'Only me'],
  ['People', 'Me and participants'],
  ['Anyone', 'Anyone in the group'],
];

/** A rule as text, for a person who cannot change it. */
export function ruleLabel(r: EditRule): string {
  return r === 'Creator' ? 'Only the organizer' : r === 'People' ? 'The organizer and participants' : 'Anyone in the group';
}
