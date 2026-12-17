import { encodeHashToBase64, type AppClient } from '@holochain/client';
import type { WeaveClient } from '@theweave/api';
import type { ProfilesClient } from '@holochain-open-dev/profiles';
import { GROUP_COLORS } from './store/calendar-store';
import type { GroupMeta } from './store/group-store';

export interface MossGroup {
  meta: GroupMeta;
  client: AppClient;
  profiles: ProfilesClient;
}

export function colorFor(index: number): string {
  return GROUP_COLORS[index % GROUP_COLORS.length];
}

async function groupName(weave: WeaveClient, appletHash: Uint8Array): Promise<string> {
  try {
    const info = await weave.appletInfo(appletHash);
    const groupHash = info?.groupsHashes[0];
    if (!groupHash) return 'Group';
    const profile = await weave.groupProfile(groupHash);
    return profile?.name ?? 'Group';
  } catch {
    return 'Group';
  }
}

/**
 * The Tempo instances that this view shows: one in an applet view, one per
 * instance in the cross-group view. An instance shared with several groups
 * shows under the first group that Moss reports.
 */
export async function groupsFromRenderInfo(weave: WeaveClient): Promise<MossGroup[]> {
  const info = weave.renderInfo as any;
  if (info.type === 'applet-view') {
    return [
      {
        meta: {
          id: encodeHashToBase64(info.appletHash),
          name: info.groupProfiles?.[0]?.name ?? 'Group',
          color: colorFor(0),
        },
        client: info.appletClient,
        profiles: info.profilesClient,
      },
    ];
  }
  const entries = [...(info.applets as Map<Uint8Array, { appletClient: AppClient; profilesClient: ProfilesClient }>)];
  const named = await Promise.all(
    entries.map(async ([hash, clients]) => ({ hash, clients, name: await groupName(weave, hash) })),
  );
  named.sort((a, b) => a.name.localeCompare(b.name));
  return named.map((n, i) => ({
    meta: { id: encodeHashToBase64(n.hash), name: n.name, color: colorFor(i) },
    client: n.clients.appletClient,
    profiles: n.clients.profilesClient,
  }));
}
