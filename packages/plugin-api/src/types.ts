import type { Editor, Extension } from '@hatch/editor'
import type { Theme } from '@hatch/theme'
import type { FrontmatterValue } from '@hatch/markdown'
import type { NoteMeta, SearchHit, TreeNode, VaultEvent } from '@hatch/vault'

/** What a plugin may touch. Anything not granted is missing from its context. */
export type Permission = 'vault:read' | 'vault:write' | 'editor' | 'ui' | 'network' | 'site' | 'live' | 'agent' | 'data' | 'local'

/** Describes a plugin: who it is and what it is allowed to touch. Community plugins ship it as `manifest.json`. */
export interface PluginManifest {
  /** Unique, kebab-case, e.g. "daily-notes" */
  id: string
  /** Name shown in Settings and the palette */
  name: string
  /** Version string, for example "1.2.0" */
  version: string
  /** One line about what the plugin does, shown in Settings */
  description?: string
  /** Who made it */
  author?: string
  /** Everything the plugin may touch. The user sees this list before turning the plugin on. */
  permissions: Permission[]
  /** Icon name from the app set, or an emoji, shown in Settings */
  icon?: string
  /** The plugin API it was written for (1 if left out). A plugin for a newer API than the app's doesn't load. */
  api?: number
  /** Built-ins ship with the app and are trusted */
  builtin?: boolean
  /** Community plugins: hash of main.js and the permissions. Consent is tied to it. */
  fingerprint?: string
  /** With the `local` permission: the commands it may run and the keys it may use, on the desktop only. See `LocalApi` */
  local?: PluginLocal
}

/**
 * A command a plugin may run on this computer, written out in its manifest. Nothing is run
 * through a shell: `run` is the program and its arguments, as they are. `{name}` fills one
 * whole argument from what the plugin passes, checked against its type in `args`.
 *
 * @example
 * ```json
 * { "run": ["ssh", "-o", "BatchMode=yes", "--", "{host}", "uptime"], "args": { "host": "host" } }
 * ```
 */
export interface LocalCommand {
  /** The program (a name found on PATH, or a full path) and its arguments. The program can't be a placeholder */
  run: string[]
  /** The type of each `{name}` in `run`: host (a host name, or user@host), number (digits) or word (letters, digits, dots, dashes, underscores). None may start with a dash */
  args?: Record<string, 'host' | 'number' | 'word'>
  /** One line about what it does, shown when the person approves it */
  description?: string
}

/** A key a plugin may use, written in its manifest. The person types it in Settings, Plugins. The plugin never sees it */
export interface LocalSecret {
  /** What it is, like "GitHub token with read access to Actions" */
  label: string
  /** The only hosts it is sent to, written out (no wildcards, ports or addresses), like ["api.github.com"] */
  hosts: string[]
  /** The methods it may be sent with. Default: GET only */
  methods?: string[]
  /** Paths it may be sent to start with one of these, like ["/repos/"]. Default: any path on its hosts */
  paths?: string[]
}

/** The `local` field of a manifest */
export interface PluginLocal {
  commands?: Record<string, LocalCommand>
  secrets?: Record<string, LocalSecret>
}

/** Something you can undo later. Every `add*` and `register*` call returns one. */
export interface Disposable {
  /** Remove whatever was added. Safe to call more than once. */
  dispose(): void
}
/** A `Disposable` or a plain function that undoes something. Push these onto `ctx.subscriptions`. */
export type Cleanup = Disposable | (() => void)

/**
 * A palette command, with an optional hotkey.
 *
 * @example
 * ```ts
 * ctx.ui.addCommand({
 *   id: 'say-hello',
 *   title: 'Say hello',
 *   hotkey: 'Mod-Shift-h',
 *   run: () => ctx.workspace.notify('Hello'),
 * })
 * ```
 */
export interface Command {
  /** Unique within your plugin */
  id: string
  /** Text shown in the palette */
  title: string
  /** Icon name from the app icon set, or a single emoji */
  icon?: string
  /** e.g. "Mod-Shift-d". Mod is Cmd on Mac, Ctrl elsewhere. */
  hotkey?: string
  /** Hide from the palette when this returns false */
  when?: () => boolean
  /** Does the work. May be async. */
  run(): void | Promise<void>
}

/**
 * A view in the side panel. Open it with `ctx.ui.showPanel`.
 *
 * @example
 * ```ts
 * ctx.ui.addPanel({
 *   id: 'word-count',
 *   title: 'Word count',
 *   render(el) {
 *     el.textContent = 'Hello from a panel'
 *     return () => { el.textContent = '' }
 *   },
 * })
 * ```
 */
export interface Panel {
  /** Unique within your plugin */
  id: string
  /** Title shown on the panel tab */
  title: string
  /** Icon name from the app icon set, or a single emoji */
  icon?: string
  /** The shortcut of a command that opens this panel ("Mod-Shift-g"), shown in its tab's tooltip. Register the command too: this only shows it */
  hotkey?: string
  /** Hide the panel's tab when this returns false, such as a panel that only means something for some notes. Asked again whenever the app changes */
  when?: () => boolean
  /** Draw into the given element. Optionally return a function that cleans up when the panel closes. */
  render(el: HTMLElement): void | (() => void)
}

/** A small piece of text in the status bar, such as a word count. */
export interface StatusItem {
  /** Unique within your plugin */
  id: string
  /** Lower comes first */
  priority?: number
  /** Called on note open, edits and vault changes. Return an empty string to hide the item. */
  text(): string
  /** Tooltip shown on hover */
  title?: string
  /** Runs when the person clicks the item */
  onClick?(): void
}

/** A page in Settings that belongs to your plugin. */
export interface SettingsTab {
  /** Unique within your plugin */
  id: string
  /** Name of the tab in the Settings list */
  title: string
  /** Draw into the given element. Optionally return a function that cleans up when the tab closes. */
  render(el: HTMLElement): void | (() => void)
}

/** What a view's `render` gets besides its element. */
export interface ViewProps {
  /** The text after the view's id in its address, such as a channel or folder. Empty when there is none */
  arg: string
}

/**
 * A screen of your own in the main area, like a board or a chat. It gets an address
 * (`/view/<plugin>/<id>/<arg>`), so Back, Forward and copied links work. Open it with
 * `ctx.ui.openView`.
 *
 * @example
 * ```ts
 * ctx.ui.addView({
 *   id: 'board',
 *   title: 'Tasks',
 *   render(el, { arg }) {
 *     el.textContent = `Tasks in ${arg || 'the whole vault'}`
 *     return () => { el.textContent = '' }
 *   },
 * })
 * ctx.ui.openView('board', 'Projects')
 * ```
 */
export interface View {
  /** Unique within your plugin, lowercase with dashes */
  id: string
  /** Shown in the window title and the palette */
  title: string
  /** Icon name from the app icon set, or a single emoji */
  icon?: string
  /** Draw into the given element. Called again when `arg` changes. Optionally return a function that cleans up */
  render(el: HTMLElement, props: ViewProps): void | (() => void)
}

/**
 * A value, or a promise of one. Community plugins run in their own frame and get every answer
 * from the app as a promise, so `await` these. Built-in plugins get the value right away
 * (see `LocalVaultReader`).
 */
export type Awaitable<T> = T | Promise<T>

/** Read access to the vault. Queries that ask the app answer as `Awaitable`: `await` them. */
export interface VaultReader {
  /** Name of the open vault */
  name: string
  /**
   * Every note in the vault, with its properties already read: `path`, `name` (file name without
   * `.md`), `title`, `folder`, `frontmatter` (the properties, such as `{ status: 'done', value: 12000 }`),
   * `tags`, `headings`, `links`, `embeds`, `mtime` and `size`. In a community plugin `text` is left
   * out: read the Markdown with `read(path)`.
   *
   * @example
   * ```ts
   * const open = ctx.vault.notes().filter((n) => n.folder === 'Tasks' && n.frontmatter.status !== 'done')
   * ```
   */
  notes(): NoteMeta[]
  /** One note, the same shape as in `notes()`, or undefined if the path is not a note */
  get(path: string): NoteMeta | undefined
  /** The Markdown text of a note, properties included */
  read(path: string): Promise<string>
  /** Full text search over notes, best matches first */
  search(query: string, limit?: number): Awaitable<SearchHit[]>
  /** Notes that link to this one, with how many links each has */
  backlinks(path: string): Awaitable<{ note: NoteMeta; count: number }[]>
  /** Path of the note a wikilink target points at, or null. `from` is the note the link is written in. */
  resolveLink(target: string, from?: string): Awaitable<string | null>
  /** The existing file at this path, matching case-insensitively like macOS and Windows */
  findPath(path: string): Awaitable<string | null>
  /** Files that belong to a note: its .assets folder plus anything it embeds */
  attachments(notePath: string): Awaitable<string[]>
  /** The raw bytes of a file, such as an image */
  readBinary(path: string): Promise<Uint8Array>
  /** Every tag in the vault with the number of notes using it */
  tags(): Awaitable<Map<string, number>>
  /** The folder tree, for building pickers */
  tree(): Awaitable<TreeNode[]>
  /**
   * Listen for notes being created, changed, renamed or deleted, by anyone: the person, sync,
   * an agent or your own writes. `notes()` is already up to date when `fn` runs, so a view can
   * just draw again.
   *
   * @example
   * ```ts
   * ctx.subscriptions.push(ctx.vault.on((e) => { if ('path' in e && e.path.startsWith('People/')) draw() }))
   * ```
   */
  on(fn: (e: VaultEvent) => void): Disposable
}

/**
 * The vault as a built-in plugin sees it: it runs in the app, so queries answer right away.
 * Get it with `localVault(ctx.vault)`. Community plugins never get one.
 */
export interface LocalVaultReader extends VaultReader {
  search(query: string, limit?: number): SearchHit[]
  backlinks(path: string): { note: NoteMeta; count: number }[]
  resolveLink(target: string, from?: string): string | null
  findPath(path: string): string | null
  attachments(notePath: string): string[]
  tags(): Map<string, number>
  tree(): TreeNode[]
}

/** Read and write access to the vault. Needs the `vault:write` permission. */
export interface VaultWriter extends VaultReader {
  /** Replace the contents of a file, creating it if needed */
  write(path: string, text: string): Promise<void>
  /** Delete a file that is not a note (attachments). Notes are deleted by the user. */
  removeAttachment(path: string): Promise<void>
  /** Make a new note in a folder and return its path. The title is made unique if needed. */
  create(folder: string, title: string, body?: string): Promise<string>
  /**
   * Add text to the end of a note, creating it if needed. Safe when others write at the
   * same moment: writes from plugins and the chat go one at a time, and an open editor's
   * unsaved text is kept.
   *
   * @example
   * ```ts
   * await ctx.vaultWrite.append('Log.md', '\n- Shipped the board\n')
   * ```
   */
  append(path: string, text: string): Promise<void>
  /**
   * Change a note from what it says right now. `change` gets its current text (null when
   * it doesn't exist) and returns the new text, or null to leave it alone. Runs one at a
   * time with other writes, so nothing in between is lost. Resolves to the note's text after.
   *
   * @example
   * ```ts
   * await ctx.vaultWrite.update('Tasks/CAB-3.md', (text) => text?.replace('status: todo', 'status: done') ?? null)
   * ```
   */
  update(path: string, change: (text: string | null) => string | null): Promise<string | null>
  /**
   * Change a note's properties, safely: only the lines of the properties you name change, and
   * every other property, comment and line of text stays exactly as written. `undefined` removes
   * one. Throws when the note doesn't exist, or when a property is written in a way that can't be
   * changed line by line (the error says which). Resolves to the note's text after.
   *
   * @example
   * ```ts
   * await ctx.vaultWrite.setProperties('People/Maya Chen.md', { stage: 'won', next_step: undefined })
   * ```
   */
  setProperties(path: string, properties: Record<string, FrontmatterValue | undefined>): Promise<string>
}

/** Things every plugin can do with the app window, no permission needed. */
export interface WorkspaceApi {
  /** Path of the note that is open, or null */
  activeNote(): string | null
  /** Open a note in the editor */
  openNote(path: string): void
  /** Follow a wikilink target, creating the note if needed */
  openLink(target: string): Promise<void>
  /** Say which heading of the open note is showing (its id, as in a published site's links), or null for none. It goes in the address, so a copied link lands there. Does not scroll. */
  setHeading(id: string | null): void
  /** Called when the person opens a different note */
  onActiveNoteChange(fn: (path: string | null) => void): Disposable
  /** Open the search palette with a query */
  search(query: string): void
  /** Show a short message to the person */
  notify(message: string, opts?: { kind?: 'info' | 'error' }): void
}

/**
 * Access to the rich text editor. Needs the `editor` permission.
 *
 * @example
 * ```ts
 * import { defineExtension } from '@hatch/editor'
 *
 * ctx.editor.registerExtension(defineExtension({
 *   name: 'shout',
 *   commands: () => ({ shout: () => (state, dispatch) => { dispatch?.(state.tr.insertText('!')); return true } }),
 * }))
 * ```
 */
export interface EditorApi {
  /** Add an editor extension. Extensions are added to the schema the next time an editor is created. */
  registerExtension(ext: Extension): Disposable
  /** The editor showing the active note, if any */
  active(): Editor | null
  /** Called after every edit in the active editor */
  onChange(fn: (editor: Editor) => void): Disposable
}

/** Ways to add to the app's interface. Needs the `ui` permission. */
export interface UiApi {
  /** Add a command to the palette */
  addCommand(cmd: Command): Disposable
  /** Add a panel the person can open in the side panel */
  addPanel(panel: Panel): Disposable
  /** Open one of this plugin's panels in the side panel */
  showPanel(id: string): void
  /** Add text to the status bar */
  addStatusItem(item: StatusItem): Disposable
  /** Add a page to Settings */
  addSettingsTab(tab: SettingsTab): Disposable
  /** Make a color theme available in Appearance settings */
  addTheme(theme: Theme): Disposable
  /** Add a screen of your own to the main area */
  addView(view: View): Disposable
  /** Open one of this plugin's views. `arg` goes in its address and reaches `render` */
  openView(id: string, arg?: string): void
}

/** JSON-friendly data: what live channels carry and agent tools take */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

/** Someone in a live channel: a device, named after its person. */
export interface Peer {
  /** Different for each device, stable while it stays connected */
  id: string
  /** The person's name and device, like "Alex · Mac" */
  name: string
  /** True for this device */
  self: boolean
}

/**
 * A live channel: small messages to everyone else who has the same channel open, as they
 * happen. Nothing is stored, so keep the record in the vault and use the channel to say
 * what changed (or for things not worth keeping, like who is typing).
 */
export interface Channel {
  /** Send a JSON value (16 KB at most) to everyone else in the channel. Never comes back to you */
  send(data: Json): void
  /** Called with each message from someone else */
  on(fn: (data: Json, from: Peer) => void): Disposable
  /** Who has the channel open, this device included. Only you, when the vault doesn't sync */
  peers(): Peer[]
  /** Called when someone joins or leaves */
  onPeers(fn: (peers: Peer[]) => void): Disposable
  /** Leave the channel. Also happens when the plugin is turned off */
  dispose(): void
}

/**
 * Live updates between devices and people. Needs the `live` permission.
 *
 * On a vault that syncs, messages go through the Hatch server (sealed with the vault's
 * key when it's end-to-end encrypted). Otherwise they reach other windows on this device.
 *
 * @example
 * ```ts
 * const room = ctx.live.channel('general')
 * room.on((data, from) => console.log(from.name, data))
 * room.send({ typing: true })
 * ```
 */
export interface LiveApi {
  /** Join a channel by name (letters, numbers, dashes, dots, slashes, up to 100). Channels are your plugin's own */
  channel(name: string): Channel
}

/**
 * Something the AI chat can do through your plugin.
 *
 * @example
 * ```ts
 * ctx.agent.addTool({
 *   name: 'post_message',
 *   description: 'Post a message to a chat channel',
 *   parameters: { type: 'object', properties: { channel: { type: 'string' }, text: { type: 'string' } }, required: ['channel', 'text'] },
 *   run: async (input) => `Posted to ${input.channel}`,
 * })
 * ```
 */
export interface AgentTool {
  /** Lowercase with underscores, like "post_message". The chat sees it as "<plugin id>__<name>" */
  name: string
  /** What it does and when to use it, for the model */
  description: string
  /** JSON Schema of the input, an object */
  parameters: { type: 'object'; properties: Record<string, Json>; required?: string[] }
  /** Does the work. Return text (or JSON) for the model. Throw to report a problem */
  run(input: Record<string, Json>): Json | Promise<Json>
}

/** Teach the AI chat about your plugin. Needs the `agent` permission. */
export interface AgentApi {
  /** Add a tool the chat can call */
  addTool(tool: AgentTool): Disposable
  /** Add a few lines to what the chat is told, such as where your plugin keeps its notes (2,000 characters at most) */
  addInstructions(text: string): Disposable
}

/**
 * A component a plugin brings: the same YAML as a file in `.hatch/components/`, checked the
 * same way. It works in notes, slots and published sites. A vault's own component of the
 * same name wins.
 *
 * @example
 * ```ts
 * ctx.site.addComponent({ name: 'author-card', source: 'title: Author card\nkeys: ...' })
 * ```
 */
export interface PluginComponent {
  /** The block's name, lowercase with dashes, like "author-card" */
  name: string
  /** The component file's YAML: title, description, keys, example, template, style */
  source: string
}

/**
 * A look for blogs and portfolios a plugin brings: the same as a template saved in
 * `.hatch/site-templates/`. It shows with the templates in Publish > Look, and a site picks it
 * by id. A vault's own template with the same id wins.
 */
export interface PluginLook {
  /** Lowercase with dashes, like "newsprint". Not a built-in template's id */
  id: string
  /** Shown on its card, at most 40 characters */
  name: string
  /** One line about it, at most 120 characters */
  help?: string
  /** The built-in template it starts from: hatch, quiet, index, essay or compact */
  base?: string
  /** The settings on top, as in site.json's "style" */
  style: Record<string, unknown>
}

/** Ways to add to published sites. Needs the `site` permission. Everything here is data, checked before use: nothing a plugin adds runs on a site */
export interface SiteApi {
  /** Add a component, usable in notes and on sites */
  addComponent(component: PluginComponent): Disposable
  /** Add a look to the templates in Publish */
  addLook(look: PluginLook): Disposable
}

/** What a source's `read` and an action's `run` get: the address's query, as plain strings */
export type DataParams = Record<string, string>

/**
 * Data your plugin brings, for components and charts to show. A component reads it with
 * `data: { source: <plugin id>/<name> }`, picking values out of the answer the same way it
 * would from a web address. Read only in the app, while a block that shows it is on screen.
 *
 * @example
 * ```ts
 * ctx.data.addSource({
 *   name: 'hosts',
 *   title: 'Machines on the tailnet',
 *   async read() {
 *     const r = await ctx.local.run('tailnet')
 *     return JSON.parse(r.stdout)
 *   },
 * })
 * ```
 */
export interface DataSource {
  /** Lowercase with dashes, like "hosts". Its address is "<plugin id>/<name>" */
  name: string
  /** What it is, for people and agents */
  title?: string
  /** More about what it answers and what it takes */
  description?: string
  /** Components and charts anywhere in the vault may read it. Default: only your plugin's own components (`ctx.site.addComponent`) */
  public?: boolean
  /** The answer: any JSON, 128 KB at most, within 20 seconds. `params` is the address's query. Throw to say what's wrong */
  read(params: DataParams): Json | Promise<Json>
}

/**
 * Something a button in a component can do through your plugin: a template's button with
 * `data-hb-action="fleet/snooze?host={{name}}"`. Nothing runs without
 * a click. Give anything that changes a machine or an account a `confirm`.
 */
export interface DataAction {
  /** Lowercase with dashes, like "snooze" */
  name: string
  /** What it does, shown as the button's tooltip (whatever the button says) */
  title: string
  /** Asked first in Hatch's own dialog, with {param} filled in, like "Restart the runner on {host}?" */
  confirm?: string
  /** Runs it. Sources the plugin owns are read again after. Throw to say what went wrong */
  run(params: DataParams): void | Promise<void>
}

/** Sources and actions. Needs the `data` permission */
export interface DataApi {
  /** Add a source components and charts can read */
  addSource(source: DataSource): Disposable
  /** Add an action component buttons can run */
  addAction(action: DataAction): Disposable
  /** Read your sources again now, because something changed */
  refresh(): void
}

/** What a local command printed */
export interface LocalResult {
  /** Its exit code, or null when it was stopped */
  code: number | null
  stdout: string
  stderr: string
}

/** An answer to `ctx.local.fetch` */
export interface LocalResponse {
  status: number
  /** The body as text (1 MB at most) */
  text: string
  /** Its content-type */
  type: string
}

/**
 * This computer: the commands and keys your manifest lists (`local`). Needs the `local`
 * permission, and runs in the desktop app only. The app shows the person every command line
 * and key host before the first run, and asks again when they change.
 *
 * @example
 * ```ts
 * if (ctx.local.available) {
 *   const r = await ctx.local.run('stats', { host: 'ci-1' })
 *   const runners = await ctx.local.fetch('https://api.github.com/orgs/acme/actions/runners', { secret: 'github' })
 * }
 * ```
 */
export interface LocalApi {
  /** False on the web and phones, where every call refuses */
  available: boolean
  /** Run one of the manifest's commands. 20 seconds at most, 1 MB of output */
  run(command: string, args?: Record<string, string | number>): Promise<LocalResult>
  /** An HTTPS request with one of the manifest's keys added (`Authorization: Bearer`), only to the hosts, methods and paths it lists */
  fetch(url: string, options?: { secret?: string; method?: string; body?: string; headers?: Record<string, string> }): Promise<LocalResponse>
  /** Whether the person has given this key yet. If not, point them to Settings, Plugins */
  hasSecret(name: string): Promise<boolean>
}

/**
 * Small values your plugin remembers on this device. Never put secrets in the vault.
 *
 * @example
 * ```ts
 * const greeting = ctx.settings.get('greeting', 'Hello')
 * ctx.settings.set('greeting', 'Hi')
 * ```
 */
export interface PluginSettings {
  /** The saved value for a key, or the fallback if nothing is saved */
  get<T>(key: string, fallback: T): T
  /** Save a value. It must be JSON friendly. */
  set(key: string, value: unknown): void
}

/** What `activate` receives. Which APIs are present depends on the plugin's permissions. */
export interface PluginContext {
  /** The plugin's own manifest */
  manifest: PluginManifest
  /** App window helpers, always present */
  workspace: WorkspaceApi
  /** This plugin's saved settings, always present */
  settings: PluginSettings
  /** Present with `vault:read` */
  vault?: VaultReader
  /** Present with `vault:write` (also implies read) */
  vaultWrite?: VaultWriter
  /** Present with `editor` */
  editor?: EditorApi
  /** Present with `ui` */
  ui?: UiApi
  /** Present with `site` */
  site?: SiteApi
  /** Present with `live` */
  live?: LiveApi
  /** Present with `agent` */
  agent?: AgentApi
  /** Present with `data` */
  data?: DataApi
  /** Present with `local` */
  local?: LocalApi
  /** Anything pushed here is cleaned up when the plugin is disabled */
  subscriptions: Cleanup[]
}

/** A plugin as the host runs it. Most authors build one with `definePlugin` instead of writing this by hand. */
export interface HatchPlugin {
  /** Who the plugin is and what it may touch */
  manifest: PluginManifest
  /** Runs when the plugin is turned on. Register commands, panels and listeners here. */
  activate(ctx: PluginContext): void | Promise<void>
  /** Runs when the plugin is turned off, after everything in `ctx.subscriptions` is cleaned up */
  deactivate?(): void
}
