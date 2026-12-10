# Plugin API reference

<!-- Made by scripts/build-plugin-reference.ts from the TSDoc in packages/plugin-api/src/types.ts. Change the comments there, then run the script. -->

Every part of `ctx`, with what each call takes and returns. The guide with examples is [Writing a Hatch plugin](plugins.md). In a community plugin, calls that ask the app (`search`, `read`, every write) return promises: `await` them. `notes()` and `get()` answer right away.

## The plugin and its context

A community plugin's `main.js` is `export default { activate(ctx) { ... } }`. `ctx` has a part for each permission in the manifest, and only those.

### HatchPlugin

A plugin as the host runs it. Most authors build one with `definePlugin` instead of writing this by hand.

- `manifest: PluginManifest`<br>Who the plugin is and what it may touch
- `activate(ctx: PluginContext): void | Promise<void>`<br>Runs when the plugin is turned on. Register commands, panels and listeners here.
- `deactivate?(): void`<br>Runs when the plugin is turned off, after everything in `ctx.subscriptions` is cleaned up

### PluginContext

What `activate` receives. Which APIs are present depends on the plugin's permissions.

- `manifest: PluginManifest`<br>The plugin's own manifest
- `workspace: WorkspaceApi`<br>App window helpers, always present
- `settings: PluginSettings`<br>This plugin's saved settings, always present
- `vault?: VaultReader`<br>Present with `vault:read`
- `vaultWrite?: VaultWriter`<br>Present with `vault:write` (also implies read)
- `editor?: EditorApi`<br>Present with `editor`
- `ui?: UiApi`<br>Present with `ui`
- `site?: SiteApi`<br>Present with `site`
- `live?: LiveApi`<br>Present with `live`
- `agent?: AgentApi`<br>Present with `agent`
- `data?: DataApi`<br>Present with `data`
- `local?: LocalApi`<br>Present with `local`
- `subscriptions: Cleanup[]`<br>Anything pushed here is cleaned up when the plugin is disabled

### PluginManifest

Describes a plugin: who it is and what it is allowed to touch. Community plugins ship it as `manifest.json`.

- `id: string`<br>Unique, kebab-case, e.g. "daily-notes"
- `name: string`<br>Name shown in Settings and the palette
- `version: string`<br>Version string, for example "1.2.0"
- `description?: string`<br>One line about what the plugin does, shown in Settings
- `author?: string`<br>Who made it
- `permissions: Permission[]`<br>Everything the plugin may touch. The user sees this list before turning the plugin on.
- `icon?: string`<br>Icon name from the app set, or an emoji, shown in Settings
- `api?: number`<br>The plugin API it was written for (1 if left out). A plugin for a newer API than the app's doesn't load.
- `builtin?: boolean`<br>Built-ins ship with the app and are trusted
- `fingerprint?: string`<br>Community plugins: hash of main.js and the permissions. Consent is tied to it.
- `local?: PluginLocal`<br>With the `local` permission: the commands it may run and the keys it may use, on the desktop only. See `LocalApi`

### Permission

What a plugin may touch. Anything not granted is missing from its context.

```ts
type Permission = 'vault:read' | 'vault:write' | 'editor' | 'ui' | 'network' | 'site' | 'live' | 'agent' | 'data' | 'local'
```

### Disposable

Something you can undo later. Every `add*` and `register*` call returns one.

- `dispose(): void`<br>Remove whatever was added. Safe to call more than once.

### Cleanup

A `Disposable` or a plain function that undoes something. Push these onto `ctx.subscriptions`.

```ts
type Cleanup = Disposable | (() => void)
```

### PluginSettings

Small values your plugin remembers on this device. Never put secrets in the vault.

- `get<T>(key: string, fallback: T): T`<br>The saved value for a key, or the fallback if nothing is saved
- `set(key: string, value: unknown): void`<br>Save a value. It must be JSON friendly.

```ts
const greeting = ctx.settings.get('greeting', 'Hello')
ctx.settings.set('greeting', 'Hi')
```

## Notes

With `vault:read`, or `vault:write`, which includes it.

### VaultReader

Read access to the vault. Queries that ask the app answer as `Awaitable`: `await` them.

- `name: string`<br>Name of the open vault
- `notes(): NoteMeta[]`<br>Every note in the vault, with its properties already read: `path`, `name` (file name without `.md`), `title`, `folder`, `frontmatter` (the properties, such as `{ status: 'done', value: 12000 }`), `tags`, `headings`, `links`, `embeds`, `mtime` and `size`. In a community plugin `text` is left out: read the Markdown with `read(path)`.
- `get(path: string): NoteMeta | undefined`<br>One note, the same shape as in `notes()`, or undefined if the path is not a note
- `read(path: string): Promise<string>`<br>The Markdown text of a note, properties included
- `search(query: string, limit?: number): Awaitable<SearchHit[]>`<br>Full text search over notes, best matches first
- `backlinks(path: string): Awaitable<{ note: NoteMeta; count: number }[]>`<br>Notes that link to this one, with how many links each has
- `resolveLink(target: string, from?: string): Awaitable<string | null>`<br>Path of the note a wikilink target points at, or null. `from` is the note the link is written in.
- `findPath(path: string): Awaitable<string | null>`<br>The existing file at this path, matching case-insensitively like macOS and Windows
- `attachments(notePath: string): Awaitable<string[]>`<br>Files that belong to a note: its .assets folder plus anything it embeds
- `readBinary(path: string): Promise<Uint8Array>`<br>The raw bytes of a file, such as an image
- `tags(): Awaitable<Map<string, number>>`<br>Every tag in the vault with the number of notes using it
- `tree(): Awaitable<TreeNode[]>`<br>The folder tree, for building pickers
- `on(fn: (e: VaultEvent) => void): Disposable`<br>Listen for notes being created, changed, renamed or deleted, by anyone: the person, sync, an agent or your own writes. `notes()` is already up to date when `fn` runs, so a view can just draw again.

`notes`:

```ts
const open = ctx.vault.notes().filter((n) => n.folder === 'Tasks' && n.frontmatter.status !== 'done')
```

`on`:

```ts
ctx.subscriptions.push(ctx.vault.on((e) => { if ('path' in e && e.path.startsWith('People/')) draw() }))
```

### VaultWriter

Read and write access to the vault. Needs the `vault:write` permission.

Has everything in `VaultReader`, plus:

- `write(path: string, text: string): Promise<void>`<br>Replace the contents of a file, creating it if needed
- `removeAttachment(path: string): Promise<void>`<br>Delete a file that is not a note (attachments). Notes are deleted by the user.
- `create(folder: string, title: string, body?: string): Promise<string>`<br>Make a new note in a folder and return its path. The title is made unique if needed.
- `append(path: string, text: string): Promise<void>`<br>Add text to the end of a note, creating it if needed. Safe when others write at the same moment: writes from plugins and the chat go one at a time, and an open editor's unsaved text is kept.
- `update(path: string, change: (text: string | null) => string | null): Promise<string | null>`<br>Change a note from what it says right now. `change` gets its current text (null when it doesn't exist) and returns the new text, or null to leave it alone. Runs one at a time with other writes, so nothing in between is lost. Resolves to the note's text after.
- `setProperties(path: string, properties: Record<string, FrontmatterValue | undefined>): Promise<string>`<br>Change a note's properties, safely: only the lines of the properties you name change, and every other property, comment and line of text stays exactly as written. `undefined` removes one. Throws when the note doesn't exist, or when a property is written in a way that can't be changed line by line (the error says which). Resolves to the note's text after.

`append`:

```ts
await ctx.vaultWrite.append('Log.md', '\n- Shipped the board\n')
```

`update`:

```ts
await ctx.vaultWrite.update('Tasks/CAB-3.md', (text) => text?.replace('status: todo', 'status: done') ?? null)
```

`setProperties`:

```ts
await ctx.vaultWrite.setProperties('People/Maya Chen.md', { stage: 'won', next_step: undefined })
```

### NoteMeta

One note as the vault index knows it, without reading the file again.

- `path: string`<br>From the top of the vault, with `.md`, no leading slash: "People/Maya Chen.md"
- `name: string`<br>File name without extension
- `title: string`<br>First H1, or the file name
- `folder: string`<br>The folder it's in, "" at the top: "People"
- `frontmatter: Frontmatter`<br>Its properties, already read: `{ stage: 'lead', value: 12000, tags: ['crm'] }`. Dates and times stay text ("2026-12-01", "2026-12-09T08:14"). Empty when it has none
- `tags: string[]`<br>Tags from properties and the text, without `#`
- `headings: { level: number; text: string }[]`<br>Its headings in order
- `links: string[]`<br>Raw link targets as written, e.g. "Projects/Cabin" or "site.png"
- `embeds: string[]`<br>Raw targets of `![[embeds]]`
- `text: string`<br>Plain text for search, without properties or Markdown. Not sent to community plugins: use `read(path)`
- `mtime: number`<br>Last change, in milliseconds since 1970
- `size: number`<br>Size in bytes

### VaultEvent

```ts
type VaultEvent =
  | { type: 'changed'; path: string }
  | { type: 'created'; path: string }
  | { type: 'deleted'; path: string }
  | { type: 'renamed'; from: string; to: string }
  /** Many files changed at once (outside edits, sync). Re-read what you need. */
  | { type: 'reindexed'; changed: string[]; removed: string[] }
  /** A file or a folder with everything in it went somewhere else. One pair per file. */
  | { type: 'moved'; moves: [from: string, to: string][] }
```

### SearchHit

- `path: string`
- `title: string`
- `score: number`
- `snippet: string`

### TreeNode

The shapes the vault hands out: its tree, search hits, change events and snapshots

- `name: string`
- `path: string`
- `kind: 'folder' | 'note' | 'canvas' | 'base' | 'sheet'`<br>Notes are .md files; canvases are JSON Canvas boards (.canvas); bases are Obsidian Bases views (.base); sheets are .csv and .tsv files, which open in a grid
- `children?: TreeNode[]`

### Awaitable

A value, or a promise of one. Community plugins run in their own frame and get every answer from the app as a promise, so `await` these. Built-in plugins get the value right away (see `LocalVaultReader`).

```ts
type Awaitable<T> = T | Promise<T>
```

## The window

### WorkspaceApi

Things every plugin can do with the app window, no permission needed.

- `activeNote(): string | null`<br>Path of the note that is open, or null
- `openNote(path: string): void`<br>Open a note in the editor
- `openLink(target: string): Promise<void>`<br>Follow a wikilink target, creating the note if needed
- `setHeading(id: string | null): void`<br>Say which heading of the open note is showing (its id, as in a published site's links), or null for none. It goes in the address, so a copied link lands there. Does not scroll.
- `onActiveNoteChange(fn: (path: string | null) => void): Disposable`<br>Called when the person opens a different note
- `search(query: string): void`<br>Open the search palette with a query
- `notify(message: string, opts?: { kind?: 'info' | 'error' }): void`<br>Show a short message to the person

## Screens, commands and panels

With `ui`.

### UiApi

Ways to add to the app's interface. Needs the `ui` permission.

- `addCommand(cmd: Command): Disposable`<br>Add a command to the palette
- `addPanel(panel: Panel): Disposable`<br>Add a panel the person can open in the side panel
- `showPanel(id: string): void`<br>Open one of this plugin's panels in the side panel
- `addStatusItem(item: StatusItem): Disposable`<br>Add text to the status bar
- `addSettingsTab(tab: SettingsTab): Disposable`<br>Add a page to Settings
- `addTheme(theme: Theme): Disposable`<br>Make a color theme available in Appearance settings
- `addView(view: View): Disposable`<br>Add a screen of your own to the main area
- `openView(id: string, arg?: string): void`<br>Open one of this plugin's views. `arg` goes in its address and reaches `render`

### View

A screen of your own in the main area, like a board or a chat. It gets an address (`/view/<plugin>/<id>/<arg>`), so Back, Forward and copied links work. Open it with `ctx.ui.openView`.

- `id: string`<br>Unique within your plugin, lowercase with dashes
- `title: string`<br>Shown in the window title and the palette
- `icon?: string`<br>Icon name from the app icon set, or a single emoji
- `render(el: HTMLElement, props: ViewProps): void | (() => void)`<br>Draw into the given element. Called again when `arg` changes. Optionally return a function that cleans up

```ts
ctx.ui.addView({
  id: 'board',
  title: 'Tasks',
  render(el, { arg }) {
    el.textContent = `Tasks in ${arg || 'the whole vault'}`
    return () => { el.textContent = '' }
  },
})
ctx.ui.openView('board', 'Projects')
```

### ViewProps

What a view's `render` gets besides its element.

- `arg: string`<br>The text after the view's id in its address, such as a channel or folder. Empty when there is none

### Command

A palette command, with an optional hotkey.

- `id: string`<br>Unique within your plugin
- `title: string`<br>Text shown in the palette
- `icon?: string`<br>Icon name from the app icon set, or a single emoji
- `hotkey?: string`<br>e.g. "Mod-Shift-d". Mod is Cmd on Mac, Ctrl elsewhere.
- `when?: () => boolean`<br>Hide from the palette when this returns false
- `run(): void | Promise<void>`<br>Does the work. May be async.

```ts
ctx.ui.addCommand({
  id: 'say-hello',
  title: 'Say hello',
  hotkey: 'Mod-Shift-h',
  run: () => ctx.workspace.notify('Hello'),
})
```

### Panel

A view in the side panel. Open it with `ctx.ui.showPanel`.

- `id: string`<br>Unique within your plugin
- `title: string`<br>Title shown on the panel tab
- `icon?: string`<br>Icon name from the app icon set, or a single emoji
- `hotkey?: string`<br>The shortcut of a command that opens this panel ("Mod-Shift-g"), shown in its tab's tooltip. Register the command too: this only shows it
- `when?: () => boolean`<br>Hide the panel's tab when this returns false, such as a panel that only means something for some notes. Asked again whenever the app changes
- `render(el: HTMLElement): void | (() => void)`<br>Draw into the given element. Optionally return a function that cleans up when the panel closes.

```ts
ctx.ui.addPanel({
  id: 'word-count',
  title: 'Word count',
  render(el) {
    el.textContent = 'Hello from a panel'
    return () => { el.textContent = '' }
  },
})
```

### StatusItem

A small piece of text in the status bar, such as a word count.

- `id: string`<br>Unique within your plugin
- `priority?: number`<br>Lower comes first
- `text(): string`<br>Called on note open, edits and vault changes. Return an empty string to hide the item.
- `title?: string`<br>Tooltip shown on hover
- `onClick?(): void`<br>Runs when the person clicks the item

### SettingsTab

A page in Settings that belongs to your plugin.

- `id: string`<br>Unique within your plugin
- `title: string`<br>Name of the tab in the Settings list
- `render(el: HTMLElement): void | (() => void)`<br>Draw into the given element. Optionally return a function that cleans up when the tab closes.

## The open note

With `editor`.

### EditorApi

Access to the rich text editor. Needs the `editor` permission.

- `registerExtension(ext: Extension): Disposable`<br>Add an editor extension. Extensions are added to the schema the next time an editor is created.
- `active(): Editor | null`<br>The editor showing the active note, if any
- `onChange(fn: (editor: Editor) => void): Disposable`<br>Called after every edit in the active editor

```ts
import { defineExtension } from '@hatch/editor'

ctx.editor.registerExtension(defineExtension({
  name: 'shout',
  commands: () => ({ shout: () => (state, dispatch) => { dispatch?.(state.tr.insertText('!')); return true } }),
}))
```

## Live channels

With `live`.

### LiveApi

Live updates between devices and people. Needs the `live` permission.
 On a vault that syncs, messages go through the Hatch server (sealed with the vault's key when it's end-to-end encrypted). Otherwise they reach other windows on this device.

- `channel(name: string): Channel`<br>Join a channel by name (letters, numbers, dashes, dots, slashes, up to 100). Channels are your plugin's own

```ts
const room = ctx.live.channel('general')
room.on((data, from) => console.log(from.name, data))
room.send({ typing: true })
```

### Channel

A live channel: small messages to everyone else who has the same channel open, as they happen. Nothing is stored, so keep the record in the vault and use the channel to say what changed (or for things not worth keeping, like who is typing).

- `send(data: Json): void`<br>Send a JSON value (16 KB at most) to everyone else in the channel. Never comes back to you
- `on(fn: (data: Json, from: Peer) => void): Disposable`<br>Called with each message from someone else
- `peers(): Peer[]`<br>Who has the channel open, this device included. Only you, when the vault doesn't sync
- `onPeers(fn: (peers: Peer[]) => void): Disposable`<br>Called when someone joins or leaves
- `dispose(): void`<br>Leave the channel. Also happens when the plugin is turned off

### Peer

Someone in a live channel: a device, named after its person.

- `id: string`<br>Different for each device, stable while it stays connected
- `name: string`<br>The person's name and device, like "Alex · Mac"
- `self: boolean`<br>True for this device

### Json

JSON-friendly data: what live channels carry and agent tools take

```ts
type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
```

## The AI chat

With `agent`.

### AgentApi

Teach the AI chat about your plugin. Needs the `agent` permission.

- `addTool(tool: AgentTool): Disposable`<br>Add a tool the chat can call
- `addInstructions(text: string): Disposable`<br>Add a few lines to what the chat is told, such as where your plugin keeps its notes (2,000 characters at most)

### AgentTool

Something the AI chat can do through your plugin.

- `name: string`<br>Lowercase with underscores, like "post_message". The chat sees it as "<plugin id>__<name>"
- `description: string`<br>What it does and when to use it, for the model
- `parameters: { type: 'object'; properties: Record<string, Json>; required?: string[] }`<br>JSON Schema of the input, an object
- `run(input: Record<string, Json>): Json | Promise<Json>`<br>Does the work. Return text (or JSON) for the model. Throw to report a problem

```ts
ctx.agent.addTool({
  name: 'post_message',
  description: 'Post a message to a chat channel',
  parameters: { type: 'object', properties: { channel: { type: 'string' }, text: { type: 'string' } }, required: ['channel', 'text'] },
  run: async (input) => `Posted to ${input.channel}`,
})
```

## Components and site looks

With `site`.

### SiteApi

Ways to add to published sites. Needs the `site` permission. Everything here is data, checked before use: nothing a plugin adds runs on a site

- `addComponent(component: PluginComponent): Disposable`<br>Add a component, usable in notes and on sites
- `addLook(look: PluginLook): Disposable`<br>Add a look to the templates in Publish

### PluginComponent

A component a plugin brings: the same YAML as a file in `.hatch/components/`, checked the same way. It works in notes, slots and published sites. A vault's own component of the same name wins.

- `name: string`<br>The block's name, lowercase with dashes, like "author-card"
- `source: string`<br>The component file's YAML: title, description, keys, example, template, style

```ts
ctx.site.addComponent({ name: 'author-card', source: 'title: Author card\nkeys: ...' })
```

### PluginLook

A look for blogs and portfolios a plugin brings: the same as a template saved in `.hatch/site-templates/`. It shows with the templates in Publish > Look, and a site picks it by id. A vault's own template with the same id wins.

- `id: string`<br>Lowercase with dashes, like "newsprint". Not a built-in template's id
- `name: string`<br>Shown on its card, at most 40 characters
- `help?: string`<br>One line about it, at most 120 characters
- `base?: string`<br>The built-in template it starts from: hatch, quiet, index, essay or compact
- `style: Record<string, unknown>`<br>The settings on top, as in site.json's "style"

## Data sources and actions

With `data`.

### DataApi

Sources and actions. Needs the `data` permission

- `addSource(source: DataSource): Disposable`<br>Add a source components and charts can read
- `addAction(action: DataAction): Disposable`<br>Add an action component buttons can run
- `refresh(): void`<br>Read your sources again now, because something changed

### DataSource

Data your plugin brings, for components and charts to show. A component reads it with `data: { source: <plugin id>/<name> }`, picking values out of the answer the same way it would from a web address. Read only in the app, while a block that shows it is on screen.

- `name: string`<br>Lowercase with dashes, like "hosts". Its address is "<plugin id>/<name>"
- `title?: string`<br>What it is, for people and agents
- `description?: string`<br>More about what it answers and what it takes
- `public?: boolean`<br>Components and charts anywhere in the vault may read it. Default: only your plugin's own components (`ctx.site.addComponent`)
- `read(params: DataParams): Json | Promise<Json>`<br>The answer: any JSON, 128 KB at most, within 20 seconds. `params` is the address's query. Throw to say what's wrong

```ts
ctx.data.addSource({
  name: 'hosts',
  title: 'Machines on the tailnet',
  async read() {
    const r = await ctx.local.run('tailnet')
    return JSON.parse(r.stdout)
  },
})
```

### DataAction

Something a button in a component can do through your plugin: a template's button with `data-hb-action="fleet/snooze?host={{name}}"`. Nothing runs without a click. Give anything that changes a machine or an account a `confirm`.

- `name: string`<br>Lowercase with dashes, like "snooze"
- `title: string`<br>What it does, shown as the button's tooltip (whatever the button says)
- `confirm?: string`<br>Asked first in Hatch's own dialog, with {param} filled in, like "Restart the runner on {host}?"
- `run(params: DataParams): void | Promise<void>`<br>Runs it. Sources the plugin owns are read again after. Throw to say what went wrong

### DataParams

What a source's `read` and an action's `run` get: the address's query, as plain strings

```ts
type DataParams = Record<string, string>
```

## This computer

With `local`, in the desktop app.

### LocalApi

This computer: the commands and keys your manifest lists (`local`). Needs the `local` permission, and runs in the desktop app only. The app shows the person every command line and key host before the first run, and asks again when they change.

- `available: boolean`<br>False on the web and phones, where every call refuses
- `run(command: string, args?: Record<string, string | number>): Promise<LocalResult>`<br>Run one of the manifest's commands. 20 seconds at most, 1 MB of output
- `fetch(url: string, options?: { secret?: string; method?: string; body?: string; headers?: Record<string, string> }): Promise<LocalResponse>`<br>An HTTPS request with one of the manifest's keys added (`Authorization: Bearer`), only to the hosts, methods and paths it lists
- `hasSecret(name: string): Promise<boolean>`<br>Whether the person has given this key yet. If not, point them to Settings, Plugins

```ts
if (ctx.local.available) {
  const r = await ctx.local.run('stats', { host: 'ci-1' })
  const runners = await ctx.local.fetch('https://api.github.com/orgs/acme/actions/runners', { secret: 'github' })
}
```

### LocalResult

What a local command printed

- `code: number | null`<br>Its exit code, or null when it was stopped
- `stdout: string`
- `stderr: string`

### LocalResponse

An answer to `ctx.local.fetch`

- `status: number`
- `text: string`<br>The body as text (1 MB at most)
- `type: string`<br>Its content-type

### PluginLocal

The `local` field of a manifest

- `commands?: Record<string, LocalCommand>`
- `secrets?: Record<string, LocalSecret>`

### LocalCommand

A command a plugin may run on this computer, written out in its manifest. Nothing is run through a shell: `run` is the program and its arguments, as they are. `{name}` fills one whole argument from what the plugin passes, checked against its type in `args`.

- `run: string[]`<br>The program (a name found on PATH, or a full path) and its arguments. The program can't be a placeholder
- `args?: Record<string, 'host' | 'number' | 'word'>`<br>The type of each `{name}` in `run`: host (a host name, or user@host), number (digits) or word (letters, digits, dots, dashes, underscores). None may start with a dash
- `description?: string`<br>One line about what it does, shown when the person approves it

```json
{ "run": ["ssh", "-o", "BatchMode=yes", "--", "{host}", "uptime"], "args": { "host": "host" } }
```

### LocalSecret

A key a plugin may use, written in its manifest. The person types it in Settings, Plugins. The plugin never sees it

- `label: string`<br>What it is, like "GitHub token with read access to Actions"
- `hosts: string[]`<br>The only hosts it is sent to, written out (no wildcards, ports or addresses), like ["api.github.com"]
- `methods?: string[]`<br>The methods it may be sent with. Default: GET only
- `paths?: string[]`<br>Paths it may be sent to start with one of these, like ["/repos/"]. Default: any path on its hosts
