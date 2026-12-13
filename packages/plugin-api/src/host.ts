import type { Editor, Extension } from '@hatch/editor'
import type { Theme } from '@hatch/theme'
import { setFrontmatterField, type FrontmatterValue } from '@hatch/markdown'
import { normalizePath, type Vault } from '@hatch/vault'
import { Registry } from './registry.ts'
import { DataHub, type DataBindings } from './data.ts'
import { CHANNEL_NAME, encodeMessage, decodeMessage, type ChannelTransport } from './live.ts'
import type {
  AgentTool,
  Channel,
  Cleanup,
  Command,
  Disposable,
  HatchPlugin,
  Panel,
  Permission,
  PluginComponent,
  PluginContext,
  PluginLook,
  PluginManifest,
  Peer,
  SettingsTab,
  StatusItem,
  View,
  LocalVaultReader,
  VaultReader,
  VaultWriter,
  WorkspaceApi,
} from './types.ts'

// -- definePlugin: the context type narrows to the permissions you ask for ----------

type Granted<P extends Permission> = Omit<PluginContext, 'vault' | 'vaultWrite' | 'editor' | 'ui' | 'site' | 'live' | 'agent' | 'data' | 'local'> &
  ('vault:read' extends P ? { vault: VaultReader } : {}) &
  ('vault:write' extends P ? { vault: VaultReader; vaultWrite: VaultWriter } : {}) &
  ('editor' extends P ? { editor: NonNullable<PluginContext['editor']> } : {}) &
  ('ui' extends P ? { ui: NonNullable<PluginContext['ui']> } : {}) &
  ('site' extends P ? { site: NonNullable<PluginContext['site']> } : {}) &
  ('live' extends P ? { live: NonNullable<PluginContext['live']> } : {}) &
  ('agent' extends P ? { agent: NonNullable<PluginContext['agent']> } : {}) &
  ('data' extends P ? { data: NonNullable<PluginContext['data']> } : {}) &
  ('local' extends P ? { local: NonNullable<PluginContext['local']> } : {})

/** The options `definePlugin` takes. The same fields as a manifest, plus `activate`. */
export interface PluginDefinition<P extends Permission> {
  /** Unique, kebab-case, e.g. "word-count" */
  id: string
  /** Name shown in Settings and the palette */
  name: string
  /** Version string. Defaults to "0.0.0". */
  version?: string
  /** One line about what the plugin does */
  description?: string
  /** Who made it */
  author?: string
  /** Icon name from the app icon set, or a single emoji */
  icon?: string
  /** What the plugin may touch. Only the APIs for these permissions exist on `ctx`. */
  permissions: readonly P[]
  /** Runs when the plugin is turned on. Register commands, panels and listeners here. */
  activate(ctx: Granted<P>): void | Promise<void>
  /** Runs when the plugin is turned off */
  deactivate?(): void
}

/**
 * Define a plugin. Ask only for what you need: `ctx.ui`, `ctx.vault` and the
 * rest are typed as present exactly when their permission is listed.
 *
 * @example
 * ```ts
 * import { definePlugin } from '@hatch/plugin-api'
 *
 * export default definePlugin({
 *   id: 'hello',
 *   name: 'Hello',
 *   permissions: ['ui'],
 *   activate(ctx) {
 *     ctx.subscriptions.push(
 *       ctx.ui.addCommand({ id: 'hi', title: 'Say hello', run: () => ctx.workspace.notify('Hello') }),
 *     )
 *   },
 * })
 * ```
 *
 * @param def The plugin's identity, permissions and `activate` function
 * @returns A plugin object the host can run
 */
export function definePlugin<const P extends Permission>(def: PluginDefinition<P>): HatchPlugin {
  return {
    manifest: {
      id: def.id,
      name: def.name,
      version: def.version ?? '0.0.0',
      ...(def.description ? { description: def.description } : {}),
      ...(def.author ? { author: def.author } : {}),
      ...(def.icon ? { icon: def.icon } : {}),
      permissions: [...def.permissions],
    },
    activate: (ctx) => def.activate(ctx as unknown as Granted<P>),
    ...(def.deactivate ? { deactivate: def.deactivate } : {}),
  }
}

// -- Observable registries -------------------------------------------------------

/**
 * The vault as a built-in plugin sees it, where queries answer right away instead of as promises.
 * Only for plugins that ship with the app: a community plugin's vault answers across its frame.
 */
export const localVault = (vault: VaultReader): LocalVaultReader => vault as LocalVaultReader

/**
 * Where a plugin may write: any path in the vault except dot folders and files (.git, .obsidian,
 * .hatch, .claude), whose contents other programs run or trust, so a write there would escape the sandbox
 */
function pluginWritable(path: string): boolean {
  return path !== '' && !path.split('/').some((s) => s === '' || s.startsWith('.'))
}

/** The app implements this; the host hands slices of it to plugins. */
export interface HostBindings {
  vault: () => Vault | null
  /** Open a panel by its full id ("plugin:panel") */
  showPanel?: (id: string) => void
  workspace: Omit<WorkspaceApi, 'onActiveNoteChange'>
  activeEditor: () => Editor | null
  settings: { get<T>(key: string, fallback: T): T; set(key: string, value: unknown): void }
  /** Open a place in the main area, such as a plugin view's path (see `viewPath`) */
  openView?: (path: string) => void
  /**
   * Change a note from its current text (an open editor's unsaved text included), one write
   * at a time with the app's own. Without it the host reads and writes the vault, one at a time per note
   */
  edit?: (path: string, change: (text: string | null) => string | null) => Promise<string | null>
  /** Join a live channel by its full key ("<plugin>/<name>"). Without it, channels reach nobody */
  channel?: (key: string) => ChannelTransport
  /** Alerts, this computer's commands and keys (desktop), and reading a plugin's sources again */
  data?: DataBindings
}

/** Where a plugin view lives in `activePath`: "/view:<plugin>:<id>", plus "/<arg>" when there is one */
export const VIEW_PREFIX = '/view:'
/**
 * The path of a plugin view, for `activePath` and links
 *
 * @param pluginId The plugin that added the view
 * @param id The view's id
 * @param arg What the view shows, such as a channel. Optional
 * @returns A path like "/view:chat:channel/general"
 */
export function viewPath(pluginId: string, id: string, arg = ''): string {
  return `${VIEW_PREFIX}${pluginId}:${id}${arg ? `/${arg}` : ''}`
}
/**
 * Read a plugin view's path back
 *
 * @param path A path from `viewPath`
 * @returns The plugin, view and arg, or null when it isn't a view path
 */
export function parseViewPath(path: string | null | undefined): { pluginId: string; id: string; arg: string } | null {
  if (!path?.startsWith(VIEW_PREFIX)) return null
  const m = /^([a-z0-9][a-z0-9-]{0,63}):([a-z0-9][a-z0-9-]{0,63})(?:\/([\s\S]*))?$/.exec(path.slice(VIEW_PREFIX.length))
  return m ? { pluginId: m[1]!, id: m[2]!, arg: m[3] ?? '' } : null
}

/** Channels one plugin may have open */
const LIVE_CHANNELS = 10
/** Live sends a second and the burst allowed, for one plugin and for all of them (the server allows 120 a second per connection) */
const LIVE_RATE = [20, 40] as const
const LIVE_RATE_ALL = [50, 100] as const

/** Names agent tools may have: lowercase letters, numbers and underscores */
const TOOL_NAME = /^[a-z][a-z0-9_]{0,47}$/

/** What the Settings screen shows about one plugin. */
export interface PluginState {
  /** The plugin's manifest */
  manifest: PluginManifest
  /** Is it turned on? */
  enabled: boolean
  /** Why it failed to start, or null */
  error: string | null
  /** Turned on before, but its code or permissions changed since: ask again */
  needsReview?: boolean
}

const toDisposable = (c: Cleanup): Disposable => (typeof c === 'function' ? { dispose: c } : c)

/**
 * Runs plugins. It builds each plugin's `ctx` from its permissions, keeps the registries
 * the app reads (commands, panels, status items, settings tabs, themes, extensions),
 * and cleans up everything a plugin added when it is turned off.
 */
export class PluginHost {
  readonly commands = new Registry<Command>()
  readonly panels = new Registry<Panel>()
  readonly statusItems = new Registry<StatusItem>()
  readonly settingsTabs = new Registry<SettingsTab>()
  readonly themes = new Registry<Theme>()
  readonly extensions = new Registry<Extension & { id: string }>()
  /** Components and site looks from plugins with the `site` permission */
  readonly components = new Registry<PluginComponent & { id: string }>()
  readonly looks = new Registry<PluginLook>()
  /** Screens in the main area */
  readonly views = new Registry<View>()
  /** Tools the AI chat can call, by "<plugin>__<name>" in `id` */
  readonly agentTools = new Registry<AgentTool & { id: string }>()
  /** Lines plugins add to what the chat is told */
  readonly instructions = new Registry<{ id: string; text: string }>()
  /** Sources and actions from plugins with the `data` permission. The app reads sources with `data.read` */
  readonly data: DataHub
  /** Live sends left for each plugin and for all of them, so no plugin can flood the connection notes share */
  private liveBudget = new Map<string, { tokens: number; at: number }>()
  /** Channels each plugin has open */
  private liveOpen = new Map<string, number>()
  /** Writes to a note waiting their turn, when the app doesn't bring its own `edit` */
  private editing = new Map<string, Promise<unknown>>()

  private plugins = new Map<string, HatchPlugin>()
  private active = new Map<string, { ctx: PluginContext }>()
  private errors = new Map<string, string>()
  private noteListeners = new Set<(p: string | null) => void>()
  private editorListeners = new Set<(e: Editor) => void>()
  private listeners = new Set<() => void>()
  private states: PluginState[] = []

  /** Community plugin choices are remembered per vault */
  private scope = 'default'

  constructor(private b: HostBindings) {
    this.data = new DataHub(b.data ?? {}, (id) => {
      const p = this.plugins.get(id)
      return { name: p?.manifest.name ?? id, installed: !!p && !this.held.has(id) }
    })
  }

  setScope(scope: string) {
    this.scope = scope
  }
  /**
   * Turn these community plugins on in this vault if nobody has chosen any
   * there yet (a showcase build). Call before `start`
   *
   * @param ids Plugin ids
   */
  preset(ids: string[]) {
    if (ids.length && this.b.settings.get<string[] | null>(this.enabledKey(), null) === null) this.b.settings.set(this.enabledKey(), ids)
  }
  private enabledKey() {
    return `plugins:enabled:${this.scope}`
  }
  /** id -> fingerprint of the code and permissions the user agreed to */
  private consentKey() {
    return `plugins:consent:${this.scope}`
  }
  private consented(p: HatchPlugin) {
    const fp = p.manifest.fingerprint
    // Registered in code by the app (no files on disk): the enabled list is enough
    if (!fp) return true
    return this.b.settings.get<Record<string, string>>(this.consentKey(), {})[p.manifest.id] === fp
  }
  private review = new Set<string>()
  /** Built-in plugins held off by the app (a feature turned off in Settings, Features) */
  private held = new Set<string>()

  /**
   * Hold built-in plugins off whatever their own switch says, and let go of the rest. A plugin
   * let go starts again if its own switch is on. Held plugins leave the list Settings shows
   */
  async hold(ids: Iterable<string>) {
    const next = new Set(ids)
    const before = this.held
    this.held = next
    for (const id of next) if (!before.has(id) && this.plugins.get(id)?.manifest.builtin) this.deactivate(id)
    if (!this.started) return this.changed()
    const disabled = new Set(this.b.settings.get<string[]>('plugins:disabled', []))
    for (const id of before) {
      const p = this.plugins.get(id)
      // `this.held`, not `next`: a later call may have held it again while an earlier one started
      if (this.held.has(id) || !p?.manifest.builtin || disabled.has(id)) continue
      await this.activate(p)
      if (this.held.has(id)) this.deactivate(id)
    }
    this.changed()
  }
  isHeld = (id: string) => this.held.has(id)
  private started = false

  /** Turn off and forget every community plugin (used when switching vaults). */
  async unloadCommunity() {
    for (const [id, p] of [...this.plugins]) {
      if (p.manifest.builtin) continue
      this.deactivate(id)
      this.plugins.delete(id)
    }
    this.changed()
  }

  // -- lifecycle -----------------------------------------------------------------

  register(plugin: HatchPlugin) {
    const existing = this.plugins.get(plugin.manifest.id)
    // A vault plugin can never replace a built-in one
    if (existing?.manifest.builtin && !plugin.manifest.builtin) {
      console.warn(`[hatch] ignored a vault plugin named "${plugin.manifest.id}": that name belongs to a built-in plugin`)
      return
    }
    this.plugins.set(plugin.manifest.id, plugin)
    this.changed()
  }

  /** Enable plugins the user turned on, plus built-ins that were not turned off. */
  async start() {
    const disabled = new Set(this.b.settings.get<string[]>('plugins:disabled', []))
    const enabled = new Set(this.b.settings.get<string[]>(this.enabledKey(), []))
    this.review.clear()
    this.started = true
    for (const p of this.plugins.values()) {
      const wanted = p.manifest.builtin ? !disabled.has(p.manifest.id) && !this.held.has(p.manifest.id) : enabled.has(p.manifest.id)
      if (!wanted) continue
      if (!p.manifest.builtin && !this.consented(p)) {
        // Changed on disk (sync, git, another app) since the user said yes
        this.review.add(p.manifest.id)
        continue
      }
      // Community plugins start in the background so a slow one can't hold up the vault
      if (p.manifest.builtin) await this.activate(p)
      else void this.activate(p)
    }
    this.changed()
  }

  async setEnabled(id: string, on: boolean) {
    const p = this.plugins.get(id)
    if (!p) return
    const key = p.manifest.builtin ? 'plugins:disabled' : this.enabledKey()
    const list = new Set(this.b.settings.get<string[]>(key, []))
    if (p.manifest.builtin ? !on : on) list.add(id)
    else list.delete(id)
    this.b.settings.set(key, [...list])
    if (on && this.held.has(id)) return this.changed()
    if (!p.manifest.builtin) {
      const consent = { ...this.b.settings.get<Record<string, string>>(this.consentKey(), {}) }
      if (on && p.manifest.fingerprint) consent[id] = p.manifest.fingerprint
      else delete consent[id]
      this.b.settings.set(this.consentKey(), consent)
      this.review.delete(id)
    }
    if (on) await this.activate(p)
    else this.deactivate(id)
  }

  private async activate(p: HatchPlugin) {
    if (this.active.has(p.manifest.id)) return
    const ctx = this.contextFor(p.manifest)
    this.active.set(p.manifest.id, { ctx })
    try {
      await p.activate(ctx)
      this.errors.delete(p.manifest.id)
    } catch (e) {
      this.errors.set(p.manifest.id, e instanceof Error ? e.message : String(e))
      this.deactivate(p.manifest.id)
      console.error(`[hatch] plugin ${p.manifest.id} failed to start`, e)
    }
    this.changed()
  }

  private deactivate(id: string) {
    const a = this.active.get(id)
    if (!a) return
    try {
      this.plugins.get(id)?.deactivate?.()
    } catch (e) {
      console.error(e)
    }
    for (const s of a.ctx.subscriptions.splice(0)) {
      try {
        toDisposable(s).dispose()
      } catch (e) {
        console.error(e)
      }
    }
    this.active.delete(id)
    this.changed()
  }

  isEnabled = (id: string) => this.active.has(id)

  list = (): PluginState[] => this.states
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  private changed() {
    this.states = [...this.plugins.values()]
      .filter((p) => !this.held.has(p.manifest.id))
      .map((p) => ({
        manifest: p.manifest,
        enabled: this.active.has(p.manifest.id),
        error: this.errors.get(p.manifest.id) ?? null,
        needsReview: this.review.has(p.manifest.id),
      }))
    for (const fn of this.listeners) fn()
  }

  // -- app -> plugins -------------------------------------------------------------

  emitActiveNote(path: string | null) {
    for (const fn of this.noteListeners) fn(path)
  }
  /** App-side subscription to editor changes (same stream plugins get). */
  onEditorChange(fn: (e: Editor) => void): () => void {
    this.editorListeners.add(fn)
    return () => this.editorListeners.delete(fn)
  }
  emitEditorChange(editor: Editor) {
    for (const fn of this.editorListeners) fn(editor)
  }

  /** Run a command by id; returns false when not found. */
  run(id: string): boolean {
    const cmd = this.commands.all().find((c) => c.id === id || `${c.pluginId}:${c.id}` === id)
    if (!cmd) return false
    void cmd.run()
    return true
  }

  /** Change a note one write at a time, through the app when it can (an open editor's text included) */
  private edit(path: string, change: (text: string | null) => string | null): Promise<string | null> {
    if (!pluginWritable(path)) return Promise.reject(new Error(`Plugins can't write "${path}"`))
    if (this.b.edit) return this.b.edit(path, change)
    const v = this.b.vault()
    if (!v) return Promise.reject(new Error('No vault is open'))
    const run = async () => {
      // Missing is null. Any other failure to read stops here, so an append never replaces a note it couldn't read
      const cur = (await v.fs.exists(path)) ? await v.read(path) : null
      const next = change(cur)
      if (next === null || next === cur) return cur
      await v.write(path, next)
      return next
    }
    const prev = this.editing.get(path) ?? Promise.resolve()
    const p = prev.then(run, run)
    this.editing.set(path, p)
    void p.finally(() => this.editing.get(path) === p && this.editing.delete(path)).catch(() => {})
    return p
  }

  /** A plugin's live channel: its own namespace, JSON in and out, gone when the plugin is turned off */
  private channel(pluginId: string, name: string, track: (d: Disposable) => Disposable): Channel {
    if (!CHANNEL_NAME.test(String(name))) throw new Error(`Channel names are letters, numbers, dashes, dots and slashes (up to 100), not "${String(name)}"`)
    if ((this.liveOpen.get(pluginId) ?? 0) >= LIVE_CHANNELS) throw new Error(`A plugin can have ${LIVE_CHANNELS} channels open at most`)
    this.liveOpen.set(pluginId, (this.liveOpen.get(pluginId) ?? 0) + 1)
    const t: ChannelTransport | null = this.b.channel?.(`${pluginId}/${name}`) ?? null
    const self: Peer = { id: 'self', name: 'You', self: true }
    let closed = false
    const ch: Channel = {
      send: (data) => {
        if (closed || !t || !this.spend(pluginId) || !this.spend('')) return
        const text = encodeMessage(data)
        if (text) t.send(text)
      },
      on: (fn) => {
        const off = t?.onMessage((raw, from) => {
          const data = decodeMessage(raw)
          if (data !== undefined) fn(data, from)
        })
        return { dispose: () => off?.() }
      },
      peers: () => t?.peers() ?? [self],
      onPeers: (fn) => {
        const off = t?.onPeers(fn)
        return { dispose: () => off?.() }
      },
      dispose: () => {
        if (closed) return
        closed = true
        this.liveOpen.set(pluginId, (this.liveOpen.get(pluginId) ?? 1) - 1)
        t?.close()
      },
    }
    track({ dispose: () => ch.dispose() })
    return ch
  }

  /** Take one live send from a bucket ('' is everyone's). False when it's empty: the message is dropped */
  private spend(who: string): boolean {
    const [rate, burst] = who ? LIVE_RATE : LIVE_RATE_ALL
    const now = Date.now()
    const b = this.liveBudget.get(who) ?? { tokens: burst, at: now }
    b.tokens = Math.min(burst, b.tokens + ((now - b.at) / 1000) * rate)
    b.at = now
    this.liveBudget.set(who, b)
    if (b.tokens < 1) return false
    b.tokens--
    return true
  }

  // -- building a plugin's context ----------------------------------------------------

  private contextFor(m: PluginManifest): PluginContext {
    const perms = new Set(m.permissions)
    const subs: Cleanup[] = []
    const track = (d: Disposable) => {
      subs.push(d)
      return d
    }
    const need = (p: Permission) => {
      if (!perms.has(p)) throw new Error(`Plugin "${m.id}" needs the "${p}" permission`)
    }
    const vault = () => {
      const v = this.b.vault()
      if (!v) throw new Error('No vault is open')
      return v
    }

    const reader: VaultReader = {
      get name() {
        return vault().name
      },
      notes: () => vault().allNotes(),
      get: (p) => vault().get(p),
      read: (p) => vault().read(p),
      search: (q, l) => vault().search(q, l),
      backlinks: (p) => vault().backlinks(p),
      resolveLink: (t, f) => vault().resolveLink(t, f),
      findPath: (p) => vault().findPath(p),
      attachments: (p) => vault().attachmentsFor(p),
      readBinary: (p) => vault().readBinary(p),
      tags: () => vault().tags(),
      tree: () => vault().tree(),
      on: (fn) => track({ dispose: vault().on(fn) }),
    }
    const writer: VaultWriter = Object.assign(Object.create(reader) as VaultReader, {
      write: async (p: string, t: string) => {
        need('vault:write')
        const path = normalizePath(String(p))
        if (!pluginWritable(path)) throw new Error(`Plugins can't write "${path}"`)
        await vault().write(path, String(t))
      },
      create: async (folder: string, title: string, body?: string) => {
        need('vault:write')
        const dir = normalizePath(String(folder ?? ''))
        if (dir && !pluginWritable(dir)) throw new Error(`Plugins can't write in "${dir}"`)
        // A title can't make a dot file either: leading dots go
        const name = String(title ?? 'Untitled').replace(/^[\s.]+/, '') || 'Untitled'
        return (await vault().create(dir, name, body === undefined ? undefined : String(body))).path
      },
      append: async (p: string, text: string) => {
        need('vault:write')
        await this.edit(normalizePath(String(p)), (cur) => (cur ?? '') + String(text))
      },
      update: async (p: string, change: (text: string | null) => string | null) => {
        need('vault:write')
        return this.edit(normalizePath(String(p)), change)
      },
      setProperties: async (p: string, properties: Record<string, FrontmatterValue | undefined>) => {
        need('vault:write')
        const path = normalizePath(String(p))
        if (!/\.md$/i.test(path)) throw new Error(`Only notes have properties, and "${path}" isn't one`)
        const after = await this.edit(path, (cur) => (cur === null ? null : withProperties(cur, properties)))
        if (after === null) throw new Error(`There's no note at "${path}"`)
        return after
      },
      removeAttachment: async (p: string) => {
        need('vault:write')
        const v = vault()
        const path = v.findPath(normalizePath(String(p)))
        // Only an existing file that isn't a note, and not in config folders
        if (!path || /\.md$/i.test(path) || !pluginWritable(path) || v.get(path)) throw new Error('Plugins can only delete attachments')
        if (!(await v.fs.list()).some((e) => e.path === path && e.kind === 'file')) throw new Error('Plugins can only delete attachments')
        await v.remove(path)
      },
    })

    const ctx: PluginContext = {
      manifest: m,
      subscriptions: subs,
      settings: {
        get: (k, f) => this.b.settings.get(`plugin:${m.id}:${k}`, f),
        set: (k, v) => this.b.settings.set(`plugin:${m.id}:${k}`, v),
      },
      workspace: {
        ...this.b.workspace,
        // Only what the vault shows: a dot file (.git/config, .claude/settings.json) opened as a note would hand its
        // text to a plugin with just the editor, and let it write there through the editor's saves
        openNote: (path) => {
          const v = this.b.vault()
          const clean = normalizePath(String(path))
          if (v && pluginWritable(clean) && v.has(clean)) this.b.workspace.openNote(clean)
        },
        // The same for links: one that leads to a dot file goes nowhere (a new note is never made in one either)
        openLink: async (target) => {
          const v = this.b.vault()
          const to = v?.resolveLink(String(target), this.b.workspace.activeNote() ?? undefined)
          if (to ? !pluginWritable(to) : !pluginWritable(normalizePath(String(target).split('#')[0]!))) return
          return this.b.workspace.openLink(String(target))
        },
        onActiveNoteChange: (fn) => {
          this.noteListeners.add(fn)
          return track({ dispose: () => this.noteListeners.delete(fn) })
        },
      },
    }
    if (perms.has('vault:read') || perms.has('vault:write')) ctx.vault = reader
    if (perms.has('vault:write')) ctx.vaultWrite = writer
    if (perms.has('editor')) {
      ctx.editor = {
        registerExtension: (ext) => track(this.extensions.add(m.id, { ...ext, id: ext.name })),
        active: () => this.b.activeEditor(),
        onChange: (fn) => {
          this.editorListeners.add(fn)
          return track({ dispose: () => this.editorListeners.delete(fn) })
        },
      }
    }
    if (perms.has('ui')) {
      ctx.ui = {
        addCommand: (c) => {
          // Community plugins can't take a key another command already uses
          const taken = !m.builtin && !!c.hotkey && this.commands.all().some((x) => x.hotkey?.toLowerCase() === c.hotkey!.toLowerCase())
          return track(this.commands.add(m.id, taken ? { ...c, hotkey: undefined } : c))
        },
        addPanel: (p) => track(this.panels.add(m.id, p)),
        showPanel: (id) => this.b.showPanel?.(`${m.id}:${id}`),
        addStatusItem: (s) => track(this.statusItems.add(m.id, s)),
        addSettingsTab: (t) => track(this.settingsTabs.add(m.id, t)),
        addTheme: (t) => track(this.themes.add(m.id, t)),
        addView: (v) => {
          if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(v.id)) throw new Error(`View ids are lowercase letters, numbers and dashes, not "${v.id}"`)
          return track(this.views.add(m.id, v))
        },
        openView: (id, arg) => this.b.openView?.(viewPath(m.id, id, arg ?? '')),
      }
    }
    if (perms.has('live')) {
      ctx.live = { channel: (name) => this.channel(m.id, name, track) }
    }
    if (perms.has('agent')) {
      ctx.agent = {
        addTool: (t) => {
          if (!TOOL_NAME.test(t.name)) throw new Error(`Tool names are lowercase letters, numbers and underscores, not "${t.name}"`)
          const id = `${m.id.replace(/-/g, '_')}__${t.name}`
          // Models take tool names of 64 characters at most, and two plugins must never share one
          if (id.length > 64) throw new Error(`The tool name "${id}" is longer than 64 characters`)
          if (this.agentTools.all().some((x) => x.id === id && !(x.pluginId === m.id && x.name === t.name))) throw new Error(`Another plugin already has a tool named "${id}"`)
          return track(this.agentTools.add(m.id, { ...t, id }))
        },
        addInstructions: (text) => track(this.instructions.add(m.id, { id: String(this.instructions.version), text: String(text).slice(0, 2000) })),
      }
    }
    if (perms.has('data')) ctx.data = this.data.contextFor(m, track)
    // Built-in plugins have no manifest on disk for the desktop to check, so this computer is for vault plugins only
    if (perms.has('local') && !m.builtin) ctx.local = this.data.localFor(m)
    if (perms.has('site')) {
      ctx.site = {
        addComponent: (c) => track(this.components.add(m.id, { ...c, id: c.name })),
        addLook: (l) => track(this.looks.add(m.id, l)),
      }
    }
    return ctx
  }
}

/** A note's text with these properties set (undefined removes one), every other line kept as written */
function withProperties(text: string, properties: Record<string, FrontmatterValue | undefined>): string {
  const m = /^---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(text)
  let fm: string | null = m ? m[0] : null
  for (const [key, value] of Object.entries(properties ?? {})) {
    if (!key.trim() || /[\r\n:]/.test(key)) throw new Error(`"${key}" can't be a property name`)
    fm = setFrontmatterField(fm, key, value)
  }
  const body = m ? text.slice(m[0].length) : text
  return fm === null ? body : fm.endsWith('\n') ? fm + body : `${fm}\n${body}`
}
