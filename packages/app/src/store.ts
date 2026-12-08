import type { Editor } from '@hatch/editor'
import { followShellWrites } from './shellWrites.ts'
import { loadVaultPlugins, type PluginHost } from '@hatch/plugin-api'
import { offerExamplePlugins } from './examplePlugins.ts'
import { createPluginHost } from './pluginHost.ts'
import type { Platform } from '@hatch/platform'
import { builtinPlugins } from '@hatch/plugins'
import { gitBackupPlugin } from './gitBackup.tsx'
import { CommentsController, commentsPlugin } from './comments.tsx'
import { loadComments } from '@hatch/comments'
import { VersionHistory } from './history.ts'
import { DeviceVersionStore } from './historyDb.ts'
import { historyPlugin } from './historyPanel.tsx'
import { slidesPlugin } from './slidesPanel.tsx'
import { sitePagePlugin } from './sitePagePanel.tsx'
import { loadSnapshot, saveSnapshot } from '@hatch/platform/snapshots'
import { saveLastFrame } from './lastFrame.ts'
import { Actions } from './actions.ts'
import { Router } from './route.ts'
import { createUrlState, type UrlState } from '@hatch/url-state'
import { creationFolder } from './treeFolder.ts'
import { TagColors } from './tagColors.ts'
import { setCustomBlocks } from '@hatch/blocks'
import { type OwnComponent, readOwnComponents, touchesComponents, withPluginComponents } from './ownComponents.ts'
import { tagsPanelPlugin } from './tagsPanel.tsx'
import { restoreWidths } from './panelWidths.ts'
import { CHAT_PANEL, ChatHandle } from './ai/handle.ts'
import { chatPlugin } from './ai/chatPlugin.ts'
import { type FrontmatterValue, headingId } from '@hatch/markdown'
import { applyTheme, builtinThemes, resolveTheme, type Theme } from '@hatch/theme'
import { readThemeFile } from './themeFile.ts'
import { Vault } from '@hatch/vault'
import type { RemoteVault } from '@hatch/sync'
import { StoreContext, useAppState, useExternal, useStore } from './storeContext.ts'
import type { GalleryItem } from './gallery.ts'
import { favoritePaths, readBookmarks, toggled, writeBookmarks } from './favorites.ts'
import { CLOUD_OFF } from './cloud.ts'
import { type AppState, DEFAULT_PREFS, type EditorPrefs, isMobile, savedPanel, type Toast, type AccountClient, welcomeHidden } from './store/state.ts'
import { AccountActions } from './store/accounts.ts'
import { NewFiles } from './store/creating.ts'
import { FileActions } from './store/files.ts'
import { NoteProperties } from './store/noteProps.ts'
import { SavedVaults } from './store/vaults.ts'
import { CloudSync } from './store/syncing.ts'
import { FeatureSwitches } from './store/features.ts'
import { FEATURES_KEY, readFeatures } from './features.ts'
import { boardFolder, boardPath, isBoard, isPluginView, isSessions, isView, sessionsHere, sessionsPath, type SessionsPlace } from './views.ts'

export type { AccountClient, AccountUser, AppState, EditorPrefs, Toast } from './store/state.ts'

type Listener = () => void

/** Which plugin and theme files a vault has, to tell when they changed */
const extrasKey = (entries: { path: string; mtime?: number }[]) =>
  entries
    .filter((e) => /^\.hatch\/(plugins\/[^/]+\/(manifest\.json|main\.js)|themes\/[^/]+\.json|components\/[^/]+\.ya?ml)$/.test(e.path))
    .map((e) => `${e.path}:${e.mtime ?? ''}`)
    .sort()
    .join('|')

export class Store {
  state: AppState
  /** Renaming, moving and deleting (store/files.ts) */
  readonly files = new FileActions(this)
  /** New notes, canvases, collections and pages (store/creating.ts) */
  readonly newFiles = new NewFiles(this)
  /** Sync and live editing (store/syncing.ts) */
  readonly syncing = new CloudSync(this)
  /** Signing in and out (store/accounts.ts) */
  readonly accounts = new AccountActions(this)
  /** Note properties (store/noteProps.ts) */
  readonly noteProps = new NoteProperties(this)
  readonly savedVaults = new SavedVaults(this) // the desktop app's list of vaults
  readonly platform: Platform
  readonly plugins: PluginHost
  /** Whole areas turned on or off (Settings, Features) */
  readonly features: FeatureSwitches
  editor: Editor | null = null
  /** Comments on the open note, kept in .hatch/comments */
  readonly comments = new CommentsController(this)
  /** Colors people gave their tags, kept in .hatch/tags.json */
  readonly tagColors: TagColors = new TagColors(this)
  /** Older versions of notes, kept on this device */
  readonly history = new VersionHistory(new DeviceVersionStore(), () => this.state.vaultLocation || this.state.vaultName)
  /** The chat: its conversation, the changes it proposed, and its settings. All kept on this device, never in the vault */
  readonly ai: ChatHandle = new ChatHandle(this)
  /** How the open note saves (NoteView registers it). The slices in store/ use it too */
  sync: {
    flush(): Promise<void>
    retarget(from: string, to: string | null): void
    holds(path: string): boolean
    applyExternal?(path: string, text: string): boolean
    /** `path` was just written on disk by something else: bring the open view up to date now */
    fromDisk?(path: string): Promise<void>
    /** Stop saving until `release`, after saving what is there. Resolves once nothing is being written */
    hold?(): Promise<void>
    /** Saves go on, and what was typed meanwhile is saved */
    release?(): void
  } | null = null

  /** NoteView registers how to flush and retarget saves of the open note. */
  registerSync(sync: Store['sync']) {
    this.sync = sync
  }
  /** Wait until the open note's edits are on disk. */
  flushActive(): Promise<void> {
    return this.sync?.flush() ?? Promise.resolve()
  }
  /** Save the index (and on pagehide what's on screen, see boot.ts), so the next open is instant */
  private keepIndex = async (frame = false) => {
    if (frame && this.state.ready) saveLastFrame()
    if (this.state.vault) await saveSnapshot(this.snapshotKey(), this.state.vault.snapshot())
  }
  private listeners = new Set<Listener>()
  /** The address bar and the browser's history */
  readonly router = new Router(this)
  private urlState: UrlState | null = null
  /** Typed state in the address for features (see @hatch/url-state). Its history entries go through the router */
  get url(): UrlState {
    return (this.urlState ??= createUrlState(this.router.address))
  }
  private media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null
  private toastId = 0

  readonly accountClient: AccountClient | null

  constructor(platform: Platform, account: AccountClient | null = null) {
    this.platform = platform
    this.accountClient = account
    const themePref = platform.settings.get('theme', 'system')
    restoreWidths((k, f) => platform.settings.get(k, f))
    this.state = {
      ready: false,
      vault: null,
      vaultName: '',
      vaultLocation: '',
      vaults: [],
      tree: [],
      indexVersion: 0,
      componentsVersion: 0,
      activePath: null,
      notFound: null,
      back: [],
      forward: [],
      expanded: platform.settings.get('expanded', {}),
      treeFolder: null,
      themePref,
      theme: resolveTheme(themePref, !!this.media?.matches),
      sidebarOpen: isMobile() ? false : platform.settings.get('sidebarOpen', true),
      panel: isMobile() ? null : savedPanel((k, f) => platform.settings.get(k, f)),
      paletteOpen: false,
      paletteQuery: '',
      settingsOpen: false,
      settingsTab: 'appearance',
      saveState: 'idle',
      error: null,
      toasts: [],
      extensionsVersion: 0,
      vaultId: 0,
      folderIcons: {},
      favorites: [],
      recents: [],
      scrolled: false,
      prefs: { ...DEFAULT_PREFS, ...platform.settings.get<Partial<EditorPrefs>>('prefs', {}) },
      features: readFeatures(platform.settings.get<unknown>(FEATURES_KEY, [])),
      cloud: CLOUD_OFF,
      live: null,
      activeLocked: false,
      titleFocus: null,
      peek: null,
      importOpen: false,
      emailCandidate: null,
      deleteCandidates: null,
      sendTo: null,
      templatePicker: null,
      galleryOpen: false,
      presenting: null,
      welcome: false,
      settingsDeep: false,
      account: { available: !!account, required: !!account?.required, user: null, checked: !account, skipped: platform.settings.get('account:skipped', false) },
    }

    this.plugins = createPluginHost(this)
    this.features = new FeatureSwitches(this)
    for (const p of [...builtinPlugins, historyPlugin(this), gitBackupPlugin(this), commentsPlugin(this), slidesPlugin(this), sitePagePlugin(this)]) this.plugins.register(p)
    // Same id as the plain built-in Tags panel, so it takes its place (and its spot in the list)
    this.plugins.register(tagsPanelPlugin(this))
    this.plugins.register(chatPlugin(this))
    this.plugins.extensions.subscribe(() => this.set({ extensionsVersion: this.state.extensionsVersion + 1 }))
    this.plugins.themes.subscribe(() => this.setTheme(this.state.themePref))
    this.plugins.components.subscribe(() => this.state.vault && this.reloadOwnComponentsSoon(this.state.vault))

    this.media?.addEventListener('change', () => this.setTheme(this.state.themePref))
    // The desktop window closes without a pagehide, so it keeps the index here, after the last save
    platform.onBeforeClose?.(async () => {
      try {
        await this.flushActive()
      } finally {
        await this.keepIndex()
      }
    })
    if (typeof addEventListener === 'function') addEventListener('pagehide', () => void this.keepIndex(true))
    followShellWrites(this)
    // A theme from the vault or a plugin isn't loaded yet: keep the color the page started with (see index.html) until it is
    if (themePref === 'system' || builtinThemes.some((t) => t.id === themePref)) applyTheme(this.state.theme)
    // Server changes still waiting from last time go out once the account is known
    if (account) void this.actions.flush()
  }

  subscribe = (fn: Listener) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  get = () => this.state
  set(patch: Partial<AppState>) {
    if (patch.saveState === 'saved') this.syncing.cloud?.soon()
    this.state = { ...this.state, ...patch }
    // Recents follow what's open in the same update, so the sidebar never draws the old order first
    if ('activePath' in patch) this.visited(this.state.activePath)
    // The address follows what's open
    if ('activePath' in patch || 'notFound' in patch || 'settingsOpen' in patch || 'settingsTab' in patch || 'ready' in patch || 'panel' in patch) this.router.sync()
    for (const fn of this.listeners) fn()
  }

  // -- vault ----------------------------------------------------------------------

  private opening_: Promise<void> | null = null
  /** Open the vault the app starts with. Once: later calls get the same promise */
  init(): Promise<void> {
    return (this.opening_ ??= this.start())
  }

  private async start() {
    // The account check talks to the server: never make opening the vault wait for it
    const account = this.accounts.checkAccount()
    void this.savedVaults.refresh() // the vaults to switch between, read beside the vault, never before it
    try {
      const opened = await this.platform.openInitialVault()
      // A vault made just now: ask what they're making, until they answer (a reload asks again)
      if (opened.fresh && !welcomeHidden()) this.platform.settings.set('welcome', true)
      await this.loadVault(opened.fs, opened.name, opened.location ?? '')
    } catch (e) {
      // A vault theme can't load now: settle on a theme that can
      this.setTheme(this.state.themePref)
      this.set({ ready: true, error: String(e) })
    }
    // The desktop window shows after the frame that has the whole app in it (the first frame callback runs before that paint)
    requestAnimationFrame(() => requestAnimationFrame(() => this.platform.shown?.()))
    await account
    if (this.state.account.user && !this.syncing.cloud) this.syncing.setupCloud()
  }

  /** The first note's text, read while the vault opened. The editor takes it once. */
  private opening: { path: string; text: string } | null = null
  takeOpening(path: string): string | null {
    const o = this.opening
    this.opening = null
    return o?.path === path ? o.text : null
  }

  private snapshotTimer: ReturnType<typeof setTimeout> | null = null
  private snapshotKey = () => `${this.platform.kind}:${this.state.vaultLocation || this.state.vaultName}`
  /** Save the vault's index a little after it changes, and when the page goes away */
  private saveSnapshotSoon(delay = 3000) {
    if (this.snapshotTimer) clearTimeout(this.snapshotTimer)
    this.snapshotTimer = setTimeout(() => {
      this.snapshotTimer = null
      const v = this.state.vault
      if (v) void saveSnapshot(this.snapshotKey(), v.snapshot())
    }, delay)
  }

  async loadVault(fs: Vault['fs'], name: string, location: string) {
    // Finish saving the current note before anything about the vault changes
    await this.flushActive()
    // Nothing can be edited while the next vault indexes
    this.set({ ready: false, presenting: null, peek: null })
    // A saved index opens the vault at once; the disk is checked right after
    const key = `${this.platform.kind}:${location || name}`
    // Reopening the vault that's already open reads the disk fresh: that's how a reload picks up outside changes
    const reopening = !!this.state.vault && (this.state.vaultLocation || this.state.vaultName) === (location || name)
    const snap = reopening ? null : await loadSnapshot(key)
    const fromSnap = snap ? Vault.fromSnapshot(fs, name, snap) : null
    const vault = fromSnap ?? (await Vault.open(fs, name))
    // Community plugins belong to the vault they came from
    await this.plugins.unloadCommunity()
    // Content edits don't change the tree; only creates, deletes and renames do
    vault.on((e) => {
      this.set(e.type === 'changed' ? { indexVersion: this.state.indexVersion + 1 } : { tree: vault.tree(), indexVersion: this.state.indexVersion + 1 })
      // Comments on the open note may have changed too
      if (e.type === 'reindexed') this.comments.diskChanged()
      // The open note was deleted elsewhere (sync, another app): let go of it
      if (e.type === 'reindexed' && this.state.activePath && e.removed.includes(this.state.activePath)) {
        this.sync?.retarget(this.state.activePath, null)
        this.set({ activePath: vault.recent(1)[0]?.path ?? null })
      }
      // The note a link asked for has turned up (the disk was still being read, or sync brought it)
      if (this.state.notFound) {
        const found = this.has(this.state.notFound) ? this.state.notFound : this.router.found()
        if (found) this.open(found, { push: false })
      }
      // A component file changed: notes using it redraw
      if (touchesComponents(e)) this.reloadOwnComponentsSoon(vault)
    })
    const last = this.platform.settings.get<string | null>(`last:${location || name}`, null)
    // The address wins: a reload or a shared link opens the note it names
    await this.router.prepare(vault)
    const link = this.router.begin(location || name, vault)
    // A sessions link opened where there's no Sessions page (mobile) opens the vault as usual
    const linked = link?.view === 'file' && (sessionsHere(this.platform) || !isSessions(link.path)) ? link.path : null
    const found = linked !== null && (isSessions(linked) ? sessionsHere(this.platform) : isBoard(linked) ? vault.hasFolder(boardFolder(linked)) : vault.has(linked))
    const start = found ? linked : linked !== null ? null : ((last && vault.has(last) ? last : null) ?? (vault.get('Welcome.md') ? 'Welcome.md' : (vault.recent(1)[0]?.path ?? null)))
    // Read the first note now, with everything else, so it's on screen in the same frame as the app.
    // Its comments and, when that panel is open, its history too.
    const firstNote = start?.endsWith('.md') ? start : null
    const firstText = firstNote ? vault.read(firstNote).catch(() => null) : null
    const firstComments = firstNote && !reopening ? loadComments(fs, firstNote).catch(() => null) : null
    let folderIcons: Record<string, string> = {}
    try {
      folderIcons = JSON.parse(await fs.readText('.hatch/icons.json')) as Record<string, string>
    } catch {}

    const bookmarks = await readBookmarks(vault)
    const recents = this.platform.settings.get<string[]>(`recents:${location || name}`, [])

    this.set({ ready: false, activePath: null, vault, vaultName: name, vaultLocation: location, tree: vault.tree(), indexVersion: this.state.indexVersion + 1, folderIcons, favorites: bookmarks ? favoritePaths(bookmarks) : [], recents, vaultId: this.state.vaultId + 1 })
    this.plugins.setScope(location || name)

    // Community themes from .hatch/themes/*.json
    // A vault opened from its saved index already knows its files, so skip listing the disk
    const listing = fromSnap ? vault.entries() : await fs.list().catch(() => [])
    await this.loadVaultThemes(vault, listing)
    // The vault's own components, before any note draws
    await this.loadOwnComponents(vault, listing)

    // Hatch's example plugins, then the vault's own (which win on a shared id), then start everything enabled
    offerExamplePlugins(this.plugins, this.platform.examplePlugins)
    for (const loaded of await loadVaultPlugins(vault, listing)) {
      if (loaded.plugin) this.plugins.register(loaded.plugin)
      else console.warn(`[hatch] ${loaded.manifest.id}: ${loaded.error}`)
    }
    await this.plugins.start()

    const [text, comments] = await Promise.all([firstText, firstComments, firstNote && this.state.panel === 'history:history' ? this.history.list(firstNote) : null])
    this.opening = firstNote && text !== null ? { path: firstNote, text } : null
    if (firstNote && comments) this.comments.prime(vault, firstNote, comments)
    if (found && link?.view === 'file') this.router.next('replace', link.heading)
    // The side panel and chat the address names, in the same frame as the note
    const side = link?.view === 'file' && this.features.shows(link.panel) ? { panel: link.panel } : {}
    if (link?.view === 'file' && link.panel === CHAT_PANEL && link.chat && this.features.on('ai')) void this.ai.resume(link.chat)
    this.set({ ready: true, ...side, activePath: start, notFound: found ? null : linked, welcome: this.welcomeDue(), ...(link?.view === 'settings' ? { settingsOpen: true, settingsTab: link.tab, settingsDeep: true } : {}) })
    if (start && !isView(start)) this.expandTo(start)
    this.plugins.emitActiveNote(isView(start) ? null : start)
    if (link?.view === 'search') this.openPalette(link.q)
    this.syncing.setupCloud()
    vault.on(() => this.saveSnapshotSoon())
    if (fromSnap) {
      // Catch up with anything that changed while the app was closed, including plugins and themes added outside the app
      const before = extrasKey(listing)
      void vault.syncFromDisk().then(async () => {
        this.saveSnapshotSoon(500)
        if (this.state.vault !== vault || extrasKey(vault.entries()) === before) return
        await this.loadVaultThemes(vault)
        await this.loadOwnComponents(vault)
        await this.plugins.unloadCommunity()
        offerExamplePlugins(this.plugins)
        for (const loaded of await loadVaultPlugins(vault)) if (loaded.plugin) this.plugins.register(loaded.plugin)
        await this.plugins.start()
      })
    } else this.saveSnapshotSoon(500)
  }

  /** One new note at a time, so a double click can't pick the same free name twice */
  private creating: Promise<unknown> = Promise.resolve()
  serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.creating.then(fn, fn)
    this.creating = run.catch(() => {})
    return run
  }

  /** Pin a file to the top of the sidebar, or take it off. Saved in Obsidian's bookmarks */
  async setFavorite(path: string, on: boolean) {
    const v = this.state.vault
    if (!v) return
    const b = await readBookmarks(v)
    if (!b) return this.notify("Favorites couldn't be saved: .obsidian/bookmarks.json can't be read.", 'error')
    const next = toggled(b, path, on)
    await writeBookmarks(v, next)
    if (this.state.vault === v) this.set({ favorites: favoritePaths(next) })
  }

  recentsKey = () => `recents:${this.state.vaultLocation || this.state.vaultName}`

  /** Remember a note was opened, for the sidebar's Recents. Part of `set`, before anyone hears of the change */
  private visited(path: string | null) {
    if (!path || isView(path) || this.state.recents[0] === path) return
    const recents = [path, ...this.state.recents.filter((r) => r !== path)].slice(0, 20)
    this.platform.settings.set(this.recentsKey(), recents)
    this.state = { ...this.state, recents }
  }

  async pickVault() {
    const opened = await this.platform.pickVault?.()
    if (opened) await this.loadVault(opened.fs, opened.name, opened.location ?? '')
    if (opened) await this.savedVaults.refresh()
  }

  // -- navigation -------------------------------------------------------------------

  /** Open a note or file. It becomes a new entry in the history, unless `push` is false. `heading` is a heading's id to scroll to. */
  open(path: string, opts: { push?: boolean; heading?: string } = {}) {
    const { activePath } = this.state
    if (path === activePath && !this.state.notFound) {
      if (isMobile()) this.set({ sidebarOpen: false })
      if (opts.heading) this.router.heading(opts.heading)
      return
    }
    this.router.next(opts.push === false ? 'replace' : 'push', opts.heading)
    this.set({
      activePath: path,
      peek: null,
      notFound: null,
      ...(isMobile() ? { sidebarOpen: false } : {}),
    })
    const view = isView(path)
    if (!view) this.expandTo(path)
    this.platform.settings.set(`last:${this.state.vaultLocation || this.state.vaultName}`, path)
    // Plugins hear about notes, not views
    this.plugins.emitActiveNote(view ? null : path)
  }

  /** Back and forward are the browser's own history, so its buttons and the app's do the same thing */
  goBack() {
    this.router.go(-1)
  }
  goForward() {
    this.router.go(1)
  }

  /** Is this path (a note, a file, a board, or Sessions on desktop) in the open vault? */
  has(path: string): boolean {
    const v = this.state.vault
    if (!v) return false
    if (isSessions(path)) return sessionsHere(this.platform)
    // A plugin's view: its page says when the plugin is off, so a link never lands on "not found"
    if (isPluginView(path)) return true
    return isBoard(path) ? v.hasFolder(boardFolder(path)) : v.has(path)
  }
  /** Is this note the one loaded in the editor right now? */
  holds(path: string): boolean {
    return !!this.sync?.holds(path)
  }

  /** The router shows a history entry: the note if the vault has it, or a "not here" page */
  show(path: string) {
    if (!this.has(path)) {
      if (this.state.notFound !== path || this.state.settingsOpen) this.set({ activePath: null, notFound: path, settingsOpen: false })
      this.plugins.emitActiveNote(null)
      return
    }
    if (this.state.settingsOpen) this.set({ settingsOpen: false })
    this.open(path, { push: false })
  }

  /** Follow a wikilink; creates the note if it does not exist yet, like Obsidian. */
  /** Open what a [[link]] points at. `from` is the note it's written in, the open note by default */
  /** Show a linked note in the side panel. False when it isn't a note there (a file, a note not made yet) */
  peekLink(target: string, from?: string | null) {
    const path = this.state.vault?.resolveLink(target, from ?? this.state.activePath ?? undefined)
    if (!path?.endsWith('.md')) return false
    this.set({ peek: path })
    return true
  }

  async openLink(target: string, from?: string) {
    const v = this.state.vault
    if (!v) return
    const resolved = v.resolveLink(target, from ?? this.state.activePath ?? undefined)
    if (resolved) {
      // [[Note#Heading]] lands on the heading
      const heading = target.includes('#') && !target.includes('#^') ? headingId(target.slice(target.indexOf('#') + 1).split('#').pop()!.split('|')[0]!) : ''
      if (resolved.endsWith('.md')) this.open(resolved, heading ? { heading } : {})
      // A resume, a scan, a photo: it opens on its own page
      else this.open(resolved)
      return
    }
    // A link to a note that doesn't exist yet makes it. Callers don't wait, so a failure is reported here
    const name = target.split('#')[0]!.trim().split('/').pop()!
    try {
      const meta = await v.create('', name, `# ${name}\n`)
      this.open(meta.path)
    } catch (e) {
      this.notify(`${name} could not be created. ${e instanceof Error ? e.message : ''}`.trim(), 'error')
    }
  }

  /** The open note was deleted or moved away behind the app: open another, so typing can't bring it back */
  leaveMissingNote() {
    const v = this.state.vault
    const active = this.state.activePath
    if (!v || !active || isView(active) || v.has(active)) return
    this.set({ activePath: v.recent(1)[0]?.path ?? null })
    this.plugins.emitActiveNote(this.activeFile())
  }

  /**
   * A file was written on disk behind the app (an agent the person allowed to edit).
   * When it is the open note, the editor takes the new text now, so the next save
   * can't put the old text back. Typing that wasn't saved yet is merged or kept as a copy.
   */
  async takeFromDisk(path: string): Promise<void> {
    if (this.sync?.holds(path)) await this.sync.fromDisk?.(path)
  }

  /** A file's text as it is on disk right now, with what is being typed saved first. Null when there is no such file */
  async currentText(path: string): Promise<string | null> {
    const v = this.state.vault
    if (!v) return null
    if (this.sync?.holds(path)) await this.flushActive()
    // The index can lag behind another app: a note made outside Hatch a moment ago still counts
    if (!v.has(path) && !(await v.fs.exists(path).catch(() => false))) return null
    return v.read(path).catch(() => null)
  }

  /** The folder new files go in: one picked in the tree, else the open board's folder or the open note's */
  currentFolder(): string {
    const v = this.state.vault
    return creationFolder(this.state.treeFolder, this.state.activePath, (f) => !v || v.hasFolder(f))
  }

  /** Pick the folder new items go in ('' is the top of the vault). It holds until another note is opened. */
  setCurrentFolder(path: string) {
    const cur = this.state.treeFolder
    if (cur?.path === path && cur.at === this.state.activePath) return
    this.set({ treeFolder: { path, at: this.state.activePath } })
  }

  /** The open note or file, never a view like a board */
  activeFile(): string | null {
    const p = this.state.activePath
    return p && !isView(p) ? p : null
  }

  /** Desktop: what coding agents on this computer did. A tab, or one session */
  openSessions(place: SessionsPlace = { tab: 'board' }) {
    if (!sessionsHere(this.platform) || !this.state.features.sessions) return
    if (this.state.settingsOpen) this.set({ settingsOpen: false })
    this.open(sessionsPath(place))
  }

  /** Show a folder as a board of cards grouped by a property */
  openBoard(folder: string) {
    this.open(boardPath(folder))
  }

  async setFolderIcon(folder: string, icon: string | null) {
    const v = this.state.vault
    if (!v) return
    const folderIcons = { ...this.state.folderIcons }
    if (icon) folderIcons[folder] = icon
    else delete folderIcons[folder]
    this.set({ folderIcons })
    await v.fs.writeText('.hatch/icons.json', JSON.stringify(folderIcons, null, 2) + '\n')
  }

  expandTo(path: string) {
    const parts = path.split('/').slice(0, -1)
    const expanded = { ...this.state.expanded }
    let acc = ''
    for (const p of parts) {
      acc = acc ? `${acc}/${p}` : p
      expanded[acc] = true
    }
    this.set({ expanded })
  }
  toggleFolder(path: string, open = !this.state.expanded[path]) {
    const expanded = { ...this.state.expanded, [path]: open }
    this.set({ expanded })
    this.platform.settings.set('expanded', expanded)
  }

  // -- handed to the slices in store/ -----------------------------------------------
  // The store's API stays here, so callers use `store.moveTo(...)` and so on.
  // The work happens in the slice each one names.

  duplicateNote(path: string, andOpen = true) { return this.files.duplicateNote(path, andOpen) }
  restoreFile(path: string, data: Uint8Array) { return this.files.restoreFile(path, data) }
  applyProposal(edit: { path: string; before: string | null; after: string }, label = 'AI edit') { return this.files.applyProposal(edit, label) }
  newFolder(parent?: string) { return this.files.newFolder(parent) }
  renameFolder(path: string, name: string, opts: { undo?: boolean } = {}) { return this.files.renameFolder(path, name, opts) }
  moveTo(path: string, folder: string) { return this.files.moveTo(path, folder) }
  deleteFolder(path: string) { return this.files.deleteFolder(path) }
  renameNote(path: string, title: string, opts: { undo?: boolean } = {}) { return this.files.renameNote(path, title, opts) }
  undoableDelete(path: string) { return this.files.undoableDelete(path) }
  deleteNote(path: string) { return this.files.deleteNote(path) }
  purgeNotes(paths: readonly string[]) { return this.files.purgeNotes(paths) }

  openTemplatePicker(mode: 'insert' | 'new') { return this.newFiles.openTemplatePicker(mode) }
  newNoteFromTemplate(templatePath: string, folder?: string) { return this.newFiles.newNoteFromTemplate(templatePath, folder) }
  newCollectionItem(basePath: string, seed: { folder: string | null; properties: Record<string, FrontmatterValue> }, template?: string | null) { return this.newFiles.newCollectionItem(basePath, seed, template) }
  insertTemplate(templatePath: string) { return this.newFiles.insertTemplate(templatePath) }
  newSubpage() { return this.newFiles.newSubpage() }
  addFromGallery(item: GalleryItem) { return this.newFiles.addFromGallery(item) }
  createTemplatesFolder() { return this.newFiles.createTemplatesFolder() }
  newNote(folder?: string) { return this.newFiles.newNote(folder) }
  newCanvas(folder?: string) { return this.newFiles.newCanvas(folder) }
  newBase(folder?: string) { return this.newFiles.newBase(folder) }

  startLive(path: string, editor: Editor) { return this.syncing.startLive(path, editor) }
  get canSync() { return this.syncing.canSync }
  get syncAccount() { return this.syncing.syncAccount }
  private actions_: Actions | null = null
  /** Changes to things on the server that show at once and send when they can (actions.ts) */
  get actions() { return (this.actions_ ??= new Actions(this)) }
  remoteVaults() { return this.syncing.remoteVaults() }
  linkCloud(target: RemoteVault | { create: string; passphrase?: string }, passphrase?: string) { return this.syncing.linkCloud(target, passphrase) }
  unlockCloud(passphrase: string) { return this.syncing.unlockCloud(passphrase) }
  unlinkCloud() { return this.syncing.unlinkCloud() }
  syncNow() { return this.syncing.syncNow() }
  confirmCloudDeletes() { return this.syncing.confirmCloudDeletes() }
  restoreCloudHeld() { return this.syncing.restoreCloudHeld() }

  refreshPlan() { return this.accounts.refreshPlan() }
  checkAccount() { return this.accounts.checkAccount() }
  signIn(email: string, password: string) { return this.accounts.signIn(email, password) }
  finishTwoStep(code: string, kind?: 'app' | 'backup') { return this.accounts.finishTwoStep(code, kind) }
  signInPasskey() { return this.accounts.signInPasskey() }
  signUp(name: string, email: string, password: string) { return this.accounts.signUp(name, email, password) }
  signOut() { return this.accounts.signOut() }
  exportAccountData() { return this.accounts.exportAccountData() }
  deleteAccount(password: string) { return this.accounts.deleteAccount(password) }
  openBilling(plan?: string) { return this.accounts.openBilling(plan) }
  skipAccount() { return this.accounts.skipAccount() }

  setNoteProperty(path: string, key: string, value: FrontmatterValue | undefined) { return this.noteProps.setNoteProperty(path, key, value) }
  setLocked(path: string, locked: boolean) { return this.noteProps.setLocked(path, locked) }
  hiddenFromAgents(path: string) { return this.noteProps.hiddenFromAgents(path) }
  setHiddenFromAgents(path: string, hidden: boolean) { return this.noteProps.setHiddenFromAgents(path, hidden) }
  setNoteIcon(path: string, icon: string | null) { return this.noteProps.setNoteIcon(path, icon) }

  // -- chrome ---------------------------------------------------------------------------

  vaultThemes: { theme: Theme | null; file: string; error: string | null }[] = []

  async loadVaultThemes(vault: Vault, listing?: { path: string }[]) {
    const files = (listing ?? (await vault.fs.list().catch(() => []))).filter((e) => /^\.hatch\/themes\/[^/]+\.json$/.test(e.path))
    this.vaultThemes = await Promise.all(
      files.map(async (f) => {
        try {
          return { theme: await readThemeFile(await vault.fs.readText(f.path)), file: f.path, error: null }
        } catch (e) {
          return { theme: null, file: f.path, error: e instanceof Error ? e.message : String(e) }
        }
      }),
    )
    this.setTheme(this.state.themePref)
  }

  /** The vault's own components (`.hatch/components/`), with what's wrong with each */
  ownComponents: OwnComponent[] = []
  async loadOwnComponents(vault: Vault, listing?: { path: string }[]) {
    const list = await readOwnComponents(vault, listing)
    // Another vault was opened meanwhile: these aren't its components
    if (this.state.vault && this.state.vault !== vault) return
    setCustomBlocks(withPluginComponents(list, this.plugins.components.all()))
    this.ownComponents = list
    this.set({ componentsVersion: this.state.componentsVersion + 1 })
  }
  private componentsTimer: ReturnType<typeof setTimeout> | null = null
  private reloadOwnComponentsSoon(vault: Vault) {
    if (this.componentsTimer) clearTimeout(this.componentsTimer)
    this.componentsTimer = setTimeout(() => {
      this.componentsTimer = null
      if (this.state.vault === vault) void this.loadOwnComponents(vault).catch(() => {})
    }, 200)
  }

  allThemes(): Theme[] {
    return [...builtinThemes, ...this.plugins.themes.all(), ...this.vaultThemes.flatMap((t) => (t.theme ? [t.theme] : []))]
  }
  setTheme(pref: string, opts: { animate?: boolean } = {}) {
    const theme = resolveTheme(pref, !!this.media?.matches, this.allThemes())
    const doc = document as Document & { startViewTransition?: (fn: () => void) => unknown }
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    if (opts.animate && doc.startViewTransition && !reduce && theme.id !== this.state.theme.id) doc.startViewTransition(() => applyTheme(theme))
    else applyTheme(theme)
    this.platform.settings.set('theme', pref)
    // The page paints this before any script loads, so a reload never flashes another color. "system" follows the OS on its own
    this.platform.settings.set('paint', pref === 'system' ? null : { bg: theme.tokens.bg, appearance: theme.appearance })
    this.set({ themePref: pref, theme })
  }
  toggleDark() {
    this.setTheme(this.state.theme.appearance === 'dark' ? 'hatch-light' : 'hatch-dark', { animate: true })
  }
  toggleSidebar(open = !this.state.sidebarOpen) {
    this.set({ sidebarOpen: open, ...(isMobile() && open ? { panel: null } : {}) })
    if (!isMobile()) this.platform.settings.set('sidebarOpen', open)
  }
  /** Show what an address says about the side panel (Back, Forward, a link). It never adds a history entry */
  showPanel(panel: string | null, chat?: string) {
    if (!this.features.shows(panel)) panel = null // A panel of a feature turned off (an old link) stays closed
    if (panel !== this.state.panel) {
      this.set({ panel, ...(isMobile() && panel ? { sidebarOpen: false } : {}) })
      if (!isMobile()) this.platform.settings.set('panel', panel)
    }
    if (panel !== CHAT_PANEL) return
    if (chat) void this.ai.resume(chat)
    else if (this.ai.addressed()) this.ai.newChat()
  }
  togglePanel(id: string) {
    const panel = this.state.panel === id ? null : id
    this.set({ panel, ...(isMobile() && panel ? { sidebarOpen: false } : {}) })
    if (!isMobile()) this.platform.settings.set('panel', panel)
  }
  private paletteReturn: HTMLElement | null = null
  openPalette(query = '') {
    if (!this.state.paletteOpen) this.paletteReturn = document.activeElement as HTMLElement | null
    this.set({ paletteOpen: true, paletteQuery: query })
  }
  /** Close and return focus to whatever opened the palette (the editor by default). */
  closePalette(opts: { restore?: boolean } = {}) {
    this.set({ paletteOpen: false })
    if (opts.restore === false) {
      this.paletteReturn = null
      return
    }
    const back = this.paletteReturn
    this.paletteReturn = null
    if (back && back !== document.body && back.isConnected) back.focus()
    else this.editor?.view.focus()
  }
  /** The start screen is waiting for an answer */
  private welcomeDue() {
    return !welcomeHidden() && this.platform.settings.get('welcome', false)
  }
  /** They picked how to start, or closed the start screen. It doesn't come back */
  dismissWelcome() {
    this.platform.settings.set('welcome', false)
    this.set({ welcome: false })
  }

  /** Open settings. Naming a tab goes straight to it, on phones too. */
  openSettings(tab?: string) {
    this.set({ settingsOpen: true, settingsTab: tab ?? this.state.settingsTab, settingsDeep: !!tab })
  }
  /** The component Settings shows first, set by showComponent */
  private shownComponent: string | null = null
  /** Open Settings at Your components, with this one drawn and in view */
  showComponent(name: string) {
    this.shownComponent = name
    this.openSettings('components')
  }
  /** The component to bring into view, once */
  takeShownComponent(): string | null {
    const name = this.shownComponent
    this.shownComponent = null
    return name
  }
  closeSettings() {
    this.set({ settingsOpen: false })
  }

  /**
   * Starts work that nothing waits for, like a click. If it fails, the person
   * sees `failure` and the reason, instead of nothing happening.
   */
  attempt(task: () => Promise<unknown>, failure: string) {
    void Promise.resolve()
      .then(task)
      .catch((e: unknown) => this.notify(`${failure} ${e instanceof Error ? e.message : ''}`.trim(), 'error'))
  }

  notify(message: string, kind: Toast['kind'] = 'info', opts: { sticky?: boolean; action?: Toast['action'] } = {}) {
    const id = ++this.toastId
    // Errors and anything with an action stay until dismissed: they may be the only sign something happened.
    // Warnings stay long enough to read.
    const sticky = opts.sticky ?? (kind === 'error' || !!opts.action)
    // The same message again replaces the one showing, so they never pile up
    const others = this.state.toasts.filter((t) => t.message !== message || t.kind !== kind)
    this.set({ toasts: [...others, { id, message, kind, sticky, action: opts.action }].slice(-4) })
    // One that offers Undo stays long enough to reach it
    if (!sticky) setTimeout(() => this.dismissToast(id), kind === 'info' && !opts.action ? 4000 : 8000)
  }
  dismissToast(id: number) {
    this.set({ toasts: this.state.toasts.filter((t) => t.id !== id) })
  }

  setPrefs(patch: Partial<EditorPrefs>) {
    const prefs = { ...this.state.prefs, ...patch }
    this.platform.settings.set('prefs', prefs)
    this.set({ prefs })
  }

  setEditor(editor: Editor | null) {
    this.editor = editor
  }
}

export { StoreContext, useAppState, useExternal, useStore }

