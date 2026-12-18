import type { Status } from './response';
import { externalFrom } from './draft';

/** A member of the group. `key` is the agent key in base64. */
export interface Person { key: string; name: string }
/** A person outside Moss, as in `EventContent.external`. */
export type Outside = { name: string; contact: string };

export type Row =
  | { kind: 'member'; key: string; name: string; status?: Status | 'organizer'; me: boolean; removable: boolean }
  | { kind: 'outside'; index: number; name: string; contact: string; removable: boolean };

/** The rows of the people list: the organizer, then the other participants, then the outside people. */
export function peopleRows(i: {
  organizer: string; me: string; people: string[]; external: Outside[];
  members: Person[]; editable: boolean; statusOf?: (key: string) => Status | undefined;
}): Row[] {
  const names = new Map(i.members.map((m) => [m.key, m.name]));
  const member = (key: string, organizer: boolean): Row => {
    const row: Row = { kind: 'member', key, name: names.get(key) ?? 'Unknown', me: key === i.me, removable: i.editable && !organizer };
    if (organizer) row.status = 'organizer';
    else if (i.statusOf) row.status = i.statusOf(key);
    return row;
  };
  const others = [...new Set(i.people)].filter((k) => k !== i.organizer);
  return [
    member(i.organizer, true),
    ...others.map((k) => member(k, false)),
    ...i.external.map((p, index): Row => ({ kind: 'outside', index, name: p.name, contact: p.contact, removable: i.editable })),
  ];
}

export type Choice = { kind: 'everyone' } | { kind: 'member'; key: string; name: string } | ({ kind: 'outside' } & Outside);

const EVERYONE = 'everyone in the group';
const MAX_MEMBERS = 8;

/** What "Add people…" offers for `query`: everyone, the members not yet chosen, and an outside person. */
export function addChoices(query: string, members: Person[], chosen: string[], everyone: boolean): Choice[] {
  const q = query.trim().toLowerCase();
  const out: Choice[] = [];
  if (!everyone) {
    if (q === '') out.push({ kind: 'everyone' });
    const found = members
      .filter((m) => !chosen.includes(m.key) && m.name.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, MAX_MEMBERS);
    out.push(...found.map((m): Choice => ({ kind: 'member', key: m.key, name: m.name })));
    if (q !== '' && EVERYONE.startsWith(q)) out.push({ kind: 'everyone' });
  }
  if (q && !members.some((m) => m.name.toLowerCase() === q)) {
    const outside = externalFrom(query.replace(/\n/g, ' '))[0];
    if (outside) out.push({ kind: 'outside', ...outside });
  }
  return out;
}

/** The answer counts, like "2 yes · 1 no answer", without the zero counts. */
export function countsText(statuses: (Status | undefined)[]): string {
  const count = (s: Status | undefined) => statuses.filter((x) => x === s).length;
  const parts: [number, string][] = [
    [count('accepted'), 'yes'],
    [count('maybe'), 'maybe'],
    [count('declined'), 'no'],
    [count(undefined), 'no answer'],
  ];
  return parts.filter(([n]) => n > 0).map(([n, label]) => `${n} ${label}`).join(' · ');
}

/** The summary of everyone invited: the invitees without the organizer, and their answer counts. */
export function everyoneSummary(rows: Row[]): { n: number; counts: string } {
  const statuses: (Status | undefined)[] = [];
  for (const r of rows) {
    if (r.kind === 'member' && r.status !== 'organizer') statuses.push(r.status);
  }
  return { n: statuses.length, counts: countsText(statuses) };
}
