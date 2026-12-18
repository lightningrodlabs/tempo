import {
  type AppClient,
  encodeHashToBase64,
  decodeHashFromBase64,
  type DnaHash,
  type CellInfo,
  CellType,
  type CellId,
  type ProvisionedCell,
  type AppInfo,
} from '@holochain/client';
import { get, writable, type Writable } from 'svelte/store';
import { ProfilesClient, ProfilesStore } from '@holochain-open-dev/profiles';
import type { WeaveClient } from '@theweave/api';
import { v7 as uuidv7 } from 'uuid';
import { asyncDerived, type Loadable } from '@square/svelte-store';
import { hashEqual } from '../utils';
import { ROLE_NAME } from '../types';
import { TempoClient } from '../tempo/client';
import type { Statuses } from '../store/presence';
import { GroupStore, type Directory } from '../store/group-store';
import { CalendarStore, GROUP_COLORS } from '../store/calendar-store';
import { Settings } from '../settings';

export interface CellInfoNormalized {
  originalDnaHash: Uint8Array;
  cellId: CellId;
  cellInfo: CellInfo;
  roleName: string;
  name: string;
  networkSeed: string;
  displayName: string;
}

// Per-cell store. As tempo grows, hang additional clients off this
// (event client, file storage, etc) — the rest of the UI already accesses
// it via `cloneManagerStore.activeStore`.
export class TempoStore {
  constructor(
    public profilesStore: ProfilesStore,
    public dnaHash: Uint8Array,
    public calendar: CalendarStore,
  ) {}
}

/** The agents of a cell that have a profile, without me. */
/** The members of a group: the agents with a profile, and their nicknames. */
export function directoryOf(profilesClient: ProfilesClient, online?: () => Statuses | undefined): Directory {
  return {
    online,
    members: () => profilesClient.getAgentsWithProfile(),
    nickname: async (agent) => (await profilesClient.getAgentProfile(agent))?.entry.nickname,
    avatar: async (agent) => (await profilesClient.getAgentProfile(agent))?.entry.fields?.avatar || undefined,
  };
}

export class CloneManagerStore {
  activeDnaHash: Writable<DnaHash>;
  activeCellInfoNormalized: Loadable<CellInfoNormalized | undefined>;
  activeStore: Loadable<TempoStore | undefined>;
  needsOnboarding: Writable<boolean>;

  constructor(
    public client: AppClient,
    public weaveClient?: WeaveClient,
  ) {
    this.needsOnboarding = writable(false);
    this.activeDnaHash = writable<DnaHash>();
    this.activeDnaHash.subscribe(this._saveActiveDnaHash);

    this.activeCellInfoNormalized = asyncDerived(
      this.activeDnaHash,
      async ($activeDnaHash) => {
        const appInfo = await this.client.appInfo();
        if (!appInfo) return undefined;

        if (!$activeDnaHash) {
          await this._loadActiveDnaHash(appInfo);
          $activeDnaHash = get(this.activeDnaHash);
        }
        if (!$activeDnaHash) {
          return undefined;
        }

        const cellInfo = this._findCellInfoWithDnaHash(appInfo, $activeDnaHash);
        if (!cellInfo) return undefined;

        const first = appInfo.cell_info[ROLE_NAME][0];
        if (first.type !== CellType.Provisioned) return undefined;
        return this._makeCellInfoNormalized(first.value, cellInfo);
      },
    );

    this.activeStore = asyncDerived(
      [this.activeDnaHash, this.activeCellInfoNormalized],
      async ([$activeDnaHash, $activeCellInfoNormalized]) => {
        if (!$activeDnaHash || !$activeCellInfoNormalized) {
          return undefined;
        }
        const roleName = $activeCellInfoNormalized.roleName;

        const profilesClient =
          this.weaveClient !== undefined
            ? (this.weaveClient.renderInfo as any).profilesClient
            : new ProfilesClient(this.client, roleName);

        const profilesStore = new ProfilesStore(profilesClient, {
          avatarMode: 'avatar-optional',
          minNicknameLength: 3,
          additionalFields: [],
        });

        const group = new GroupStore(
          {
            id: encodeHashToBase64($activeDnaHash),
            name: $activeCellInfoNormalized.displayName,
            color: GROUP_COLORS[0],
          },
          new TempoClient(this.client, { cell_id: $activeCellInfoNormalized.cellId }),
          directoryOf(profilesClient),
        );
        const viewerTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
        return new TempoStore(profilesStore, $activeDnaHash, new CalendarStore([group], viewerTz, new Settings(localStorage)));
      },
    );
  }

  async hasClones(): Promise<boolean> {
    const appInfo = await this.client.appInfo();
    if (!appInfo) return false;
    const cells = appInfo.cell_info[ROLE_NAME];
    return cells.some((cell) => cell.type === CellType.Cloned);
  }

  // Explicitly resolve the active DNA hash (from localStorage or a default)
  // before any consumer reads activeStore/activeCellInfoNormalized. Avoids
  // races inside the asyncDerived chain where the initial bootstrap fires
  // with an undefined hash.
  async bootstrap(): Promise<void> {
    const appInfo = await this.client.appInfo();
    if (!appInfo) return;
    await this._loadActiveDnaHash(appInfo);
  }

  async list(): Promise<CellInfoNormalized[]> {
    const appInfo = await this.client.appInfo();
    if (!appInfo) return [];
    const cells = appInfo.cell_info[ROLE_NAME];

    const first = appInfo.cell_info[ROLE_NAME][0];
    if (first.type !== CellType.Provisioned) {
      throw new Error('incorrect cell type, must be provisioned');
    }
    const provisioned = first.value;
    let cellsNormalized = cells
      .map((cell) => this._makeCellInfoNormalized(provisioned, cell))
      .filter((c): c is CellInfoNormalized => c !== undefined);

    // In non-Weave mode, hide the provisioned cell from the network list —
    // the user works only with clones they explicitly created or joined.
    if (this.weaveClient === undefined) {
      cellsNormalized = cellsNormalized.filter(
        (c) => c.cellInfo.type !== CellType.Provisioned,
      );
    }

    cellsNormalized.sort((a, b) => (a.networkSeed < b.networkSeed ? -1 : 1));
    return cellsNormalized;
  }

  create(name: string) {
    return this.client.createCloneCell({
      role_name: ROLE_NAME,
      name,
      modifiers: { network_seed: uuidv7() },
    });
  }

  join(name: string, networkSeed: string) {
    return this.client.createCloneCell({
      role_name: ROLE_NAME,
      name,
      modifiers: { network_seed: networkSeed },
    });
  }

  disable(cellId: CellId) {
    return this.client.disableCloneCell({
      clone_cell_id: { type: 'dna_hash', value: cellId[0] },
    });
  }

  enable(cellId: CellId) {
    return this.client.enableCloneCell({
      clone_cell_id: { type: 'dna_hash', value: cellId[0] },
    });
  }

  activate(cellId: CellId) {
    this.activeDnaHash.set(cellId[0]);
  }

  private async _loadActiveDnaHash(appInfo: AppInfo) {
    const activeDnaHashB64 = localStorage.getItem('activeDnaHash');

    if (activeDnaHashB64 !== null && activeDnaHashB64 !== undefined) {
      const activeDnaHash = decodeHashFromBase64(activeDnaHashB64);
      const matchingCellInfo = this._findCellInfoWithDnaHash(appInfo, activeDnaHash);

      if (matchingCellInfo !== undefined) {
        if (
          this.weaveClient === undefined &&
          matchingCellInfo.type === CellType.Provisioned
        ) {
          // Provisioned cell isn't a "joined network" outside of Weave — fall through.
        } else {
          this.activeDnaHash.set(activeDnaHash);
          return;
        }
      }
    }

    this._setDefaultActiveDnaHash(appInfo);
  }

  private _setDefaultActiveDnaHash(appInfo: AppInfo) {
    if (this.weaveClient !== undefined) {
      const first = appInfo.cell_info[ROLE_NAME][0];
      if (first.type !== CellType.Provisioned) {
        throw new Error('incorrect cell type, must be provisioned');
      }
      this.activeDnaHash.set(first.value.cell_id[0]);
      return;
    }

    const firstClone = appInfo.cell_info[ROLE_NAME].find(
      (c: CellInfo) => c.type === CellType.Cloned && c.value.enabled,
    );
    if (firstClone && firstClone.type === CellType.Cloned) {
      this.activeDnaHash.set(firstClone.value.cell_id[0]);
    } else {
      this.needsOnboarding.set(true);
    }
  }

  private _saveActiveDnaHash(val: DnaHash) {
    if (val !== undefined && val !== null) {
      localStorage.setItem('activeDnaHash', encodeHashToBase64(val));
    }
  }

  private _findCellInfoWithDnaHash(
    appInfo: AppInfo,
    dnaHash: Uint8Array,
  ): CellInfo | undefined {
    return appInfo.cell_info[ROLE_NAME].find((cellInfo: CellInfo) => {
      if (cellInfo.type === CellType.Provisioned) {
        return hashEqual(cellInfo.value.cell_id[0], dnaHash);
      } else if (cellInfo.type === CellType.Cloned) {
        return hashEqual(cellInfo.value.cell_id[0], dnaHash);
      }
      return false;
    });
  }

  private _makeCellInfoNormalized(
    provisioned: ProvisionedCell,
    cell: CellInfo,
  ): CellInfoNormalized | undefined {
    const originalDnaHash = provisioned.cell_id[0];

    if (cell.type === CellType.Provisioned) {
      return {
        originalDnaHash,
        cellId: cell.value.cell_id,
        cellInfo: cell,
        roleName: ROLE_NAME,
        name: cell.value.name,
        networkSeed: cell.value.dna_modifiers.network_seed,
        displayName:
          cell.value.dna_modifiers.network_seed === '' ? 'Public' : cell.value.name,
      };
    } else if (cell.type === CellType.Cloned) {
      return {
        originalDnaHash,
        cellId: cell.value.cell_id,
        cellInfo: cell,
        roleName: cell.value.clone_id,
        name: cell.value.name,
        networkSeed: cell.value.dna_modifiers.network_seed,
        displayName:
          cell.value.dna_modifiers.network_seed === '' ? 'Public' : cell.value.name,
      };
    }
    return undefined;
  }
}
