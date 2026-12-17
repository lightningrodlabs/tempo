import { encodeHashToBase64, type AgentPubKey } from '@holochain/client';
import type { Item } from '../tempo/client';

export type Status = 'accepted' | 'declined' | 'maybe';
const STATUSES: Status[] = ['accepted', 'declined', 'maybe'];

/** The content of a record of kind `response`: one person's answer to an event. */
export interface ResponseContent {
  v: 1;
  /** The root of the event, base64. */
  event: string;
  status: Status;
  /** The occurrence key, if the answer is for one occurrence only. */
  occurrence?: string;
}

export function parseResponse(json: string): ResponseContent | undefined {
  let raw: any;
  try {
    raw = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (!raw || typeof raw !== 'object' || raw.v !== 1) return undefined;
  if (typeof raw.event !== 'string' || !STATUSES.includes(raw.status)) return undefined;
  if (raw.occurrence !== undefined && typeof raw.occurrence !== 'string') return undefined;
  return raw as ResponseContent;
}

/**
 * The responses in `items` that `agent` wrote for the event `eventRoot`, with their content.
 * `eventRoot` can list several roots: a split-off series counts the answers to the series it came from.
 */
export function responsesOf(items: Iterable<Item>, eventRoot: string | string[], agent: AgentPubKey) {
  const roots = new Set(typeof eventRoot === 'string' ? [eventRoot] : eventRoot);
  const me = encodeHashToBase64(agent);
  const out: { item: Item; content: ResponseContent }[] = [];
  for (const item of items) {
    if (item.deleted || item.record.kind !== 'response') continue;
    // Only the agent's own records count: the author of the revision and the creator of the record.
    if (encodeHashToBase64(item.author) !== me || encodeHashToBase64(item.record.creator) !== me) continue;
    const content = parseResponse(item.record.content);
    if (content && roots.has(content.event)) out.push({ item, content });
  }
  return out;
}

/**
 * The answer of `agent` to the event `eventRoot`, for `occurrence` if given. An answer for the
 * occurrence beats the answer for the series. Among equal answers, the newest wins.
 */
export function statusOf(responses: Iterable<Item>, eventRoot: string | string[], agent: AgentPubKey, occurrence?: string): Status | undefined {
  const mine = responsesOf(responses, eventRoot, agent);
  const newest = (list: typeof mine) => list.sort((a, b) => b.item.timestamp - a.item.timestamp)[0]?.content.status;
  const forOccurrence = occurrence ? newest(mine.filter((r) => r.content.occurrence === occurrence)) : undefined;
  return forOccurrence ?? newest(mine.filter((r) => r.content.occurrence === undefined));
}

/** The roots whose answers count for the event `item`: its own, and the series it was split from. */
export function rootsOf(item: Item): string[] {
  const roots = [encodeHashToBase64(item.root)];
  try {
    const from = JSON.parse(item.record.content).splitFrom;
    if (typeof from === 'string') roots.push(from);
  } catch {
    // Content that does not parse has no other root.
  }
  return roots;
}

/** The root that answers to `item` are keyed to: the series it was split from, else its own root. */
export function answerRoot(item: Item): string {
  const roots = rootsOf(item);
  return roots[roots.length - 1];
}
