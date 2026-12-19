import type {
  AppletHash,
  AppletServices,
  AssetInfo,
  RecordInfo,
  SearchHit,
  SearchOptions,
  WAL,
  WeaveServices,
} from '@theweave/api';
import { encodeHashToBase64, type AppClient } from '@holochain/client';
import { TempoClient } from './tempo/client';
import { ROLE_NAME } from './types';
import { parseLink } from './moss/links';
import { assetInfo, ICON_SRC } from './moss/asset-info';
import { matchEvents, searchBuckets } from './moss/search';
import type { Item } from './tempo/client';
import { Temporal } from 'temporal-polyfill';

export const appletServices: AppletServices = {
  creatables: {
    // Moss names a creatable view by the label, so the key and the label are the same.
    Event: { label: 'Event', icon_src: ICON_SRC, width: 'large', height: 'large' },
  },
  getAssetInfo: async (
    appletClient: AppClient,
    wal: WAL,
    _recordInfo?: RecordInfo,
  ): Promise<AssetInfo | undefined> => {
    const link = parseLink(wal);
    if (!link) return undefined;
    const client = new TempoClient(appletClient, { role_name: ROLE_NAME });
    return assetInfo(link, (root) => client.getItem(root));
  },
  searchAssets: async (
    appletClient: AppClient,
    _appletHash: AppletHash,
    _weServices: WeaveServices,
    searchFilter: string,
    options: SearchOptions,
  ): Promise<Array<SearchHit>> => {
    if (!searchFilter.trim()) return [];
    const client = new TempoClient(appletClient, { role_name: ROLE_NAME });
    const dna = await client.dnaHash();
    const buckets = searchBuckets(Temporal.Now.plainDateISO());
    const reads = await Promise.all(buckets.map((b) => client.getBucket(b).catch(() => [] as Item[])));
    // One item can be in several month buckets.
    const items = new Map<string, Item>();
    for (const item of reads.flat()) items.set(encodeHashToBase64(item.root), item);
    return matchEvents([...items.values()], dna, searchFilter, options);
  },
  search: async (
    appletClient: AppClient,
    appletHash: AppletHash,
    weServices: WeaveServices,
    searchFilter: string,
  ): Promise<Array<WAL>> => {
    const hits = await appletServices.searchAssets!(
      appletClient,
      appletHash,
      weServices,
      searchFilter,
      { limit: 50, maxMatchesPerHit: 3 },
    );
    return hits.map((h) => h.wal);
  },
};
