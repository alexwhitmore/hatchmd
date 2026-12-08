# Writing a Hatch plugin

Hatch's own features are plugins. The slash menu, outline, backlinks, tags, word count, daily notes and templates all use the API on this page.

## The shortest plugin

```ts
import { definePlugin } from '@hatchmd/plugin-api'

export default definePlugin({
  id: 'hello',
  name: 'Hello',
  permissions: ['ui'],
  activate(ctx) {
    ctx.ui.addCommand({
      id: 'say-hello',
      title: 'Say hello',
      hotkey: 'Mod-Shift-h',
      run: () => ctx.workspace.notify('Hello from a plugin'),
    })
  },
})
```

`ctx` only has what you ask for. With `permissions: ['ui']`, `ctx.ui` is typed and present, and `ctx.vault` does not exist. Ask for more and TypeScript knows.

## Permissions

| Permission | What it gives you |
| --- | --- |
| `ui` | `ctx.ui`: commands, side panels, status bar items, settings tabs, themes |
| `editor` | `ctx.editor`: editor extensions, the active editor, edit events |
| `vault:read` | `ctx.vault`: notes, search, backlinks, tags, link resolution |
| `vault:write` | `ctx.vaultWrite`: create and change notes and attachments (includes read). Never dot folders such as `.git`, `.obsidian` or `.hatch`, which other programs run or trust |
| `network` | Lets a community plugin reach `https:` addresses. Without it, its frame has no network at all |
| `site` | `ctx.site`: components and looks for blogs and portfolios ([What you can add](#what-a-plugin-can-add)) |
| `live` | `ctx.live`: live channels to other devices and people on the vault ([Live channels](#live-channels)) |
| `agent` | `ctx.agent`: tools and instructions for Hatch's AI chat ([The AI chat](#the-ai-chat)) |
| `data` | `ctx.data`: sources components and charts read, and actions their buttons run ([Data sources](#data-sources)) |
| `local` | `ctx.local`: the commands and keys your manifest lists, on this computer, in the desktop app ([This computer](#this-computer-local)) |

People see the permissions before they turn a community plugin on. The manifest decides what a plugin gets, not its code.

## What a plugin can add

A Hatch plugin can register these extensions:

- **Commands** with optional hotkeys. They show up in the Command palette (Ctrl+K or Cmd+K on a Mac, then `>`).
- **Views**: a screen of your own in the main area, with its own address ([A screen of your own](#a-screen-of-your-own)).
- **Panels** in the Right panel. You get a DOM element and return a cleanup function. Use any framework or none.
- **Status bar items** that re-read their text after edits, debounced.
- **Settings tabs**, rendered in Settings under **Plugin options**.
- **Themes** from a token object.
- **Editor extensions** (built-in plugins only): nodes, marks, input rules, keymaps and ProseMirror plugins, through `defineExtension` from `@hatchmd/editor`. The Slash menu is one.

- **Components and site looks**, with the `site` permission. Both are data, not code: a component is the same YAML as a file in `.hatch/components/`, and a look is the same as a template in `.hatch/site-templates/`. They're checked the same way before anything uses them, so nothing a plugin adds runs on a published site.

```ts
export default definePlugin({
  id: 'newsprint',
  name: 'Newsprint',
  permissions: ['site'],
  activate(ctx) {
    ctx.site.addLook({ id: 'newsprint', name: 'Newsprint', base: 'essay', style: { size: 19, dropCap: 'show' } })
    ctx.site.addComponent({ name: 'author-card', source: authorCardYaml })
  },
})
```

  The look shows with the templates in Settings, Publish, Look, and its components work in notes, slots and pages. A vault's own component or template with the same name wins, and a look with problems (a value out of range, an unknown setting) is left out.

Anything you register is removed when the plugin is turned off. Push your own cleanups onto `ctx.subscriptions`.

## Building an app on Hatch

Hatch provides general plugin hooks so you can build full apps like a chat, task board or tracker on top of a vault. Hatch includes two example apps (Chat and Tasks) that you can turn on in Settings, Plugins and copy to start your own.

Hatch lists both in every vault's Settings, Plugins, off until you turn them on (the showcase build starts with them on), so trying one takes a switch.

To change one, copy its folder into a vault's `.hatch/plugins/`: the vault's copy takes the place of Hatch's. Share this page with your coding agent before asking it to build a plugin.

### A screen of your own

```ts
ctx.ui.addView({
  id: 'board',
  title: 'Tasks',
  render(el, { arg }) {
    el.textContent = `Tasks in ${arg}`
    return () => el.replaceChildren()
  },
})
ctx.ui.openView('board', 'Projects/Cabin')
```

The view fills the main area. Its address is `/view/<plugin>/<id>/<arg>`, so Back, Forward and copied links work. When the plugin is off, the address shows a page that says so.

### Live channels

```ts
const room = ctx.live.channel('general')
room.on((data, from) => console.log(from.name, data))
room.send({ type: 'posted' })
room.peers() // [{ id, name, self }]
```

- A message is up to 16 KB of JSON and goes to everyone else with the channel open. Nothing is kept: write the record to a note, then say on the channel what changed.
- On a vault that syncs, messages go through the Hatch server, sealed with the vault key when it's end-to-end encrypted. Channel names are hashed, so the server never sees them. Without sync, other windows on the same device still get them.
- Channels belong to the plugin: two plugins can use the same name without hearing each other.
- A channel opened before signing in stays on this device until the plugin starts again.

### Safe writes

```ts
await ctx.vaultWrite.append('Chat/general/2026-12-04.md', '\n###### Alex · 09:12 ^m-1\n\nHello\n')
await ctx.vaultWrite.update('Tasks/CAB-3 Porch.md', (text) => text?.replace('status: todo', 'status: done') ?? null)
```

Both start from what the note says right now, unsaved typing in an open editor included, and go one at a time with the app's own writes, so a change made at the same moment is never lost. `update` returning `null` writes nothing.

### The AI chat

```ts
ctx.agent.addTool({
  name: 'create_task',
  description: 'Make a task with the next free id',
  parameters: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] },
  run: async ({ title }) => `Created ${title}`,
})
ctx.agent.addInstructions('Tasks are notes in Tasks/. Use tasks__create_task to make one.')
```

- The chat sees the tool as `<plugin>__<name>`, beside the vault tools, and shows each call in the conversation.
- Agents outside Hatch can't run plugin code. Put an `AGENTS.md` with your note formats beside `manifest.json`: the MCP `vault_guide` includes it, and agents follow it with the plain note tools.

## Data sources

Any data can go in a note: what's on your tailnet, CI runners, a database's numbers, an API that needs your key. A plugin answers JSON, and components and charts pick values out of it the way they do from a web address ([components](components.md#data-from-plugins)). `examples/fleet` is a complete one: a dashboard of machines and GitHub runners. `examples/finance` is another, which reads files in the vault (bank CSV, OFX and Plaid exports) instead of running anything.

```js
export default {
  activate(ctx) {
    ctx.subscriptions.push(
      ctx.data.addSource({
        name: 'hosts',
        title: 'Machines on the tailnet',
        async read(params) {
          const r = await ctx.local.run('tailnet')
          return { hosts: Object.values(JSON.parse(r.stdout).Peer ?? {}) }
        },
      }),
      ctx.data.addAction({
        name: 'snooze',
        title: 'Snooze alerts for this machine for an hour',
        run: ({ host }) => ctx.settings.set(`snooze:${host}`, Date.now() + 3_600_000),
      }),
    )
  },
}
```

- A component reads it with `data: { source: <plugin id>/hosts }`. `read` gets the address's query (`fleet/hosts?tag=ci` gives `{ tag: 'ci' }`) as plain strings.
- An answer is any JSON up to 128 KB, within 20 seconds. Throw to say what's wrong: the message shows under the block.
- Sources are read in the app while a block shows them and the window is in view, at most every `every` (30 seconds at the least).
- **Private by default.** Only your plugin's components can read a source unless you pass `public: true`. Values in a note's block come from whoever wrote the note, so a source that runs commands stays private and still checks each value (Fleet checks that a host is on your tailnet before connecting).
- **Automatic refresh.** After one of your actions, your sources are read again, and their values stay on screen until the new ones arrive. Call `ctx.data.refresh()` (once a second at most) when something outside Hatch changed.
- Actions run only from a click. Give anything that changes a machine or an account a `confirm`, like `'Re-run the failed jobs of run {run}?'`. Hatch also asks whenever the button isn't in one of your own components.

### This computer: `local`

A source that needs a program on the computer (`tailscale`, `ssh`, `gh`) or a key lists exactly that in its manifest:

```json
{
  "permissions": ["data", "local", "site"],
  "local": {
    "commands": {
      "tailnet": { "run": ["tailscale", "status", "--json"], "description": "List the machines on your tailnet" },
      "stats": {
        "run": ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", "--", "{host}", "uptime"],
        "args": { "host": "host" }
      }
    },
    "secrets": {
      "github": { "label": "GitHub token with Actions read and write", "hosts": ["api.github.com"], "methods": ["GET", "POST"], "paths": ["/repos/"] }
    }
  }
}
```

- `ctx.local.run('stats', { host: 'ci-1' })` resolves to `{ code, stdout, stderr }`. `ctx.local.fetch(url, { secret: 'github' })` to `{ status, type, text }`, with the key added as `Authorization: Bearer`. `ctx.local.hasSecret('github')` says whether the person added it.
- When the person turns the plugin on, the desktop app shows every command line, with the program it found, and where each key goes, in its own dialog. Any change to them asks again, and a key is forgotten when its hosts, methods or paths change.
- Commands run without a shell, in an empty folder, with a short list of environment variables (`HOME`, `PATH`, `SSH_AUTH_SOCK` and the like), for 20 seconds and 1 MB of output at most, four at once and 120 a minute.
- `{name}` fills one whole argument. Types: `host` (`ci-1` or `me@ci-1`), `number` (digits) and `word` (letters, digits, `.`, `_`, `-`). None may start with a dash or hold a space, so a value can't become an option or a second command, even when ssh hands the rest to the other machine's shell.
- The program is a name found on PATH (and `/opt/homebrew/bin`, `/usr/local/bin`, Tailscale's app) or a full path, never one in the vault, never a shell or an interpreter (`sh`, `node`, `python`, `osascript`...).
- Keys go only to the hosts, methods and paths listed, over https, with no redirects. The plugin never sees them. People add them under the plugin in Settings, Plugins.
- Hatch reads no credential files. `ssh` uses your own agent and config, as it does in a terminal.
- `ctx.local.available` is false on the web and phones, where every call refuses. Built-in and example plugins (Settings, Plugins lists them in every vault) can't use `local`: the desktop checks a manifest in the vault's `.hatch/plugins/`.

## Reading the plugin API

The plugin API is documented inline in TypeScript source:

- Every export of `@hatchmd/plugin-api`, `@hatchmd/editor`, `@hatchmd/theme` and `@hatchmd/blocks` has a TSDoc comment that shows in editor hovers and autocomplete.
- Hover `definePlugin` or `ctx.ui.addCommand` to see usage and types.
- The main entry points include an `@example` you can copy.

## Shipping a community plugin

Put two files in the vault:

```
.hatch/plugins/<id>/manifest.json
.hatch/plugins/<id>/main.js
```

`manifest.json`:

```json
{
  "id": "word-goal",
  "name": "Word goal",
  "version": "1.0.0",
  "description": "Progress toward a word goal in the status bar.",
  "api": 1,
  "permissions": ["ui", "editor"]
}
```

`api` is the plugin API the plugin was written for (`PLUGIN_API` in `@hatch/plugin-api`, 1 today, and 1 when left out). A plugin for a newer API than the app's, or one asking for a permission the app doesn't have, shows why in Settings and doesn't load, rather than running half working.

`main.js` is a plain ES module whose default export has an `activate(ctx)` function. The demo vault ships a complete example in `fixtures/demo-vault/.hatch/plugins/word-goal`.

Two rules keep this safe:

1. Hatch reads only the manifest when a vault opens. `main.js` loads the first time someone turns the plugin on.
2. Choices are per vault. Turning a plugin on in one vault does not turn it on anywhere else.

## How community plugins are sandboxed

Community plugins never run inside the app. Each one gets sandboxed iframes with an opaque origin and its own Content-Security-Policy:

- **Main frame.** A hidden frame holds the plugin's commands, status items and themes.
- **View frames.** One frame per open panel or settings tab renders that view, styled with the app's theme CSS variables.

From inside its frames, a plugin can't touch:
- the app's DOM, storage, sync keys or account token
- the internet, unless it asked for `network`

Every request it makes goes to the app as a message. The app carries it out with the same permission-checked context built-in plugins get.

Some parts work differently from built-in plugins:

- `ctx.vault.notes()`, `get()`, `ctx.workspace.activeNote()` and the open note's text are mirrored into the frame, so you can read them synchronously.
- `search`, `backlinks`, `resolveLink`, `findPath`, `attachments`, `tags` and `tree` return promises. Use `await` on them. The same code works with the built-in API too.
- Views, live channels, agent tools, `append` and `update` all work. A view is one frame that fills the main area. `update` reads, changes and writes only if the note didn't change in between, and tries again if it did. Agent tools run in the main frame and have a minute to answer.
- `ctx.editor.active()` gives you `getMarkdown()`, `getFrontmatter()`, `setFrontmatter()`, `setMarkdown()` and `insertText()`. Editor extensions are not available to community plugins yet.
- Each plugin's settings are stored separately from other plugins.

If a plugin's `main.js` or its permissions change on disk, Hatch turns it off and asks again before it runs.
