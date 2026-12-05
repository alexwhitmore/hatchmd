import { type AccountUser, createAccountClient, type HatchAccountClient, localTokenStore } from '@hatch/account'
import { createSyncClient, type SyncClient, type SyncSettings, vaultTeam, type VaultPerson, type VaultTeam } from '@hatch/sync'
import { starterWorkspace } from '@hatch/team-model'
import { mergeText } from '@hatch/text'
import type { Vault } from '@hatch/vault'

/** The Hatch server Team signs in to, when it was built with one (`VITE_HATCH_SERVER`) */
const SERVER = import.meta.env.VITE_HATCH_SERVER as string | undefined
const tokens = localTokenStore('team:token')

/** The account, shared by every workspace this tab opens. Null without a server: Team then works on its own */
export const accountClient: HatchAccountClient | null = SERVER ? createAccountClient({ baseUrl: new URL(SERVER, location.origin).href, tokens }) : null

/** How someone shows in Team: their name, else the start of their email */
export const personName = (p: Pick<VaultPerson, 'name' | 'email'>) => p.name.trim() || p.email.split('@')[0]!

// -- sample notes ---------------------------------------------------------
// The starter files a new workspace gets, remembered by path and content, so joining a team's vault
// can remove exactly those (unchanged) and never anything the person wrote or changed.

const SAMPLES = 'team:samples'
/** A short fingerprint of a file's text (53-bit, cyrb53) */
function fingerprint(text: string) {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}
const sampleKey = (path: string, text: string) => `${path}\n${fingerprint(text)}`
function samples(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(SAMPLES) ?? '[]') as string[])
  } catch {
    return new Set()
  }
}
/** Remember starter files as they're written, so they can be told apart from the person's own later */
export function rememberSamples(files: Record<string, string>): Record<string, string> {
  const known = samples()
  for (const [path, text] of Object.entries(files)) known.add(sampleKey(path, text))
  try {
    // A few starter sets at most (one for each day a workspace was started); the oldest go first
    localStorage.setItem(SAMPLES, JSON.stringify([...known].slice(-600)))
  } catch {}
  return files
}

// -- who's signed in --------------------------------------------------------

const LAST_USER = 'team:user'
function lastUser(): AccountUser | null {
  try {
    return JSON.parse(localStorage.getItem(LAST_USER) ?? 'null') as AccountUser | null
  } catch {
    return null
  }
}

/**
 * One workspace's link to a vault on the account server: who's signed in,
 * and the same sync client the notes app runs (`createSyncClient`), so the
 * workspace's files go both ways and merge like the notes app's do. Each
 * account has its own client and link, so someone else signing in on this
 * browser never carries on with the last person's vault.
 */
export class TeamCloud {
  /** Who's signed in. Null before the first check and when signed out */
  user: AccountUser | null = null
  /** Whether the first check of who's signed in is done */
  checked = false
  /** The signed-in account's sync, or null when signed out */
  client: SyncClient | null = null
  private version = 0
  private listeners = new Set<() => void>()
  private offClient = () => {}
  private offWrites: () => void
  private stopped = false
  private retry: ReturnType<typeof setTimeout> | undefined
  /** Each sign-in gets its own request function, so the people and roles loaded for one account are never another's */
  private request: HatchAccountClient['request'] | null = null

  constructor(
    readonly account: HatchAccountClient,
    private vault: Vault,
    /** The workspace on this device: its sync state is kept apart from other workspaces' */
    private key: string,
    private settings: SyncSettings,
    /** Read the disk again after a pull wrote to it */
    private refresh: () => Promise<unknown>,
  ) {
    // Each save goes up a couple of seconds later. A pull's own writes ask too, and that run finds nothing to send
    this.offWrites = vault.on(() => this.client?.soon())
    // Signing in or out in another tab changes the shared token: this tab follows
    addEventListener('storage', this.onStorage)
  }
  private onStorage = (e: StorageEvent) => {
    if (e.key === 'team:token' && !this.stopped) void this.start()
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }
  /** Changes whenever who's signed in, or sync's state, does */
  snapshot = () => this.version
  private tell = () => {
    this.version++
    for (const fn of this.listeners) fn()
  }

  private set(user: AccountUser | null) {
    if (user?.id !== this.user?.id || !this.client !== !user) this.useClient(user)
    this.user = user
    this.checked = true
    try {
      if (user) localStorage.setItem(LAST_USER, JSON.stringify({ id: user.id, name: user.name, email: user.email }))
      else localStorage.removeItem(LAST_USER)
    } catch {}
    this.tell()
  }

  /** A sync client for this account and workspace, or none */
  private useClient(user: AccountUser | null) {
    this.offClient()
    this.offClient = () => {}
    this.client?.stop()
    this.client = null
    this.request = null
    if (!user || this.stopped) return
    const account = this.account
    this.request = (path, init) => account.request(path, init)
    this.client = createSyncClient({
      request: this.request,
      fs: this.vault.fs,
      key: `${user.id}:${this.key}`,
      settings: this.settings,
      device: 'Team',
      merge: mergeText,
      onPulled: async () => {
        await this.refresh()
      },
    })
    this.offClient = this.client.subscribe(this.tell)
  }

  /**
   * Check who's signed in, and pick up syncing where it was. When the
   * server can't be reached, the last account stays signed in (sync waits
   * for the network) and the check runs again; a server that says the
   * session is over signs out.
   */
  async start() {
    clearTimeout(this.retry)
    if (!tokens.get()) return this.set(null)
    let res: Response | null = null
    try {
      res = await this.account.request('/api/me')
    } catch {}
    if (this.stopped) return
    if (!res || res.status >= 500) {
      if (!this.user) this.set(lastUser())
      this.retry = setTimeout(() => void this.start(), 30_000)
      await this.client?.resume()
      return
    }
    // The probe's own answer says who it is: a second request could fail and look like a sign-out
    const body = res.ok ? ((await res.json().catch(() => undefined)) as { user?: Record<string, unknown> | null } | undefined) : undefined
    if (this.stopped) return
    const signedOut = res.status === 401 || (res.ok && body?.user === null)
    if (signedOut) {
      tokens.set(null)
      this.set(null)
      return
    }
    const u = body?.user
    if (!u || typeof u.id !== 'string') {
      // Anything else (a 429, a proxy's answer): nothing is known, so nothing changes, and it's asked again soon
      if (!this.user) this.set(lastUser())
      this.retry = setTimeout(() => void this.start(), 30_000)
      await this.client?.resume()
      return
    }
    this.set({ id: u.id, email: typeof u.email === 'string' ? u.email : '', name: typeof u.name === 'string' ? u.name : '', image: typeof u.image === 'string' ? u.image : null })
    await this.client?.resume()
  }

  async signedIn(user: AccountUser) {
    if (this.stopped) return
    this.set(user)
    await this.client?.resume()
  }

  /** Syncing stops but the link stays with the account, so signing in again carries on */
  async signOut() {
    clearTimeout(this.retry)
    await this.account.signOut().catch(() => {})
    this.set(null)
  }

  /** The linked vault's people and roles. The same object for the same sign-in and vault, so fine in render */
  team(): VaultTeam | null {
    const link = this.client?.linked()
    if (!link || !this.user || !this.request || !this.client) return null
    const api = link.encryption ? this.client.syncApi() : null
    return vaultTeam({ request: this.request, vault: link.id, ...(api ? { api } : {}) })
  }

  /** Whether this browser's copy still has starter files nobody changed */
  async hasSamples(): Promise<boolean> {
    return (await this.unchangedSamples()).length > 0
  }
  private async unchangedSamples(): Promise<string[]> {
    // Workspaces started before starter files were remembered: their samples are the starter set of the day they began
    const known = samples()
    for (let back = 0; back < 400; back++) {
      const day = new Date()
      day.setDate(day.getDate() - back)
      for (const [path, text] of Object.entries(starterWorkspace(day))) known.add(sampleKey(path, text))
    }
    const out: string[] = []
    for (const e of await this.vault.fs.list()) {
      if (e.kind !== 'file' || !e.path.endsWith('.md')) continue
      const text = await this.vault.fs.readText(e.path).catch(() => null)
      if (text !== null && known.has(sampleKey(e.path, text))) out.push(e.path)
    }
    return out
  }

  /**
   * Before joining a vault that has notes: remove the starter files nobody
   * changed, so the samples never go up into the team's vault. Anything the
   * person wrote or changed stays, and merges with the vault's notes.
   */
  async removeSamples() {
    for (const path of await this.unchangedSamples()) await this.vault.fs.remove(path).catch(() => {})
    await this.refresh()
  }

  stop() {
    this.stopped = true
    clearTimeout(this.retry)
    removeEventListener('storage', this.onStorage)
    this.offWrites()
    this.useClient(null)
  }
}
