import type {
  AppletHash,
  AppletServices,
  AssetInfo,
  RecordInfo,
  WAL,
  WeaveServices,
} from '@theweave/api';
import type { AppClient } from '@holochain/client';
import { TempoClient } from './tempo/client';
import { ROLE_NAME } from './types';
import { parseLink } from './moss/links';
import { assetInfo, ICON_SRC } from './moss/asset-info';

export const appletServices: AppletServices = {
  creatables: {
    event: { label: 'Event', icon_src: ICON_SRC, width: 'large', height: 'large' },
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
  search: async (
    _appletClient: AppClient,
    _appletHash: AppletHash,
    _weServices: WeaveServices,
    _searchFilter: string,
  ): Promise<Array<WAL>> => {
    return [];
  },
};
