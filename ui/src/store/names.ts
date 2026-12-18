import { encodeHashToBase64 } from '@holochain/client';
import { readable, type Readable } from 'svelte/store';
import type { GroupStore } from './group-store';

async function namesOf(g: GroupStore): Promise<[string, string][]> {
  try {
    const members = await g.directory.members();
    const pairs = await Promise.all(members.map(async (a) => [encodeHashToBase64(a), await g.directory.nickname(a)] as const));
    return pairs.filter((p): p is [string, string] => p[1] !== undefined);
  } catch (e) {
    console.error(`[Tempo] the members of group ${g.meta.id} did not load`, e);
    return [];
  }
}

/** The nickname of each member of every group, by agent key (base64). Loads once. A failed group is logged and skipped. */
export function memberNames(groups: GroupStore[]): Readable<Map<string, string>> {
  let loading: Promise<Map<string, string>> | undefined;
  return readable(new Map<string, string>(), (set) => {
    let live = true;
    loading ??= Promise.all(groups.map(namesOf)).then((all) => new Map(all.flat()));
    loading.then((m) => live && set(m));
    return () => {
      live = false;
    };
  });
}
