import { createApi } from '@hatch/api'
import type { Editor } from '@hatch/editor'
import type { LiveClient, LiveNote } from '@hatch/live'
import { ChannelHub, localTransport, type ChannelTransport } from '@hatch/plugin-api'
import type { RemoteVault } from '@hatch/sync'
import type { Vault } from '@hatch/vault'
import { CLOUD_OFF, deviceLabel } from '../cloud.ts'
import type { Cloud } from '../cloudClient.ts'
import { cloudCode } from '../deferred.ts'
import type { Store } from '../store.ts'

/**
 * Sync with the server for the open vault, and live editing of the open note.
 * Part of the store: call these through `store` (store.ts), which hands them here.
 */
/** A plugin channel hub, and the connection and vault its server room is on (null: this device only) */
interface Hub {
  hub: ChannelHub
  client: LiveClient | null
  vault: string | null
}

export class CloudSync {
  constructor(private readonly store: Store) {}

  /** The open vault's sync. Null unless signed in to a server with sync */
  cloud: Cloud | null = null

  /** Counts calls to setupCloud, so a slower earlier one doesn't start a client the later one replaced */
  private setups = 0
  /** Settles once the latest setupCloud has its client (or has none). Sync calls wait for it */
  private starting: Promise<void> = Promise.resolve()

  /**
   * One sync controller per open vault, only when signed in to a server with sync. The
   * sync client loads then, so it stays out of the startup bundle for everyone else
   */
  setupCloud() {
    const run = ++this.setups
    this.liveClient?.stop()
    this.liveClient = null
    this.cloud?.stop()
    this.cloud = null
    const { vault, account, vaultLocation, vaultName } = this.store.state
    const request = this.store.accountClient?.request?.bind(this.store.accountClient)
    this.store.set({ cloud: CLOUD_OFF })
    if (!vault || !account.user || !request) {
      this.waiting = []
      return
    }
    this.starting = this.startCloud(run, vault, request, `${account.user.id}:${vaultLocation || vaultName}`)
  }

  private async startCloud(run: number, vault: Vault, request: ConstructorParameters<typeof Cloud>[1], key: string) {
    let code: Awaited<ReturnType<typeof cloudCode.get>>
    try {
      code = await cloudCode.get()
    } catch {
      // Not fetched (offline the first time, or a deploy replaced it): try again when the network is back,
      // or after a while, longer each time
      const retry = () => run === this.setups && this.setupCloud()
      addEventListener('online', retry, { once: true })
      setTimeout(retry, Math.min(60_000, 5000 * 2 ** this.failedLoads++))
      return
    }
    this.failedLoads = 0
    if (run !== this.setups) return
    this.cloud = new code.Cloud(
      this.store.platform,
      request,
      vault,
      key,
      (patch) => this.store.set({ cloud: { ...this.store.state.cloud, ...patch } }),
      async (report) => {
        if (this.store.state.vault !== vault) return
        await vault.syncFromDisk()
        // A change to a hidden file alone is not announced by the vault
        this.store.comments.diskChanged()
        for (const c of report.conflicts) {
          const name = c
            .split('/')
            .pop()!
            .replace(/ \(conflict[^)]*\)/, '')
            .replace(/\.md$/, '')
          this.store.notify(`${name} was edited on two devices. Both versions are kept.`, 'warning', { action: c.endsWith('.md') ? { label: 'Show copy', run: () => this.store.open(c) } : undefined })
        }
      },
    )
    // A fresh object, so views that ask canSync or syncAccount draw again now that the client is here
    this.store.set({ cloud: { ...CLOUD_OFF } })
    // What changed while the client loaded, for this vault
    for (const fn of this.waiting.splice(0)) if (fn.vault === vault) fn.run(this.cloud)
    void this.cloud.resume()
  }

  /** Failed loads of the sync client in a row, for how long to wait before the next try */
  private failedLoads = 0
  /** Calls for the client made while it was loading, each for the vault it was made in */
  private waiting: { vault: Vault; run: (cloud: Cloud) => void }[] = []

  /**
   * Run `fn` with the sync client: now, or once it has loaded when sync is starting for this vault.
   * For what must not be dropped, like a folder's rules following it when it moves
   */
  withCloud(fn: (cloud: Cloud) => void) {
    if (this.cloud) return fn(this.cloud)
    const vault = this.store.state.vault
    if (vault && this.store.state.account.user) this.waiting.push({ vault, run: fn })
  }

  private liveClient: LiveClient | null = null

  /** The one connection for live notes and plugin channels, once signed in to a server. Null otherwise */
  private ensureLiveClient(): LiveClient | null {
    const ac = this.store.accountClient
    if (!ac?.baseUrl || !ac.request || !this.store.state.account.user) return null
    if (!this.liveClient) {
      const api = createApi(ac.request.bind(ac))
      const device = deviceLabel(this.store.platform)
      // Only with a syncing vault, so the sync client (and live editing with it) is loaded
      this.liveClient = new (cloudCode.now()!.LiveClient)({
        url: `${ac.baseUrl.replace(/^http/, 'ws')}/api/live`,
        ticket: async () => (await api.liveTicket({ body: { device } })).ticket,
      })
    }
    return this.liveClient
  }

  /** Plugin channels open on this device, one hub per key, and the server room each is bound to */
  private hubs = new Map<string, Hub>()
  private offHubs: (() => void) | null = null

  /**
   * A plugin's live channel (`ctx.live`): this device's other windows always, and
   * everyone on the vault through the server whenever it syncs. Every user of a key
   * shares one hub, which follows signing in, linking and unlocking
   */
  pluginChannel(key: string): ChannelTransport {
    const scope = this.store.state.vaultLocation || this.store.state.vaultName
    const full = `${scope}/${key}`
    let entry = this.hubs.get(full)
    if (!entry) {
      const made: Hub = { hub: new ChannelHub(localTransport(full), () => this.hubs.delete(full)), client: null, vault: null }
      entry = made
      this.hubs.set(full, made)
      // Rebind when sync comes, goes or changes (the store says so with every state change)
      this.offHubs ??= this.store.subscribe(() => this.rebindHubs())
      this.rebind(key, made)
    }
    return entry.hub.open()
  }

  private rebindHubs() {
    if (!this.hubs.size) {
      this.offHubs?.()
      this.offHubs = null
      return
    }
    const scope = this.store.state.vaultLocation || this.store.state.vaultName
    for (const [full, entry] of this.hubs) if (full.startsWith(`${scope}/`)) this.rebind(full.slice(scope.length + 1), entry)
  }

  /** Point a hub at the server room the vault has now: the same client and vault keep the room it has */
  private rebind(key: string, entry: Hub) {
    const target = this.cloud?.liveTarget() ?? null
    const client = target ? this.ensureLiveClient() : null
    const vault = client && target ? target.vault : null
    if (entry.client === client && entry.vault === vault) return
    entry.client = client
    entry.vault = vault
    entry.hub.setServer(client && target ? cloudCode.now()!.serverChannel({ client, vault: target.vault, cipher: target.cipher, key }) : null)
  }

  /**
   * Join the open note's live room, when the vault syncs with a server. Alone,
   * nothing is shared and the note works as usual. When someone else opens it,
   * edits flow both ways as you type.
   */
  startLive(path: string, editor: Editor): LiveNote | null {
    const target = this.cloud?.liveTarget()
    const client = target && path.endsWith('.md') ? this.ensureLiveClient() : null
    if (!target || !client) return null
    return cloudCode.now()!.startLiveSession({
      client,
      sync: this.cloud!,
      path,
      editor,
      onView: (view) => {
        if (view && this.store.state.activePath === path) this.store.set({ live: { path, ...view } })
        else if (this.store.state.live?.path === path) this.store.set({ live: null })
      },
      onDiverged: async (local) => {
        // Changes made here that the room never got: keep them beside the note
        const v = this.store.state.vault
        if (!v) return
        const copy = v.freePath(path.replace(/\.md$/, ' (my changes).md'))
        await v.write(copy, local)
        this.store.notify('Someone else had this note open. Your changes from before are kept in a copy.', 'warning', { action: { label: 'Show copy', run: () => this.store.open(copy) } })
      },
    })
  }

  get canSync() {
    return !!this.cloud
  }
  /** Account calls for sync: vaults, sharing and invites. Null until signed in to a server with sync. */
  get syncAccount() {
    return this.cloud?.account ?? null
  }
  // Right after signing in, the sync client may still be loading: these wait for it
  async remoteVaults(): Promise<RemoteVault[]> {
    await this.starting
    return this.cloud ? this.cloud.account.vaults() : []
  }
  async linkCloud(target: RemoteVault | { create: string; passphrase?: string }, passphrase?: string) {
    await this.store.flushActive()
    await this.starting
    await this.cloud?.link(target, passphrase)
  }
  async unlockCloud(passphrase: string) {
    await this.starting
    await this.cloud?.unlockWith(passphrase)
  }
  unlinkCloud() {
    this.liveClient?.stop()
    this.liveClient = null
    this.cloud?.unlink()
    this.store.notify('Sync turned off for this vault. Your files stay here.')
  }
  async syncNow() {
    await this.store.flushActive()
    await this.starting
    await this.cloud?.run()
  }
  confirmCloudDeletes() {
    return this.cloud?.confirmDeletes(this.store.state.cloud.held)
  }
  restoreCloudHeld() {
    return this.cloud?.restoreHeld(this.store.state.cloud.held)
  }
  dismissCloudWarnings() {
    this.cloud?.dismissWarnings()
  }
}
