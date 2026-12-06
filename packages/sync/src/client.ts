import type { FileSystem } from '@hatch/vault'
import { deviceBaseStore } from './bases.ts'
import { createEncryption, encryptedApi, type EncryptedSyncApi, type EncryptionInfo, hashWith, liveCipher, type LiveCipher, unlock, type VaultKeys, type VersionStore } from './crypto.ts'
import { type FileVersion, httpSyncAccount, httpSyncApi, type RemoteVault, type SyncApi, SyncError } from './http.ts'
import { type BaseStore, memoryBaseStore, SyncEngine, type SyncReport, type SyncState } from './engine.ts'
import { forgetKeys, loadKeys, saveKeys } from './keyStore.ts'

export type SyncStatusKind = 'off' | 'idle' | 'syncing' | 'offline' | 'error' | 'held' | 'locked'

export interface SyncStatus {
  status: SyncStatusKind
  /** `owner` is set when someone else's vault is shared with you */
  remote: { id: string; name: string; encrypted?: boolean; owner?: string; readOnly?: boolean } | null
  lastSync: number | null
  error: string | null
  /** Local deletions waiting for a yes */
  held: string[]
  /** Changes here the server won't take: their folder is view-only for this account, or hidden. They stay on this device. */
  refused?: string[]
  /** Encrypted vaults: files from the server that failed an integrity check and weren't used. Kept until dismissed. */
  untrusted?: string[]
  /** Encrypted vaults: deletes the server reported that no device with the key signed. The files stay here. Kept until dismissed. */
  unconfirmedDeletes?: string[]
}

/** Each warning list keeps at most this many entries */
const WARN_MAX = 200

/** Not linked to a server vault */
export const SYNC_OFF: SyncStatus = { status: 'off', remote: null, lastSync: null, error: null, held: [] }

interface Link {
  id: string
  name: string
  encryption?: EncryptionInfo | null
  /** The owner's name, for a vault shared with you */
  owner?: string | null
  /** A vault you may only read: changes here aren't sent, and there's no live editing */
  readOnly?: boolean
}

/** Small state kept on the device (the link, sync state, the last sync time). The notes app passes its platform settings. */
export interface SyncSettings {
  get<T>(key: string, fallback: T): T
  set(key: string, value: unknown): void
}

/** Where an encrypted vault's keys are kept on this device */
export interface SyncKeyStore {
  save(id: string, keys: VaultKeys): Promise<void>
  load(id: string): Promise<VaultKeys | null>
  forget(id: string): Promise<void>
}

/**
 * IndexedDB with non-extractable keys where there is one. Without IndexedDB
 * (Node, tests) the raw key goes into the settings, so pass this only where
 * those settings are as private as the vault.
 */
export const deviceKeyStore = (settings: SyncSettings): SyncKeyStore => ({
  save: (id, keys) => saveKeys(id, keys, settings),
  load: (id) => loadKeys(id, settings),
  forget: (id) => forgetKeys(id, settings),
})

/** Keys kept only while the process runs: an encrypted vault asks for its passphrase on each start */
export function memoryKeyStore(): SyncKeyStore {
  const map = new Map<string, VaultKeys>()
  return { save: async (id, k) => void map.set(id, k), load: async (id) => map.get(id) ?? null, forget: async (id) => void map.delete(id) }
}

/** Settings in memory, for tests and scripts */
export function memorySettings(): SyncSettings & { map: Map<string, unknown> } {
  const map = new Map<string, unknown>()
  return { map, get: <T>(k: string, f: T) => (map.has(k) ? (map.get(k) as T) : f), set: (k, v) => void map.set(k, v) }
}

export interface SyncClientOptions {
  /** fetch with the account's session, like `createAccountClient(...).request` */
  request: SyncRequest
  /** The local vault's files */
  fs: FileSystem
  /** Names the local vault on this device (its folder path), so two vaults keep separate state */
  key: string
  settings: SyncSettings
  /** Short label for conflict copies, like "Phone" */
  device: string
  /** Where an encrypted vault's keys stay: IndexedDB where there is one, else memory only (see `deviceKeyStore`) */
  keys?: SyncKeyStore
  /** Merge notes changed on both sides when their changes don't overlap. `mergeText` from @hatch/text is the usual one. */
  merge?: (base: string, ours: string, theirs: string) => string | null
  /** Where merges keep the last agreed version of each note: IndexedDB where there is one, else memory */
  bases?: (vaultId: string) => BaseStore
  /** Every change of status, as a patch */
  onStatus?: (s: Partial<SyncStatus>) => void
  /** Files changed on disk because of a pull */
  onPulled?: (report: SyncReport) => void | Promise<void>
}

/** fetch with the account's session */
export type SyncRequest = (path: string, init?: RequestInit) => Promise<Response>

const INTERVAL = 30_000
const AFTER_SAVE = 2_000
const ROLE_CHECK = 5 * 60_000

/**
 * Keeps one local vault in step with one remote vault: linking, unlocking,
 * the sync loop and its timing, held deletes, live editing's holds, and the
 * vault's history. Runs on a timer, on focus, and shortly after each save.
 * Any app on Hatch can use it with any FileSystem (the notes app's Cloud is
 * one). Storage is swappable: settings for small state, `keys` for an
 * encrypted vault's keys, `bases` for what merges need.
 */
export class SyncClient {
  private engine: SyncEngine | null = null
  /** The linked vault's server calls (sealed for encrypted vaults), for its history */
  private api: SyncApi | null = null
  private sealed: EncryptedSyncApi | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private soonTimer: ReturnType<typeof setTimeout> | null = null
  /** Deletions the user OK'd, exactly the list they saw */
  private confirmed: ReadonlySet<string> | null = null
  /** Files the person just deleted in the app on purpose (a whole folder) */
  private allowed = new Set<string>()
  /** Notes open live that another device saves: left alone here until released */
  private held = new Set<string>()
  /** Told after a run uploads a file, with the version's name */
  private pushedListeners = new Set<(path: string, hash: string) => void>()
  private live: { vault: string; cipher: LiveCipher } | null = null

  private request: SyncRequest
  private fs: FileSystem
  private key: string
  private settings: SyncSettings
  private keyStore: SyncKeyStore
  /** Writes the pending replay counters now, when there are any */
  private flushVersions: (() => void) | null = null
  private emit: (s: Partial<SyncStatus>) => void
  private onPulled: (report: SyncReport) => void | Promise<void>

  private current: SyncStatus = SYNC_OFF
  private listeners = new Set<(s: SyncStatus) => void>()
  /** Where sync is now: linked or not, syncing, offline, waiting on you */
  status = () => this.current
  /** One listener that throws never keeps the others from hearing */
  private tell(next: SyncStatus) {
    this.current = next
    for (const fn of this.listeners) {
      try {
        fn(next)
      } catch (e) {
        console.error(e)
      }
    }
  }
  /** Told of every change of status. Returns a function that stops it. */
  subscribe = (fn: (s: SyncStatus) => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  constructor(private o: SyncClientOptions) {
    this.request = o.request
    this.fs = o.fs
    this.key = o.key
    this.settings = o.settings
    // Never the raw key in plain settings unless the app asks for it
    this.keyStore = o.keys ?? (typeof indexedDB === 'undefined' ? memoryKeyStore() : deviceKeyStore(o.settings))
    this.emit = (patch) => {
      try {
        o.onStatus?.(patch)
      } catch (e) {
        console.error(e)
      }
      this.tell({ ...this.current, ...patch })
    }
    this.onPulled = o.onPulled ?? (() => {})
  }

  private accountApi: ReturnType<typeof httpSyncAccount> | null = null
  /** The same object every time, so React effects can depend on it */
  get account() {
    return (this.accountApi ??= httpSyncAccount(this.request))
  }

  private linkKey = () => `cloud:${this.key}`
  linked(): Link | null {
    return this.settings.get<Link | null>(this.linkKey(), null)
  }
  /** The device's copy of an encrypted vault's key, so it stays unlocked */
  private keyKey = (id: string) => `cloudkey:${id}:${this.key}`

  /** Start syncing if this vault was linked before. */
  async resume() {
    const link = this.linked()
    if (!link) return
    if (link.encryption) {
      const keys = await this.keyStore.load(this.keyKey(link.id))
      if (!keys) return this.emit({ status: 'locked', remote: { id: link.id, name: link.name, encrypted: true, ...(link.owner ? { owner: link.owner } : {}) }, error: null })
      this.start(link, keys)
    } else this.start(link)
  }

  /**
   * Link this vault to a remote one. Creating with a passphrase makes it
   * end-to-end encrypted; linking an encrypted one needs its passphrase.
   */
  async link(target: RemoteVault | { create: string; passphrase?: string }, passphrase?: string) {
    let remote: RemoteVault
    let keys: VaultKeys | undefined
    if ('create' in target) {
      let info: EncryptionInfo | undefined
      if (target.passphrase) ({ info, keys } = await createEncryption(target.passphrase))
      // Remember it was encrypted so a server can never talk this device out of it
      remote = await this.account.create(target.create, info)
    } else {
      remote = target
      // The server says whether a vault is encrypted. Don't take its word for "no":
      // this account may have told us otherwise before, or the files may say so.
      const remembered = this.settings.get<EncryptionInfo | null>(`cloudenc:${remote.id}`, null)
      if (!remote.encryption && remembered) remote = { ...remote, encryption: remembered }
      if (!remote.encryption && (await this.looksEncrypted(remote.id))) {
        throw new Error('This vault looks end-to-end encrypted, but the server didn’t say so. Hatch won’t sync it unencrypted.')
      }
      if (remote.encryption) {
        if (!passphrase) throw new Error('Enter the passphrase for this vault')
        keys = await unlock(remote.encryption, passphrase)
      }
    }
    const link: Link = {
      id: remote.id,
      name: remote.name,
      encryption: remote.encryption ?? null,
      owner: remote.role && remote.role !== 'owner' ? remote.owner?.name || remote.owner?.email || 'someone' : null,
      ...((await this.readOnlyFor(remote)) ? { readOnly: true } : {}),
    }
    if (remote.encryption) this.settings.set(`cloudenc:${remote.id}`, remote.encryption)
    if (keys) await this.keyStore.save(this.keyKey(remote.id), keys)
    this.settings.set(this.linkKey(), link)
    this.start(link, keys)
    await this.run()
  }

  /** A linked encrypted vault whose key this device doesn't have (yet). */
  async unlockWith(passphrase: string) {
    const link = this.linked()
    if (!link?.encryption) return
    const keys = await unlock(link.encryption, passphrase)
    await this.keyStore.save(this.keyKey(link.id), keys)
    this.start(link, keys)
    await this.run()
  }

  unlink() {
    this.stop()
    const link = this.linked()
    if (link) {
      this.settings.set(this.stateKey(link.id), null)
      this.settings.set(`${this.stateKey(link.id)}:versions`, null)
      this.settings.set(`${this.stateKey(link.id)}:warnings`, null)
      void this.keyStore.forget(this.keyKey(link.id))
    }
    this.settings.set(this.linkKey(), null)
    this.emit({ status: 'off', remote: null, lastSync: null, error: null, held: [] })
  }

  private stateKey = (id: string) => `cloudstate:${id}:${this.key}`

  /** Every file id on the server is a 64-character hash: that's an encrypted vault. */
  private async looksEncrypted(id: string) {
    const page = await httpSyncApi(this.request, id).changes(0)
    return page.changes.length > 0 && page.changes.every((c) => /^[0-9a-f]{64}$/.test(c.path))
  }

  /** Highest version seen per file, saved shortly after it changes. */
  private versionStore(id: string): VersionStore {
    const key = `${this.stateKey(id)}:versions`
    const map = new Map(Object.entries(this.settings.get<Record<string, number>>(key, {})))
    let t: ReturnType<typeof setTimeout> | null = null
    const flush = () => {
      if (t) clearTimeout(t)
      t = null
      if (this.flushVersions === flush) this.flushVersions = null
      this.settings.set(key, Object.fromEntries(map))
    }
    return {
      get: (k) => map.get(k) ?? 0,
      set: (k, v) => {
        map.set(k, v)
        if (t) return
        t = unref(setTimeout(flush, 500))
        this.flushVersions = flush
      },
    }
  }

  private start(link: Link, keys?: VaultKeys) {
    const key = this.stateKey(link.id)
    const state = {
      load: () => this.settings.get<SyncState | null>(key, null),
      save: (s: SyncState) => this.settings.set(key, s),
    }
    const plain = httpSyncApi(this.request, link.id)
    const fs = this.fs
    // Paths this device knows, so encrypted changes to them are recognised by id
    const known = async () => [...(await fs.list()).filter((e) => e.kind === 'file').map((e) => e.path), ...Object.keys(state.load()?.base ?? {})]
    const sealed = keys ? encryptedApi(plain, keys, known, this.versionStore(link.id)) : null
    const api = sealed ?? plain
    this.api = api
    this.sealed = sealed
    this.engine = new SyncEngine({
      fs,
      api,
      hash: keys ? (d) => hashWith(keys, d) : undefined,
      device: this.o.device,
      state,
      confirmedDeletes: () => (this.allowed.size ? new Set([...(this.confirmed ?? []), ...this.allowed]) : this.confirmed),
      hold: (p) => this.held.has(p),
      // Two devices' changes to one note become one note when they don't overlap
      ...(this.o.merge ? { merge: { bases: this.bases(link.id), text: this.o.merge } } : {}),
      readOnly: !!link.readOnly,
    })
    this.live = link.readOnly ? null : { vault: link.id, cipher: liveCipher(keys ?? null, link.id) }
    this.emit({
      status: 'idle',
      remote: { id: link.id, name: link.name, encrypted: !!link.encryption, ...(link.owner ? { owner: link.owner } : {}), ...(link.readOnly ? { readOnly: true } : {}) },
      error: null,
      lastSync: this.settings.get<number | null>(`${key}:at`, null),
      ...this.warnings(link.id),
    })
    this.stopTimers()
    this.timer = unref(setInterval(() => void this.run(), INTERVAL))
    if (typeof addEventListener === 'function') {
      addEventListener('focus', this.onFocus)
      addEventListener('online', this.onFocus)
    }
    void this.run()
  }

  private onFocus = () => this.soon(0)

  /** Bases per local vault too, so two apps on one device linked to the same vault keep their own */
  private bases(id: string): BaseStore {
    if (this.o.bases) return this.o.bases(id)
    return typeof indexedDB === 'undefined' ? memoryBaseStore() : deviceBaseStore(`${id}\n${this.key}`)
  }

  /** Something was saved: sync in a moment. */
  soon(ms = AFTER_SAVE) {
    if (!this.engine) return
    if (this.soonTimer) clearTimeout(this.soonTimer)
    this.soonTimer = unref(setTimeout(() => void this.run(), ms))
  }

  /**
   * A vault this device only reads: a viewer's, unless a folder rule lets them edit somewhere
   * (then changes are sent, and the server refuses those outside that folder).
   */
  private async readOnlyFor(remote: RemoteVault): Promise<boolean> {
    if (remote.role !== 'viewer') return false
    if (remote.encryption) return true
    const rules = await this.account.rules(remote.id).catch(() => null)
    return !rules?.rules.some((r) => r.role === 'editor')
  }

  /** When this device last asked the server what it may do with the vault */
  private roleCheckedAt = 0

  /**
   * Someone may have changed your role since this device linked the vault.
   * Read it again now and then: a viewer made an editor starts sending changes
   * and editing live, and an editor made a viewer stops.
   */
  private async checkRole(): Promise<boolean> {
    const now = Date.now()
    if (now - this.roleCheckedAt < ROLE_CHECK) return false
    this.roleCheckedAt = now
    const link = this.linked()
    if (!link) return false
    const remote = (await this.account.vaults().catch(() => null))?.find((v) => v.id === link.id)
    if (!remote) return false
    const readOnly = await this.readOnlyFor(remote)
    if (readOnly === !!link.readOnly) return false
    const next: Link = { ...link }
    if (readOnly) next.readOnly = true
    else delete next.readOnly
    this.settings.set(this.linkKey(), next)
    const keys = next.encryption ? await this.keyStore.load(this.keyKey(next.id)) : undefined
    if (next.encryption && !keys) return false
    this.start(next, keys ?? undefined)
    return true
  }

  private movesKey = () => `cloudmoves:${this.key}`

  /**
   * A folder was renamed or moved here: its folder rules go with it on the
   * server, before the renamed files sync, so they never show up unprotected.
   * Kept until the server has it, and every run waits for it.
   */
  moveRules(from: string, to: string) {
    const link = this.linked()
    if (!link || link.encryption || from === to) return
    this.settings.set(this.movesKey(), [...this.settings.get<[string, string][]>(this.movesKey(), []), [from, to]])
  }

  /** Send rule moves waiting from earlier renames. Throws (so the run waits) when the server can't be reached. */
  private async sendRuleMoves(vault: string) {
    for (;;) {
      const [next, ...rest] = this.settings.get<[string, string][]>(this.movesKey(), [])
      if (!next) return
      try {
        await this.account.moveRules(vault, next[0], next[1])
      } catch (e) {
        // Not allowed, or a server without rules: nothing to carry. Anything else waits.
        if (!(e instanceof SyncError && (e.status === 400 || e.status === 403 || e.status === 404))) throw e
      }
      this.settings.set(this.movesKey(), rest)
    }
  }

  /** Ask the server what you may do with the vault now, not at the next check (someone just changed a role or a rule), and sync */
  recheck(): Promise<SyncReport | null> {
    this.roleCheckedAt = 0
    return this.run()
  }

  async run(): Promise<SyncReport | null> {
    // A changed role starts sync again with the new rights, and that start runs it
    if (this.engine && (await this.checkRole())) return null
    const engine = this.engine
    if (!engine) return null
    this.emit({ status: 'syncing' })
    try {
      const linked = this.linked()
      if (linked && !linked.encryption) await this.sendRuleMoves(linked.id)
      const report = await engine.run().finally(() => this.keepWarnings())
      if (engine !== this.engine) return null
      this.confirmed = null
      for (const p of report.pushed) this.allowed.delete(p)
      if (report.pulled.length || report.conflicts.length) await this.onPulled(report)
      if (report.pushed.length && this.pushedListeners.size) {
        const st = this.engineState()
        for (const p of report.pushed) if (st?.base[p]) for (const fn of this.pushedListeners) fn(p, st.base[p])
      }
      const at = Date.now()
      const link = this.linked()
      if (link) this.settings.set(`${this.stateKey(link.id)}:at`, at)
      this.emit(
        report.heldDeletes.length
          ? { status: 'held', lastSync: at, error: null, held: report.heldDeletes, refused: report.refused }
          : report.again
            ? { status: 'error', lastSync: at, error: 'Some changes are still waiting to sync. Hatch keeps trying.', held: [], refused: report.refused }
            : { status: 'idle', lastSync: at, error: null, held: [], refused: report.refused },
      )
      return report
    } catch (e) {
      if (engine !== this.engine) return null
      const offline = e instanceof TypeError || (typeof navigator !== 'undefined' && navigator.onLine === false)
      const msg =
        e instanceof SyncError && e.status === 401
          ? 'Sign in again to keep syncing'
          : e instanceof SyncError && e.status === 404
            ? 'You no longer have this vault. It was deleted, or its owner stopped sharing it. The copy on this device stays.'
            : e instanceof Error
              ? e.message
              : String(e)
      this.emit({ status: offline ? 'offline' : 'error', error: offline ? null : msg })
      // Signed out, or no vault to sync with: stop knocking. Sync now still tries.
      if (e instanceof SyncError && (e.status === 401 || e.status === 404)) this.stopTimers()
      return null
    }
  }

  /**
   * The person deleted these in the app and already said yes to it (a folder
   * with everything in it): sync doesn't hold them back to ask again.
   */
  allowDeletes(paths: string[]) {
    for (const p of paths) this.allowed.add(p)
    this.soon()
  }
  /** They were brought back: a later disappearance is a surprise again */
  forgetDeletes(paths: string[]) {
    for (const p of paths) this.allowed.delete(p)
    this.soon()
  }

  /** The user confirmed the held deletions. */
  async confirmDeletes(paths: string[]) {
    // Let a run already in flight finish first, so this consent goes to a fresh one
    await this.engine?.run().catch(() => {})
    this.confirmed = new Set(paths)
    await this.run()
  }

  /** An encrypted vault's integrity warnings so far, kept with its sync state */
  private warnings(id: string): Pick<SyncStatus, 'untrusted' | 'unconfirmedDeletes'> {
    const w = this.settings.get<{ untrusted?: string[]; unconfirmedDeletes?: string[] } | null>(`${this.stateKey(id)}:warnings`, null)
    return { untrusted: w?.untrusted ?? [], unconfirmedDeletes: w?.unconfirmedDeletes ?? [] }
  }
  /** Add what the last run found to the warnings, and show them */
  private keepWarnings() {
    const link = this.linked()
    const found = this.sealed?.takeProblems()
    if (!link || !found || (!found.untrusted.length && !found.unconfirmedDeletes.length)) return
    const had = this.warnings(link.id)
    const merge = (a: string[] = [], b: string[]) => [...new Set([...a, ...b])].slice(-WARN_MAX)
    const next = { untrusted: merge(had.untrusted, found.untrusted), unconfirmedDeletes: merge(had.unconfirmedDeletes, found.unconfirmedDeletes) }
    this.settings.set(`${this.stateKey(link.id)}:warnings`, next)
    this.emit(next)
  }
  /** The person has seen the integrity warnings */
  dismissWarnings() {
    const link = this.linked()
    if (!link) return
    this.settings.set(`${this.stateKey(link.id)}:warnings`, null)
    this.emit({ untrusted: [], unconfirmedDeletes: [] })
  }

  /** The user wants the held files back from the server. */
  async restoreHeld(paths: string[]) {
    const link = this.linked()
    if (!link) return
    const plain = httpSyncApi(this.request, link.id)
    const keys = link.encryption ? await this.keyStore.load(this.keyKey(link.id)) : null
    if (link.encryption && !keys) return
    const api = keys ? encryptedApi(plain, keys, async () => paths, this.versionStore(link.id)) : plain
    for (const p of paths) {
      // Never write over something that appeared there in the meantime
      if (await this.fs.exists(p)) continue
      const file = await api.download(p)
      if (file) await this.fs.writeBinary(p, file.data)
    }
    await this.run()
  }

  private stopTimers() {
    if (this.timer) clearInterval(this.timer)
    if (this.soonTimer) clearTimeout(this.soonTimer)
    this.timer = this.soonTimer = null
    if (typeof removeEventListener === 'function') {
      removeEventListener('focus', this.onFocus)
      removeEventListener('online', this.onFocus)
    }
  }

  /** Stop syncing (the link stays, so `resume` starts it again). Status reads off. */
  stop() {
    this.stopTimers()
    this.flushVersions?.()
    const was = this.engine
    this.engine = null
    this.api = null
    this.sealed = null
    this.live = null
    // The app's own onStatus isn't told: it resets its state when it stops sync
    if (was) this.tell(SYNC_OFF)
  }

  /** The linked vault's server calls (sealed for an encrypted vault), for `vaultTeam({ api })`. Null when not syncing. */
  syncApi(): SyncApi | null {
    return this.api
  }

  /** What a live note needs from the synced vault: its id and the room cipher. Null when not syncing. */
  liveTarget() {
    return this.engine ? this.live : null
  }

  /**
   * A note's part in a live session. Another device saves it: hold it here.
   * Released with `follow` (a save that holds everything typed here, and what
   * this device's copy was when it left) the next run takes the server's
   * copy. Released without, the normal rules apply, which never lose text.
   */
  setLiveHeld(path: string, held: boolean, follow?: { local: string; server: string }) {
    if (held) {
      this.held.add(path)
      return
    }
    if (!this.held.delete(path)) return
    if (follow) this.engine?.follow(path, follow)
    this.soon(1500)
  }

  /** This device takes over saving: what the last saver uploaded is replaced without a conflict copy */
  adoptServer(path: string, server: string) {
    this.engine?.adoptServer(path, server)
  }

  /** A file's versions kept on the server, newest first, or null when the vault isn't synced */
  async history(path: string): Promise<FileVersion[] | null> {
    const api = this.api
    if (!api?.versions) return null
    return api.versions(path)
  }

  /** One version's bytes from the server, or null when it's gone or the vault isn't synced */
  async version(path: string, version: Pick<FileVersion, 'id' | 'hash'>): Promise<Uint8Array | null> {
    return (await this.api?.version?.(path, version)) ?? null
  }

  /** One version's text from the server, or null when it's gone */
  async versionText(path: string, version: FileVersion): Promise<string | null> {
    const data = await this.api?.version?.(path, version)
    return data ? new TextDecoder().decode(data) : null
  }

  /** The sync engine's name for this text, to compare with what was uploaded */
  async hashText(text: string): Promise<string | null> {
    return this.engine ? this.engine.fileHash(new TextEncoder().encode(text)) : null
  }

  onPushed(fn: (path: string, hash: string) => void) {
    this.pushedListeners.add(fn)
    return () => void this.pushedListeners.delete(fn)
  }

  private engineState(): SyncState | null {
    const link = this.linked()
    return link ? this.settings.get<SyncState | null>(this.stateKey(link.id), null) : null
  }
}

/** The sync loop for an app on Hatch. See `SyncClient`. */
export const createSyncClient = (o: SyncClientOptions) => new SyncClient(o)

/** Timers never keep a Node process alive on their own */
function unref<T>(t: T): T {
  ;(t as { unref?: () => void }).unref?.()
  return t
}
