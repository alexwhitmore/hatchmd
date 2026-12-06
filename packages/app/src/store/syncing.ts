import { createApi } from '@hatch/api'
import type { Editor } from '@hatch/editor'
import { LiveClient, type LiveNote, serverChannel, startLiveSession } from '@hatch/live'
import { ChannelHub, localTransport, type ChannelTransport } from '@hatch/plugin-api'
import type { RemoteVault } from '@hatch/sync'
import { Cloud, CLOUD_OFF, deviceLabel } from '../cloud.ts'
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

  /** One sync controller per open vault, only when signed in to a server with sync. */
  setupCloud() {
    this.liveClient?.stop()
    this.liveClient = null
    this.cloud?.stop()
    this.cloud = null
    const { vault, account, vaultLocation, vaultName } = this.store.state
    const request = this.store.accountClient?.request?.bind(this.store.accountClient)
    if (!vault || !account.user || !request) return this.store.set({ cloud: CLOUD_OFF })
    this.cloud = new Cloud(
      this.store.platform,
      request,
      vault,
      `${account.user.id}:${vaultLocation || vaultName}`,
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
    this.store.set({ cloud: CLOUD_OFF })
    void this.cloud.resume()
  }

  private liveClient: LiveClient | null = null

  /** The one connection for live notes and plugin channels, once signed in to a server. Null otherwise */
  private ensureLiveClient(): LiveClient | null {
    const ac = this.store.accountClient
    if (!ac?.baseUrl || !ac.request || !this.store.state.account.user) return null
    if (!this.liveClient) {
      const api = createApi(ac.request.bind(ac))
      const device = deviceLabel(this.store.platform)
      this.liveClient = new LiveClient({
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
    entry.hub.setServer(client && target ? serverChannel({ client, vault: target.vault, cipher: target.cipher, key }) : null)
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
    return startLiveSession({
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
  remoteVaults(): Promise<RemoteVault[]> {
    return this.cloud ? this.cloud.account.vaults() : Promise.resolve([])
  }
  async linkCloud(target: RemoteVault | { create: string; passphrase?: string }, passphrase?: string) {
    await this.store.flushActive()
    await this.cloud?.link(target, passphrase)
  }
  async unlockCloud(passphrase: string) {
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
