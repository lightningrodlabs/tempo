import { CallableCell } from '@holochain-open-dev/tryorama';

// Placeholder helpers — fill in as the tempo zome grows.
// Pattern: a `sample<EntryType>(cell, partial = {})` factory plus a
// `create<EntryType>(cell, sample?)` zome-call wrapper, mirroring
// emergence/tests/src/emergence/emergence/common.ts.
export const ZOME_NAME = 'tempo';

export async function pingTempo(_cell: CallableCell): Promise<void> {
  // No zome functions defined yet. Reserved for the first real call.
}
