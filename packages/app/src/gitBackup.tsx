import type { BackupHeld, GitHubClient } from '@hatch/git-backup'
import type { HatchPlugin, PluginSettings } from '@hatch/plugin-api'
import type { Vault } from '@hatch/vault'
import { gitBackupCode, Later, mountLater } from './deferred.ts'
import { addHistoryGroup, showHistory } from './historyPanel.tsx'
import type { Store } from './store.ts'

/**
 * Git backup: commits the vault to a GitHub repo now and then, and shows
 * older versions of the open note from that history. Backups are one-way.
 * The vault is the source of truth and Hatch sync stays the way devices
 * share edits.
 */

export interface BackupConfig {
  owner: string
  repo: string
  branch: string
  token: string
  /** Minutes between automatic backups, 0 for manual only */
  every: number
  /** Agreed to back up to a public repo */
  publicOk?: boolean
}

type Status = {
  state: 'off' | 'idle' | 'working' | 'error'
  message: string
  last: number | null
  progress?: string
  /** A backup stopped because it looked wrong; it needs a person to say go */
  held?: BackupHeld['reason']
}

function ago(t: number) {
  const s = Math.round((Date.now() - t) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return new Date(t).toLocaleDateString()
}

export class BackupController {
  status: Status = { state: 'off', message: 'Not set up', last: null }
  private listeners = new Set<() => void>()
  private dirty = true
  private timer: ReturnType<typeof setInterval> | null = null
  private unwatch: (() => void) | null = null
  watched: Vault | null = null
  private running: Promise<unknown> | null = null

  constructor(
    readonly store: Store,
    private settings: PluginSettings,
  ) {}

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  get = () => this.status
  private set(patch: Partial<Status>) {
    this.status = { ...this.status, ...patch }
    for (const fn of this.listeners) fn()
  }

  private get scope() {
    return this.store.state.vaultLocation || this.store.state.vaultName
  }
  config(): BackupConfig | null {
    return this.settings.get<BackupConfig | null>(`config:${this.scope}`, null)
  }
  saveConfig(c: BackupConfig | null) {
    this.settings.set(`config:${this.scope}`, c)
    this.dirty = true
    this.refresh()
  }
  private lastKey = () => `last:${this.scope}`

  fetcher(): typeof fetch {
    const fake = (globalThis as { __hatchGitFetch?: typeof fetch }).__hatchGitFetch
    return fake && location.search.includes('e2e') ? fake : (...a) => fetch(...a)
  }
  /** A client for the repo. The GitHub code loads with the first backup or the settings tab, not with the app */
  async client(c = this.config()): Promise<GitHubClient | null> {
    const { githubClient } = await import('@hatch/git-backup')
    return c ? githubClient(c.token, { owner: c.owner, repo: c.repo, branch: c.branch }, this.fetcher()) : null
  }

  /** Follow the open vault: watch it for edits and reset status */
  refresh() {
    const v = this.store.state.vault
    if (v !== this.watched) {
      this.unwatch?.()
      this.watched = v
      this.unwatch = v ? v.on(() => (this.dirty = true)) : null
      this.dirty = true
    }
    const c = this.config()
    const last = this.settings.get<number | null>(this.lastKey(), null)
    if (!c) this.set({ state: 'off', message: 'Not set up', last: null })
    else if (this.status.state !== 'working') this.set({ state: 'idle', message: last ? `Backed up ${ago(last)}` : 'Not backed up yet', last })
  }

  start() {
    this.refresh()
    this.timer = setInterval(() => void this.tick(), 60_000)
  }
  stop() {
    if (this.timer) clearInterval(this.timer)
    this.unwatch?.()
    this.watched = null
  }
  private lastAttempt = 0
  private async tick() {
    this.refresh()
    const c = this.config()
    if (!c || !c.every || !this.dirty || this.running || this.status.held) return
    const since = Date.now() - Math.max(this.status.last ?? 0, this.lastAttempt)
    // After a failure, wait at least 15 minutes before trying on its own again
    const wait = Math.max(c.every, this.status.state === 'error' ? 15 : 0) * 60_000
    if (since >= wait) await this.run('Automatic backup').catch(() => {})
  }

  /** Back up now. Resolves with a short summary for people. One backup runs at a time. */
  async run(title = 'Backup', allow: { allowLargeDelete?: boolean; allowForeignRepo?: boolean } = {}): Promise<string> {
    while (this.running) await this.running.catch(() => {})
    const c = this.config()
    const git = await import('@hatch/git-backup')
    const gh = await this.client(c)
    const v = this.store.state.vault
    if (!c || !gh || !v) throw new Error('Set up Git backup first.')
    this.lastAttempt = Date.now()
    this.set({ state: 'working', message: 'Backing up', progress: '', held: undefined })
    const job = (async () => {
      await this.store.flushActive()
      this.dirty = false
      return git.backUp(
        gh,
        { list: async () => (await v.fs.list()).filter((e) => e.kind === 'file').map((e) => ({ path: e.path, size: e.size })), read: (p) => v.fs.readBinary(p) },
        { title, ...allow, onProgress: (d, t) => d % 50 === 0 && this.set({ progress: `${d} of ${t}` }) },
      )
    })()
    this.running = job
    try {
      const r = await job
      const now = Date.now()
      this.settings.set(this.lastKey(), now)
      const n = r.changed.length + r.removed.length
      const summary = r.commit ? `Backed up ${n} ${n === 1 ? 'change' : 'changes'}` : 'Nothing new to back up'
      this.set({ state: 'idle', message: `Backed up ${ago(now)}`, last: now, progress: '' })
      return r.skipped.length
        ? `${summary}. Left out ${r.skipped.length} file${r.skipped.length === 1 ? '' : 's'} that ${r.skipped.length === 1 ? 'was' : 'were'} over 50 MB or couldn’t be read.`
        : `${summary}.`
    } catch (e) {
      this.dirty = true
      this.set({ state: 'error', message: (e as Error).message, progress: '', held: e instanceof git.BackupHeld ? e.reason : undefined })
      throw e
    } finally {
      this.running = null
    }
  }
}

export function gitBackupPlugin(store: Store): HatchPlugin {
  return {
    manifest: {
      id: 'git-backup',
      name: 'Git backup',
      version: '1.0.0',
      description: 'Back up your vault to a GitHub repo, and see or restore older versions of a note.',
      permissions: ['vault:read', 'vault:write', 'ui', 'network'],
      icon: 'sync',
      builtin: true,
    },
    activate(ctx) {
      const c = new BackupController(store, ctx.settings)
      c.start()
      const offStore = store.subscribe(() => {
        if (store.state.vault !== c.watched) c.refresh()
      })
      ctx.subscriptions.push(() => (c.stop(), offStore()))
      ctx.ui!.addSettingsTab({ id: 'git-backup', title: 'Git backup', render: (el) => mountLater(el, gitBackupCode, (m) => <m.BackupSettings c={c} />) })
      // The note's backups show in the History panel, under the versions kept on this device.
      // If that panel is turned off, they get a panel of their own, as before.
      ctx.subscriptions.push(addHistoryGroup(store, { id: 'git-backup', render: () => <Later code={gitBackupCode} draw={(m) => <m.NoteHistory c={c} />} /> }))
      let own: { dispose(): void } | null = null
      const place = () => {
        const merged = store.plugins.isEnabled('history')
        if (merged && own) {
          own.dispose()
          own = null
        } else if (!merged && !own) {
          own = ctx.ui!.addPanel({
            id: 'history',
            title: 'History',
            icon: 'sync',
            render: (el) =>
              mountLater(el, gitBackupCode, (m) => (
                <div className="h-history">
                  <m.NoteHistory c={c} />
                </div>
              )),
          })
        }
      }
      place()
      const offPlugins = store.plugins.subscribe(place)
      ctx.subscriptions.push(() => {
        offPlugins()
        own?.dispose()
      })
      ctx.ui!.addCommand({
        id: 'backup-now',
        title: 'Back up to GitHub now',
        icon: 'sync',
        run: () => {
          if (!c.config()) return store.openSettings('plugin:git-backup:git-backup')
          void c.run().then(
            (m) => store.notify(m),
            (e) => store.notify(`Backup failed: ${(e as Error).message}`, 'error'),
          )
        },
      })
      ctx.ui!.addCommand({ id: 'history', title: 'Show note history', icon: 'sync', run: () => (store.plugins.isEnabled('history') ? showHistory(store) : store.togglePanel('git-backup:history')) })
      // The status bar shows the last backup; re-added when it changes so the text updates
      let item: { dispose(): void } | null = null
      const show = () => {
        item?.dispose()
        const s = c.status
        if (s.state === 'off') return void (item = null)
        const text = s.state === 'working' ? 'Backing up' : s.state === 'error' ? 'Backup failed' : s.message
        item = ctx.ui!.addStatusItem({
          id: 'backup',
          priority: 5,
          text: () => text,
          title: s.state === 'error' ? s.message : 'Git backup',
          onClick: () => store.openSettings('plugin:git-backup:git-backup'),
        })
      }
      show()
      const off = c.subscribe(show)
      ctx.subscriptions.push(() => (off(), item?.dispose()))
    },
  }
}
