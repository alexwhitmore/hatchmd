# Writing a Hatch plugin

Hatch's own features are plugins. The slash menu, outline, backlinks, tags, word count, daily notes and templates all use the API on this page.

## The shortest plugin

A plugin is a folder in the vault with two files. No build step, no `npm install`.

```
.hatch/plugins/hello/manifest.json
.hatch/plugins/hello/main.js
```

```json
{
  "id": "hello",
  "name": "Hello",
  "version": "1.0.0",
  "permissions": ["ui"]
}
```

```js
export default {
  activate(ctx) {
    ctx.ui.addCommand({
      id: 'say-hello',
      title: 'Say hello',
      hotkey: 'Mod-Shift-h',
      run: () => ctx.workspace.notify('Hello from a plugin'),
    })
  },
}
```

Turn it on in Settings, Plugins, then run **Say hello** from the Command palette. `Mod` is Cmd on a Mac and Ctrl elsewhere.

- `main.js` is one plain ES module with no `import` lines: it runs in a sandboxed frame that has no other files. Everything comes through `ctx`.
- `id` is lowercase with dashes, and matches the folder name.
- `ctx` only has what the manifest asks for. With `"permissions": ["ui"]`, `ctx.ui` is there and `ctx.vault` is not.

Every call on `ctx`, with what it takes and returns, is in the [Plugin API reference](plugin-api.md). Hatch's own built-in plugins use the same `ctx`, written in TypeScript with `definePlugin` inside the Hatch repo. Packages there are named `@hatch/*`, and the ones on npm are `@hatchmd/*` (the same code). A community plugin imports neither.

## Permissions

| Permission | What it gives you |
| --- | --- |
| `ui` | `ctx.ui`: commands, screens of your own (views), side panels, status bar items, settings tabs, themes |
| `editor` | `ctx.editor`: editor extensions, the active editor, edit events |
| `vault:read` | `ctx.vault`: notes, search, backlinks, tags, link resolution |
| `vault:write` | `ctx.vaultWrite`: create and change notes and attachments. It includes read, so `ctx.vault` is there too. Never dot folders such as `.git`, `.obsidian` or `.hatch`, which other programs run or trust |
| `network` | Lets a community plugin reach `https:` addresses. Without it, its frame has no network at all |
| `site` | `ctx.site`: components and looks for blogs and portfolios ([What you can add](#what-a-plugin-can-add)) |
| `live` | `ctx.live`: live channels to other devices and people on the vault ([Live channels](#live-channels)) |
| `agent` | `ctx.agent`: tools and instructions for Hatch's AI chat ([The AI chat](#the-ai-chat)) |
| `data` | `ctx.data`: sources components and charts read, and actions their buttons run ([Data sources](#data-sources)) |
| `local` | `ctx.local`: the commands and keys your manifest lists, on this computer, in the desktop app ([This computer](#this-computer-local)) |

People see the permissions before they turn a community plugin on. The manifest decides what a plugin gets, not its code.

## A complete plugin, start to finish

A CRM pipeline: the notes in `People/` as columns of cards by their `stage` property, with each column's total `value`. Buttons, or `[` and `]`, move a person to another stage, which changes that one line of their note. Clicking a name, or Enter, opens the note. It's [`examples/plugins/pipeline`](https://github.com/alexwhitmore/hatchmd/tree/main/examples/plugins/pipeline) in the Hatch repo: copy and change it for any board of notes (reading list, hiring, a content calendar).

`manifest.json`:

```json
{
  "id": "pipeline",
  "name": "Pipeline",
  "version": "1.0.0",
  "description": "Notes in a folder as columns of cards by one property: a small CRM.",
  "author": "Hatch",
  "icon": "📇",
  "api": 1,
  "permissions": ["ui", "vault:write"]
}
```

`main.js`:

```js
// Pipeline: notes in a folder as columns of cards, by one property. A small CRM.
//
// The complete plugin from the docs ("A complete plugin, start to finish"). Copy this
// folder to .hatch/plugins/pipeline in a vault and turn it on in Settings, Plugins.
// Each person is a note, so they stay searchable, linkable and open in Obsidian:
//
//   People/Maya Chen.md
//   ---
//   company: "[[Northwind]]"
//   stage: lead
//   value: 12000
//   next_step: Send pricing
//   ---

const FOLDER = 'People'
const PROPERTY = 'stage'
const COLUMNS = ['lead', 'qualified', 'proposal', 'won', 'lost']

const money = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
/** A property as text: "[[Northwind]]" shows as Northwind */
const plain = (v) => (v === null || v === undefined ? '' : String(v).replace(/^\[\[([^\]|]+)(\|[^\]]+)?\]\]$/, (_, t, a) => (a ? a.slice(1) : t)))

const STYLE = `
  .board { display: flex; gap: 12px; padding: 16px; height: 100%; box-sizing: border-box; overflow-x: auto; }
  .col { flex: 1 1 0; min-width: 190px; display: flex; flex-direction: column; gap: 8px; }
  .col h2 { font-size: 13px; margin: 0; display: flex; justify-content: space-between; color: var(--h-text); }
  .col h2 span { color: var(--h-text-muted); font-weight: 400; }
  .card { border: 1px solid var(--h-border); background: var(--h-surface); border-radius: 8px; padding: 8px 10px; display: grid; gap: 2px; }
  .card:focus-within { outline: 2px solid var(--h-focus); outline-offset: 1px; }
  .name { all: unset; cursor: pointer; font-weight: 600; color: var(--h-text); }
  .muted { color: var(--h-text-muted); font-size: 12px; }
  .moves { display: flex; gap: 4px; margin-top: 4px; }
  .moves button { padding: 0 10px; min-height: 28px; }
  .empty { color: var(--h-text-muted); font-size: 12px; padding: 8px 2px; }
  @media (max-width: 600px) { .board { flex-direction: column; overflow-x: visible; overflow-y: auto; } .col { flex: none; min-width: 0; } .moves button { min-height: 36px; min-width: 44px; } }
`

export default {
  activate(ctx) {
    ctx.ui.addView({
      id: 'board',
      title: 'Pipeline',
      render(el) {
        const style = document.createElement('style')
        style.textContent = STYLE
        const board = document.createElement('div')
        board.className = 'board'
        el.replaceChildren(style, board)
        let focusPath = null

        const move = async (path, by) => {
          const note = ctx.vault.get(path)
          const at = COLUMNS.indexOf(String(note?.frontmatter[PROPERTY] ?? COLUMNS[0]))
          const next = COLUMNS[Math.min(COLUMNS.length - 1, Math.max(0, at + by))]
          if (next === COLUMNS[at]) return
          focusPath = path
          // Changes only the stage line. The board draws again from the vault event that follows
          await ctx.vaultWrite.setProperties(path, { [PROPERTY]: next })
        }

        const draw = () => {
          const people = ctx.vault.notes().filter((n) => n.folder === FOLDER)
          board.replaceChildren(
            ...COLUMNS.map((stage, i) => {
              const inStage = people.filter((n) => String(n.frontmatter[PROPERTY] ?? COLUMNS[0]) === stage)
              const total = inStage.reduce((sum, n) => sum + (Number(n.frontmatter.value) || 0), 0)
              const col = document.createElement('section')
              col.className = 'col'
              col.setAttribute('aria-label', stage)
              const h = document.createElement('h2')
              h.append(`${stage[0].toUpperCase()}${stage.slice(1)} (${inStage.length})`)
              const sum = document.createElement('span')
              sum.textContent = money.format(total)
              h.append(sum)
              col.append(h)
              if (!inStage.length) {
                const empty = document.createElement('div')
                empty.className = 'empty'
                empty.textContent = 'No one yet'
                col.append(empty)
              }
              for (const n of inStage) {
                const card = document.createElement('div')
                card.className = 'card'
                const name = document.createElement('button')
                name.type = 'button'
                name.className = 'name'
                name.textContent = n.name
                name.dataset.path = n.path
                // Enter or a click opens the note. [ and ] move it a column
                name.addEventListener('click', () => ctx.workspace.openNote(n.path))
                name.addEventListener('keydown', (e) => {
                  if (e.key === '[' || e.key === ']') {
                    e.preventDefault()
                    void move(n.path, e.key === ']' ? 1 : -1)
                  }
                })
                const company = document.createElement('div')
                company.className = 'muted'
                company.textContent = [plain(n.frontmatter.company), n.frontmatter.value ? money.format(Number(n.frontmatter.value)) : ''].filter(Boolean).join(' · ')
                const nextStep = document.createElement('div')
                nextStep.textContent = plain(n.frontmatter.next_step) || 'No next step'
                nextStep.className = n.frontmatter.next_step ? '' : 'muted'
                const moves = document.createElement('div')
                moves.className = 'moves'
                for (const [by, label, text] of [[-1, `Move ${n.name} back to ${COLUMNS[i - 1]}`, '←'], [1, `Move ${n.name} on to ${COLUMNS[i + 1]}`, '→']]) {
                  if (!COLUMNS[i + by]) continue
                  const b = document.createElement('button')
                  b.type = 'button'
                  b.textContent = text
                  b.setAttribute('aria-label', label)
                  b.title = label
                  b.addEventListener('click', () => void move(n.path, by))
                  moves.append(b)
                }
                card.append(name, company, nextStep, moves)
                col.append(card)
              }
              return col
            }),
          )
          // Keep the keyboard on the card that just moved
          if (focusPath) board.querySelector(`[data-path="${CSS.escape(focusPath)}"]`)?.focus()
          focusPath = null
        }

        draw()
        // Redraw when any note in the folder changes, whoever changed it
        const off = ctx.vault.on((e) => {
          const paths = 'path' in e ? [e.path] : e.type === 'renamed' ? [e.from, e.to] : null
          if (!paths || paths.some((p) => p.startsWith(`${FOLDER}/`))) draw()
        })
        return () => off.dispose()
      },
    })
    ctx.ui.addCommand({ id: 'open', title: 'Open pipeline', run: () => ctx.ui.openView('board') })
  },
}
```

### Reading notes

- `ctx.vault.notes()` is every note, already read, and answers right away. Each has `path` (`"People/Maya Chen.md"`), `name` (`"Maya Chen"`), `title`, `folder` (`"People"`), `frontmatter` (the properties: `{ stage: 'lead', value: 12000 }`), `tags`, `headings`, `links`, `mtime` and `size`.
- Properties come typed as YAML reads them. Numbers are numbers and lists are arrays. Dates and times are text like `"2026-12-01"` and `"2026-12-09T08:14"`: sort them as text, or `Date.parse` them. A link is the text `"[[Northwind]]"`.
- `ctx.vault.get(path)` is one of those, or `undefined`.
- `await ctx.vault.read(path)` is a note's Markdown, properties included. You rarely need it for properties: they're in `frontmatter` already. For the text under them: `text.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/, '')`.
- `ctx.vault.on((e) => ...)` runs when any note is created, changed, renamed or deleted, by the person, sync, an agent or your own writes. `notes()` is up to date by then, so a view just draws again. Keep what it returns and call `dispose()` in your view's cleanup.

### Changing notes

- `await ctx.vaultWrite.setProperties(path, { stage: 'won', next_step: undefined })` changes properties. Only those lines change, so the person's other properties, comments and text stay as they wrote them. `undefined` removes one. Use this instead of editing the text yourself.
- It refuses when the note is missing, or when a property is spread over lines in a shape it can't change one line at a time. The message says which: show it to the person.
- `notes()` catches up a moment after it resolves. Draw again from `ctx.vault.on`, as the example does, or hide the item yourself straight away.
- `await ctx.vaultWrite.update(path, (text) => ...)` changes the text from what it says right now, and `append` adds to the end ([Safe writes](#safe-writes)).
- `await ctx.vaultWrite.create('People', 'Ana Silva', '---\nstage: lead\n---\n')` makes a new note and returns its path.

### Opening notes and screens

- `ctx.workspace.openNote(path)` opens a note in the editor, `ctx.workspace.openLink('Northwind')` follows a link the way `[[Northwind]]` does.
- `ctx.ui.openView(id, arg)` opens one of your views. `arg` is optional. Register a command that opens it, or nobody can find it.

### Looks and keys

A view is a page of its own inside a sandboxed frame. Hatch fills in its theme there, so these work in light and dark without anything from you:

- Buttons, fields and selects already look like Hatch's.
- Colors: `var(--h-text)`, `var(--h-text-muted)`, `var(--h-bg)`, `var(--h-bg-subtle)`, `var(--h-surface)`, `var(--h-surface-hover)`, `var(--h-border)`, `var(--h-accent)`, `var(--h-accent-soft)`, `var(--h-focus)`, `var(--h-danger)`. Never a raw color.
- The font is Hatch's already. `var(--h-font-ui)` names it.

When a view opens, its frame gets the keyboard:

- If `render` didn't focus something itself, the element `render` got is focused, so a `keydown` listener on it hears every key. If you focus your own element in `render`, that one has the keys instead.
- While a view has focus, Hatch's own shortcuts don't take single keys like `j` or `e`. They all reach your view.
- Make everything clickable a `<button type="button">`, and give icon-only buttons an `aria-label`. Anything you can drag also gets buttons that do the same.
- A view is the full width of the window on a phone, so let columns stack below 600px.

Draw text that comes from notes with `textContent`, never `innerHTML`. Never use a `<form>` or a submit button: forms don't submit inside the sandbox, so handle the button's `click` and the field's Enter key.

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

Hatch provides general plugin hooks so you can build full apps like a chat, task board or tracker on top of a vault. Hatch includes two example apps, [Chat](https://github.com/alexwhitmore/hatchmd/tree/main/examples/plugins/chat) and [Tasks](https://github.com/alexwhitmore/hatchmd/tree/main/examples/plugins/tasks), that you can turn on in Settings, Plugins and copy to start your own.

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

Any data can go in a note: what's on your tailnet, CI runners, a database's numbers, an API that needs your key. A plugin answers JSON, and components and charts pick values out of it the way they do from a web address ([components](components.md#data-from-plugins)). [`examples/fleet`](https://github.com/alexwhitmore/hatchmd/tree/main/examples/fleet) is a complete one: a dashboard of machines and GitHub runners. [`examples/finance`](https://github.com/alexwhitmore/hatchmd/tree/main/examples/finance) is another, which reads files in the vault (bank CSV, OFX and Plaid exports) instead of running anything.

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

- The [Plugin API reference](plugin-api.md) lists every part of `ctx`, with what each call takes and returns. Hand it to your coding agent with this page.
- In the Hatch repo, the same text is TSDoc on every export of `@hatch/plugin-api`, so it shows in editor hovers, with an `@example` to copy on the main entry points.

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

`api` is the plugin API the plugin was written for (1 today, and 1 when left out). A plugin for a newer API than the app's, or one asking for a permission the app doesn't have, shows why in Settings and doesn't load, rather than running half working.

`main.js` is a plain ES module whose default export has an `activate(ctx)` function. [A complete plugin, start to finish](#a-complete-plugin-start-to-finish) is one to copy. The demo vault has a smaller one, a word goal in the status bar, in [`fixtures/demo-vault/.hatch/plugins/word-goal`](https://github.com/alexwhitmore/hatchmd/tree/main/fixtures/demo-vault/.hatch/plugins/word-goal).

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
