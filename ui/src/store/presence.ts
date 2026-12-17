import type { AgentPubKeyB64 } from '@holochain/client';

/** The Moss presence list: the last status Moss reported for each agent. */
export type Statuses = Record<AgentPubKeyB64, { status: string }>;

/**
 * Who gets a change signal: the peers that Moss reports as online or inactive (online, but idle).
 * Before Moss reports any status, every peer gets the signal.
 * A peer that gets no signal reads on the timer.
 */
export function signalTargets<T>(peers: T[], key: (peer: T) => AgentPubKeyB64, statuses: Statuses | undefined): T[] {
  if (!statuses || Object.keys(statuses).length === 0) return peers;
  return peers.filter((peer) => {
    const status = statuses[key(peer)]?.status;
    return status === 'online' || status === 'inactive';
  });
}
