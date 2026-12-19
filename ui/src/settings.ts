import { writable, type Readable } from 'svelte/store'

export interface Hidden {
  groups: string[]
  people: string[]
}
export interface BusySetting {
  share: boolean
  showGroup: boolean
}

type Store = Pick<Storage, 'getItem' | 'setItem'>

const K_HIDDEN = 'tempo.hidden'
const K_BUSY = 'tempo.busy.'
const K_HOME = 'tempo.homeGroup'
const K_SALT = 'tempo.busySalt'

const isStrings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'string')

export class Settings {
  private _hidden = writable<Hidden>({ groups: [], people: [] })
  private _busyChanged = writable(0)
  private _homeChanged = writable(0)
  hidden: Readable<Hidden> = { subscribe: this._hidden.subscribe }
  busyChanged: Readable<number> = { subscribe: this._busyChanged.subscribe }
  /** Changes when the home group changes, in this window or another. */
  homeChanged: Readable<number> = { subscribe: this._homeChanged.subscribe }
  private count = 0

  constructor(private storage: Store) {
    this._hidden.set(this.readHidden())
  }

  private readJson(key: string): unknown {
    try {
      const raw = this.storage.getItem(key)
      return raw == null ? undefined : JSON.parse(raw)
    } catch {
      return undefined
    }
  }

  private write(key: string, value: string) {
    try {
      this.storage.setItem(key, value)
    } catch {
      // storage full or blocked: keep working in memory
    }
  }

  private readHidden(): Hidden {
    const v = this.readJson(K_HIDDEN) as Partial<Hidden> | undefined
    if (v && typeof v === 'object' && isStrings(v.groups) && isStrings(v.people)) {
      return { groups: [...v.groups], people: [...v.people] }
    }
    return { groups: [], people: [] }
  }

  private toggle(field: keyof Hidden, id: string) {
    this._hidden.update((h) => {
      const list = h[field].includes(id) ? h[field].filter((x) => x !== id) : [...h[field], id]
      const next = { ...h, [field]: list }
      this.write(K_HIDDEN, JSON.stringify(next))
      return next
    })
  }

  /**
   * Follows the changes that this person's other windows make. The browser sends a `storage`
   * event to every other window of the same origin. Returns the stop function.
   */
  watchOtherWindows(target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>): () => void {
    const onStorage = (e: Event) => {
      const key = (e as StorageEvent).key
      if (key === null || key === K_HIDDEN) this._hidden.set(this.readHidden())
      if (key === null || key.startsWith(K_BUSY)) this._busyChanged.set(++this.count)
      if (key === null || key === K_HOME) this._homeChanged.set(++this.count)
    }
    target.addEventListener('storage', onStorage)
    return () => target.removeEventListener('storage', onStorage)
  }

  toggleGroup(id: string) {
    this.toggle('groups', id)
  }
  togglePerson(key: string) {
    this.toggle('people', key)
  }

  busy(groupId: string): BusySetting {
    const v = this.readJson(K_BUSY + groupId) as Partial<BusySetting> | undefined
    if (v && typeof v === 'object' && typeof v.share === 'boolean' && typeof v.showGroup === 'boolean') {
      return { share: v.share, showGroup: v.showGroup }
    }
    return { share: true, showGroup: false }
  }

  setBusy(groupId: string, s: BusySetting) {
    this.write(K_BUSY + groupId, JSON.stringify({ share: s.share, showGroup: s.showGroup }))
    this._busyChanged.set(++this.count)
  }

  homeGroup(ids: string[]): string {
    const v = this.readJson(K_HOME)
    return typeof v === 'string' && ids.includes(v) ? v : ids[0]
  }

  setHomeGroup(id: string) {
    this.write(K_HOME, JSON.stringify(id))
    this._homeChanged.set(++this.count)
  }

  private memorySalt: string | undefined

  salt(): string {
    const v = this.readJson(K_SALT)
    if (typeof v === 'string' && /^[0-9a-f]{32}$/.test(v)) return v
    if (!this.memorySalt) {
      const bytes = crypto.getRandomValues(new Uint8Array(16))
      this.memorySalt = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
    }
    // Kept in memory too, so a storage that cannot be written does not give a new salt on each call.
    this.write(K_SALT, JSON.stringify(this.memorySalt))
    return this.memorySalt
  }
}
