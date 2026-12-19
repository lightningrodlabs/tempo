import { describe, expect, it } from 'vitest';
import { encodeHashToBase64 } from '@holochain/client';
import { colorFor, groupsFromRenderInfo } from './moss';
import { GROUP_COLORS } from './store/calendar-store';

const h = (n: number) => new Uint8Array(39).fill(n);
const client = (n: number) => ({ tag: n }) as any;
const profiles = (n: number) => ({ ptag: n }) as any;

describe('groupsFromRenderInfo', () => {
  it('makes one group for an applet view', async () => {
    const weave: any = {
      renderInfo: { type: 'applet-view', appletHash: h(1), appletClient: client(1), profilesClient: profiles(1), groupProfiles: [{ name: 'Devs' }] },
    };
    const groups = await groupsFromRenderInfo(weave);
    expect(groups).toHaveLength(1);
    expect(groups[0].meta).toEqual({ id: encodeHashToBase64(h(1)), name: 'Devs', color: GROUP_COLORS[0] });
    expect(groups[0].client).toEqual(client(1));
    expect(groups[0].profiles).toEqual(profiles(1));
  });

  it('makes one group per applet in the cross-group view, sorted by group name', async () => {
    const weave: any = {
      renderInfo: {
        type: 'cross-group-view',
        applets: new Map([
          [h(1), { appletClient: client(1), profilesClient: profiles(1) }],
          [h(2), { appletClient: client(2), profilesClient: profiles(2) }],
          [h(3), { appletClient: client(3), profilesClient: profiles(3) }],
        ]),
      },
      appletInfo: async (a: Uint8Array) => (a[0] === 3 ? undefined : { groupsHashes: [h(a[0] + 10)] }),
      groupProfile: async (g: Uint8Array) => ({ name: g[0] === 11 ? 'Zeta' : 'Alpha' }),
    };
    const groups = await groupsFromRenderInfo(weave);
    expect(groups.map((g) => g.meta.name)).toEqual(['Alpha', 'Group', 'Zeta']);
    expect(groups.map((g) => g.meta.color)).toEqual([colorFor(0), colorFor(1), colorFor(2)]);
    expect(groups[0].client).toEqual(client(2));
  });

  it('adds the instance name when a group has more than one instance', async () => {
    const weave: any = {
      renderInfo: {
        type: 'cross-group-view',
        applets: new Map([
          [h(1), { appletClient: client(1), profilesClient: profiles(1) }],
          [h(2), { appletClient: client(2), profilesClient: profiles(2) }],
          [h(3), { appletClient: client(3), profilesClient: profiles(3) }],
        ]),
      },
      appletInfo: async (a: Uint8Array) => ({
        appletName: ['', 'Tempo', 'Board meetings', 'Tempo'][a[0]],
        groupsHashes: [h(a[0] === 3 ? 12 : 11)],
      }),
      groupProfile: async (g: Uint8Array) => ({ name: g[0] === 11 ? 'Labs' : 'Fishy' }),
    };
    const groups = await groupsFromRenderInfo(weave);
    expect(groups.map((g) => g.meta.name)).toEqual(['Fishy', 'Labs · Board meetings', 'Labs · Tempo']);
  });

  it('keeps the group icon from Moss', async () => {
    const weave: any = {
      renderInfo: { type: 'cross-group-view', applets: new Map([[h(1), { appletClient: client(1), profilesClient: profiles(1) }]]) },
      appletInfo: async () => ({ appletName: 'Tempo', groupsHashes: [h(11)] }),
      groupProfile: async () => ({ name: 'Labs', icon_src: 'data:image/png;base64,AA' }),
    };
    const groups = await groupsFromRenderInfo(weave);
    expect(groups[0].meta.icon).toBe('data:image/png;base64,AA');
  });

  it('keeps the group icon in an applet view', async () => {
    const weave: any = {
      renderInfo: {
        type: 'applet-view', appletHash: h(1), appletClient: client(1), profilesClient: profiles(1),
        groupProfiles: [{ name: 'Devs', icon_src: 'data:x' }],
      },
    };
    const groups = await groupsFromRenderInfo(weave);
    expect(groups[0].meta.icon).toBe('data:x');
  });
});
