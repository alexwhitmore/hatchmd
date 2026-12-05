import { type AccountUser, createAccountClient, type HatchAccountClient, TWO_STEP } from '@hatch/account'
import { createApi } from '@hatch/api'
import { LiveClient } from '@hatch/live'
import {
  type FolderRule,
  roleAllows,
  roleForPath,
  createSyncClient,
  deviceBaseStore,
  deviceKeyStore,
  type RemoteVault,
  type SyncClient,
  type SyncSettings,
  type SyncStatus,
  SYNC_OFF,
  type VaultRole,
  vaultTeam,
  type VaultTeam,
} from '@hatch/sync'
import { mergeText } from '@hatch/text'
import type { OpenedVault } from '@hatch/platform'
import { openBrowserVault } from '@hatch/platform/web'
import type { FileSystem, Vault } from '@hatch/vault'

/**
 * Accounts are optional: set VITE_HATCH_SERVER to a Hatch server ("/" for the
 * address the wiki is opened on, with HATCH_DEV_SERVER passing /api through
 * the dev server) to sign in, sync the wiki and share it with a team.
 */
export function accountFromEnv(): HatchAccountClient | null {
  const url = import.meta.env.VITE_HATCH_SERVER as string | undefined
  return url ? createAccountClient({ baseUrl: new URL(url, location.origin).href }) : null
}

/** Small sync state (the link, what was last agreed) in this browser's storage, one wiki's apart from another's */
const browserSettings: SyncSettings = {
  get<T>(key: string, fallback: T): T {
    try {
      const v = localStorage.getItem(`wiki:sync:${key}`)
      return v === null ? fallback : (JSON.parse(v) as T)
    } catch {
      return fallback
    }
  },
  set(key, value) {
    try {
      if (value == null) localStorage.removeItem(`wiki:sync:${key}`)
      else localStorage.setItem(`wiki:sync:${key}`, JSON.stringify(value))
    } catch {}
  },
}

/** The signed-in account, kept so a start without the server still knows who's here */
const USER = 'wiki:account'
function readUser(): AccountUser | null {
  try {
    return JSON.parse(localStorage.getItem(USER) ?? 'null') as AccountUser | null
  } catch {
    return null
  }
}
function saveUser(user: AccountUser | null) {
  try {
    if (user) localStorage.setItem(USER, JSON.stringify({ id: user.id, name: user.name, email: user.email }))
    else localStorage.removeItem(USER)
  } catch {}
}

/** Names a wiki on this device: its saved index, sync link and history go under it */
export const wikiKey = (opened: OpenedVault) => `wiki:${opened.location ?? opened.name}`

/**
 * A wiki this device synced (or started to) must never start from the
 * starter pages: written into an empty folder with no sync base, they'd go
 * up over the team's pages of the same names
 */
export function wasLinked(key: string): boolean {
  if (readMark(key) !== null) return true
  try {
    return Object.keys(localStorage).some((k) => k.startsWith('wiki:sync:cloud:') && k.endsWith(`:${key}`))
  } catch {
    return true
  }
}

/** A wiki opened from the server lives in its own browser folder: the one this browser opens, if any */
const OPEN = 'wiki:server-copy'
export function openedHere(): string | null {
  try {
    const name = localStorage.getItem(OPEN)
    return name && /^wiki-[\w-]+$/.test(name) ? name : null
  } catch {
    return null
  }
}
export function openHere(name: string | null) {
  try {
    if (name) localStorage.setItem(OPEN, name)
    else localStorage.removeItem(OPEN)
  } catch {}
}

/** Which account this device last synced the wiki under, while the link is kept */
const markKey = (key: string) => `wiki:linked:${key}`
function readMark(key: string): string | null {
  try {
    return localStorage.getItem(markKey(key))
  } catch {
    return null
  }
}
function saveMark(key: string, user: string | null) {
  try {
    if (user) localStorage.setItem(markKey(key), user)
    else localStorage.removeItem(markKey(key))
  } catch {}
}

/** What a write the rules don't allow says, to people and agents alike */
const READ_ONLY = 'You can only read this in the shared wiki. Ask its owner or a manager for edit access.'
const AWAY = 'This wiki syncs under another account on this device. Sign in to that account, or stop syncing it here first.'

/**
 * The wiki's files with a check before every change: a write the shared
 * wiki's rules don't allow stops here, whoever makes it (a button, the
 * editor, an agent's tool), so this device never holds changes the server
 * will refuse. Reads pass through.
 */
export function guardedFs(fs: FileSystem, canWrite: (path: string) => boolean, restricted: () => boolean = () => true): FileSystem {
  const check = (...paths: string[]) => {
    for (const p of paths) if (!canWrite(p)) throw new Error(READ_ONLY)
  }
  // A folder moved or deleted takes everything in it along: each of those must be allowed too
  // A folder that can't be listed is left alone: what's in it can't be checked
  const inside = async (p: string) => (restricted() ? (await fs.list(p)).filter((e) => e.path.startsWith(`${p}/`)).map((e) => e.path) : [])
  return {
    list: (under) => fs.list(under),
    readText: (p) => fs.readText(p),
    readBinary: (p) => fs.readBinary(p),
    exists: (p) => fs.exists(p),
    async writeText(p, text) {
      check(p)
      return fs.writeText(p, text)
    },
    async writeBinary(p, data) {
      check(p)
      return fs.writeBinary(p, data)
    },
    async mkdir(p) {
      check(p)
      return fs.mkdir(p)
    },
    async remove(p) {
      check(p, ...(await inside(p)))
      return fs.remove(p)
    },
    async removeDir(p) {
      check(p)
      return fs.removeDir(p)
    },
    async rename(from, to) {
      const moved = await inside(from)
      check(from, to, ...moved, ...moved.map((m) => to + m.slice(from.length)))
      return fs.rename(from, to)
    },
    movesFolders: fs.movesFolders,
  }
}

/**
 * Moves with the same check, before anything moves: where the files can't
 * move a folder in one step (the browser's), the vault moves it file by file,
 * and a refusal half way would leave the folder split
 */
export function guardMoves(vault: Vault, canWrite: (path: string) => boolean, restricted: () => boolean = () => true) {
  const move = vault.move.bind(vault)
  vault.move = async (from, to) => {
    if (restricted()) {
      const inside = (await vault.fs.list(from)).filter((e) => e.path.startsWith(`${from}/`)).map((e) => e.path)
      for (const p of [from, ...inside]) if (!canWrite(p) || !canWrite(to + p.slice(from.length))) throw new Error(READ_ONLY)
    }
    return move(from, to)
  }
}

export interface CloudState {
  /** A server is set up: sign-in and sharing are offered */
  server: boolean
  /** Still asking the server who's signed in */
  checking: boolean
  user: AccountUser | null
  sync: SyncStatus
  /**
   * Your role and the folder rules in the linked vault, as last read (kept on
   * this device, so an offline start knows them). Null until first read: what
   * you may change is unknown then, so the wiki shows it read-only.
   */
  access: Access | null
  /** This device synced the wiki before, and isn't signed in to that account now: it stays read-only until you sign in or stop syncing it here */
  linkedAway: boolean
}

interface Access {
  you: { id: string; role: VaultRole }
  rules: FolderRule[]
}

/** How often roles and rules are read again while the wiki syncs, so a change someone makes reaches open pages */
const ACCESS_EVERY = 60_000

/**
 * The wiki's account, its sync with the server and the team it's shared
 * with. Sync is @hatch/sync's client over the wiki's own files, so pages,
 * comments and history travel exactly as the notes app's do; who may do
 * what is `vaultTeam`, the same rules the server holds.
 */
export class WikiCloud {
  private client: SyncClient | null = null
  private offStatus = () => {}
  private offVault = () => {}
  private state: CloudState
  private listeners = new Set<() => void>()
  private stopped = false
  private offTeam = () => {}
  private teamFor: string | null = null
  private accessAt = 0
  private liveConn: LiveClient | null = null

  constructor(
    readonly account: HatchAccountClient | null,
    private readonly vault: Vault,
    /** The files without the wiki's write check: sync writes what the server sends */
    private readonly fs: FileSystem,
    /** Names this wiki on this device (its folder or browser storage, so a copy elsewhere is another wiki) */
    readonly key: string,
    /** Files changed on disk because of a pull: read them in */
    private readonly pulled: () => Promise<unknown>,
  ) {
    this.state = { server: !!account, checking: !!account, user: null, sync: SYNC_OFF, access: null, linkedAway: this.away(null) }
  }

  /** This device synced the wiki under an account other than this one (or anyone's, signed out) */
  private away(user: AccountUser | null) {
    const mark = readMark(this.key)
    return mark !== null && mark !== user?.id
  }

  snapshot = () => this.state
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }
  private set(patch: Partial<CloudState>) {
    this.state = { ...this.state, ...patch }
    for (const fn of this.listeners) fn()
  }

  /** Who's signed in (kept from last time), and sync picks up where it was */
  async start() {
    if (!this.account) return
    // The account kept on this device starts at once, so a wiki linked before has its link and the
    // access last read before anything can change it; the server then says whether it still holds
    const kept = readUser()
    if (kept) this.signedIn(kept)
    let answer: Response | null = null
    try {
      answer = await this.account.request('/api/me')
    } catch {}
    // Offline, or the server busy or failing: stay as kept, and sync tries again on its timer. Only the
    // server saying you're signed out (or who you are) changes who's here
    const user = answer?.ok ? await this.account.current() : answer?.status === 401 ? null : kept
    if (this.stopped) return
    if (user?.id !== kept?.id || !kept) this.signedIn(user)
  }

  private signedIn(user: AccountUser | null) {
    this.set({ user, checking: false })
    saveUser(user)
    this.stopSync()
    if (!user || !this.account) return
    this.client = this.syncClient(user, this.fs, this.key, async () => {
      await this.pulled()
    })
    this.offStatus = this.client.subscribe((sync) => {
      if (sync.remote) saveMark(this.key, user.id)
      this.set({ sync, linkedAway: !sync.remote && this.away(user) })
      this.followAccess()
    })
    // A page saved here goes up a moment later
    this.offVault = this.vault.on(() => this.client?.soon())
    void this.client.resume()
  }

  private syncClient(user: AccountUser, fs: FileSystem, key: string, onPulled: () => Promise<void>) {
    return createSyncClient({
      request: this.account!.request,
      fs,
      key: `${user.id}:${key}`,
      settings: browserSettings,
      keys: deviceKeyStore(browserSettings),
      bases: deviceBaseStore,
      device: 'Wiki',
      merge: mergeText,
      onPulled,
    })
  }

  private accessKey = (vault: string) => `wiki:access:${vault}:${this.state.user?.id ?? ''}`

  /**
   * Keep your role and the rules current: from this device's copy at once,
   * then from the server now and then as sync runs, and at once when they
   * change here (a role or a rule set in this wiki)
   */
  private followAccess() {
    const remote = this.state.sync.remote
    const team = this.team()
    const id = remote && team ? remote.id : null
    if (id !== this.teamFor) {
      this.offTeam()
      this.offTeam = () => {}
      this.teamFor = id
      this.accessAt = 0
      let cached: Access | null = null
      if (id) {
        try {
          cached = JSON.parse(localStorage.getItem(this.accessKey(id)) ?? 'null') as Access | null
        } catch {}
      }
      this.set({ access: cached })
      if (team) this.offTeam = team.subscribe(() => void this.readAccess(team, id!))
    }
    if (team && id && Date.now() - this.accessAt > ACCESS_EVERY) {
      this.accessAt = Date.now()
      team.refresh().catch(() => {})
    }
  }
  private async readAccess(team: VaultTeam, id: string) {
    const snap = team.snapshot()
    if (!snap || snap.loading || snap.error || !snap.me) return
    const rules = await team.rules().catch(() => null)
    if (!rules || this.teamFor !== id) return
    const access: Access = { you: { id: snap.me.id, role: snap.me.role }, rules }
    this.set({ access })
    // Sync sends nothing while it thinks you only read: a viewer given edit somewhere starts sending now, not at its next check
    const readOnly = !!this.state.sync.remote?.readOnly
    const edits = access.you.role !== 'viewer' || rules.some((r) => r.role === 'editor')
    if (readOnly === edits) void this.client?.recheck()
    try {
      localStorage.setItem(this.accessKey(id), JSON.stringify(access))
    } catch {}
  }

  /**
   * The one connection for editing pages together, while signed in and the
   * wiki syncs. Null otherwise. Pages join it with startLiveSession (@hatch/live)
   */
  live(): LiveClient | null {
    const user = this.state.user
    if (!this.account || !user || !this.client?.liveTarget()) return null
    if (!this.liveConn) {
      const api = createApi(this.account.request)
      this.liveConn = new LiveClient({
        url: `${this.account.baseUrl.replace(/^http/, 'ws')}/api/live`,
        ticket: async () => (await api.liveTicket({ body: { device: 'Wiki' } })).ticket,
      })
    }
    return this.liveConn
  }

  private stopSync() {
    this.liveConn?.stop()
    this.liveConn = null
    this.offTeam()
    this.offTeam = () => {}
    this.teamFor = null
    this.offStatus()
    this.offVault()
    this.client?.stop()
    this.client = null
    this.set({ sync: SYNC_OFF, access: null, linkedAway: this.away(this.state.user) })
  }

  async signIn(email: string, password: string): Promise<'done' | typeof TWO_STEP> {
    const r = await this.account!.signInEmail(email, password)
    if (r === TWO_STEP) return r
    this.signedIn(r)
    return 'done'
  }
  async verifyTwoStep(code: string) {
    this.signedIn(await this.account!.verifyTwoStep(code))
  }
  async signUp(name: string, email: string, password: string) {
    this.signedIn(await this.account!.signUpEmail(name, email, password))
  }
  async signOut() {
    // Nobody first, so the wiki is read-only (linked away) from this moment, not once the server answers
    saveUser(null)
    this.set({ user: null })
    this.stopSync()
    await this.account?.signOut().catch(() => {})
  }

  /**
   * Whether this device may change a path: anything while the wiki is only
   * here; once it's shared, what your role and the folder rules allow, and
   * nothing while they're unknown. Folders whose changes the server refused
   * are read-only too: a folder hidden from you isn't named in the rules you
   * get. The server is what holds; this keeps the device from drifting.
   */
  canWrite(path: string): boolean {
    const { sync, access } = this.state
    // Linked before but not syncing now (signed out): changes would go up on the next sign-in, under rules not known here
    if (!sync.remote) return !this.state.linkedAway
    if (sync.remote.readOnly || !access) return false
    // A change the server refused: its folder is one you can only read, or one hidden from you, whose name
    // the rules you get leave out. That folder (not the rest of its collection) is read-only from then on
    const dir = (p: string) => p.slice(0, p.lastIndexOf('/'))
    // A refused file at the top (a collection's overview) locks only itself
    if (sync.refused?.some((r) => path === r || (r.includes('/') && path.startsWith(`${dir(r)}/`)))) return false
    return roleAllows(roleForPath(access.you, access.rules, path), 'write')
  }

  /** The sync client while signed in, for history and the link */
  get sync(): SyncClient | null {
    return this.client
  }
  /** Your vaults on the server and the ones shared with you */
  remotes(): Promise<RemoteVault[]> {
    return this.client!.account.vaults()
  }
  /** Put this wiki on the server under its name: it starts as this device's pages */
  async link(target: { create: string }) {
    if (this.state.linkedAway) throw new Error(AWAY)
    await this.client!.link(target)
  }
  /**
   * Open a wiki that's on the server in this browser, as a wiki of its own:
   * its pages arrive in a new, empty one, and the app moves to it only once
   * the first sync has brought them all. This device's wiki stays as it was
   * (nothing is deleted), and a failure leaves nothing linked.
   */
  async join(remote: RemoteVault) {
    if (this.state.linkedAway) throw new Error(AWAY)
    const user = this.state.user
    if (!user || !this.account) throw new Error('Sign in first')
    const name = `wiki-${remote.id.replace(/[^\w-]/g, '')}`
    const opened = await openBrowserVault(name, async () => ({}))
    if (!opened.location?.startsWith('browser:')) throw new Error("This browser can't keep a second wiki. Pick a folder for it instead.")
    const key = wikiKey(opened)
    // Opened here before and still synced under you: go back to it as it is
    const linked = browserSettings.get<{ id: string } | null>(`cloud:${user.id}:${key}`, null)
    if (linked?.id === remote.id && readMark(key) === user.id) return openHere(name)
    const client = this.syncClient(user, opened.fs, key, async () => {})
    const since = Date.now()
    try {
      // An earlier try may have left a link and part of the pages: start from nothing
      client.unlink()
      for (const e of await opened.fs.list()) if (!e.path.includes('/')) await opened.fs.remove(e.path)
      await client.link(remote)
      // Link answers once its first sync has run, which keeps a failure in the status rather than throwing it
      const done = client.status()
      if ((done.lastSync ?? 0) < since || done.status === 'error' || done.status === 'offline') throw new Error(done.error ?? "Couldn't reach the server. Try again in a moment.")
    } catch (e) {
      client.unlink()
      throw e
    } finally {
      client.stop()
    }
    saveMark(key, user.id)
    openHere(name)
  }
  unlink() {
    this.client?.unlink()
    this.forgetLink()
  }
  /**
   * Stop syncing on this device without signing in: the pages here become
   * yours alone to change. What sync last agreed goes too (as unlinking
   * does), so linking again later starts fresh instead of reading every page
   * missing here as deleted.
   */
  forgetLink() {
    const mark = readMark(this.key)
    if (mark) {
      const key = `${mark}:${this.key}`
      const link = browserSettings.get<{ id: string } | null>(`cloud:${key}`, null)
      if (link) {
        for (const s of ['', ':versions', ':at']) browserSettings.set(`cloudstate:${link.id}:${key}${s}`, null)
        void deviceKeyStore(browserSettings).forget(`cloudkey:${link.id}:${key}`)
      }
      browserSettings.set(`cloud:${key}`, null)
      // Folder-rule moves still queued for that link would land on whatever wiki is linked next
      browserSettings.set(`cloudmoves:${key}`, null)
    }
    saveMark(this.key, null)
    this.set({ linkedAway: false })
  }
  /** Sync's held deletes: delete them for everyone, or bring them back here */
  confirmDeletes(paths: string[]) {
    return this.client?.confirmDeletes(paths)
  }
  async restoreHeld(paths: string[]) {
    await this.client?.restoreHeld(paths)
    await this.pulled()
  }
  /** A page or folder renamed here: its folder rules on the server follow it (sent before the files go up) */
  moveRules(from: string, to: string) {
    this.client?.moveRules(from, to)
  }
  /** Sync now, and read roles and rules again with it */
  syncNow() {
    this.accessAt = 0
    this.followAccess()
    return this.client?.recheck()
  }

  /** The people and rules of the linked vault. Null while it's only on this device */
  team(): VaultTeam | null {
    const remote = this.state.sync.remote
    if (!remote || !this.account || remote.encrypted) return null
    return vaultTeam({ request: this.account.request, vault: remote.id })
  }

  stop() {
    this.stopped = true
    this.stopSync()
    this.listeners.clear()
  }
}
