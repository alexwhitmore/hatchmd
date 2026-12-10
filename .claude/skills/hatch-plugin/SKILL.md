---
name: hatch-plugin
description: Use when writing, changing or fixing a Hatch plugin (a folder in a vault's .hatch/plugins/, or a built-in one in packages/plugins), including small apps on Hatch like a chat, a board or a tracker. Gives the shape, the permissions, the hooks and two complete examples to copy.
---

# Writing a Hatch plugin

A plugin is two files in a vault. Copy the closest example, then change it.

```
.hatch/plugins/<id>/manifest.json
.hatch/plugins/<id>/main.js
.hatch/plugins/<id>/AGENTS.md     optional: the note formats it writes, for agents
```

## 1. Start from an example

Read the one closest to what you're making, all of it. Both are short and commented.

| You're making | Copy |
|---|---|
| A screen with live updates and messages (chat, comments, a feed) | `examples/plugins/chat/` |
| A board of notes by one property (a CRM, a reading list, hiring) | `examples/plugins/pipeline/` (the guide's complete plugin) |
| A board with live moves and AI chat tools (tasks) | `examples/plugins/tasks/` |
| A status bar item or a command on the open note | `fixtures/demo-vault/.hatch/plugins/word-goal/` |
| Live data in notes from an API, a command or a key (a dashboard) | `examples/fleet/.hatch/plugins/fleet/` |

## 2. Rules that keep it working

- `main.js` is one plain ES module: `export default { activate(ctx) { ... } }`. No `import` lines (it runs in a sandbox frame with no other files). No build step.
- `id` in `manifest.json` is lowercase with dashes and matches the folder name.
- List only the permissions you use. `ctx.vault`, `ctx.ui` and the rest exist only when their permission is listed.
- Keep data in notes, as Markdown with frontmatter properties. Never invent a database file. Obsidian must still open everything you write.
- Read properties from `ctx.vault.notes()` / `get(path)`: each note has `frontmatter` already parsed (community plugins get no `text`; use `await ctx.vault.read(path)`). Change properties with `ctx.vaultWrite.setProperties(path, { key: value })`, never by editing the YAML yourself. Change text with `ctx.vaultWrite.append` (add to the end) or `ctx.vaultWrite.update` (change from the current text). Use `write` only for a note you just made. Never write files whose name starts with a dot.
- Draw user text with `textContent`, never `innerHTML`. `innerHTML` is only for your own fixed markup.
- Use theme colors in CSS: `var(--h-text)`, `var(--h-text-muted)`, `var(--h-border)`, `var(--h-surface)`, `var(--h-surface-hover)`, `var(--h-bg-subtle)`, `var(--h-accent-soft)`, `var(--h-focus)`. Never a raw color. Then light and dark both work.
- Never use `<form>` or a submit button: forms don't submit inside the sandbox. Handle the button's `click` and the field's Enter key yourself.
- Everything clickable is a `<button type="button">`. Give icon-only buttons an `aria-label`. Anything you can drag also has buttons that do the same.
- Push nothing onto `ctx.subscriptions` by hand unless you made it yourself. Everything `add*` returns is cleaned up when the plugin is turned off.

## 3. Permissions and what they give

| Permission | You get |
|---|---|
| `ui` | `ctx.ui`: `addCommand`, `addPanel`, `addView`, `openView`, `addStatusItem`, `addSettingsTab`, `addTheme` |
| `vault:read` | `ctx.vault`: `notes()`, `get(path)`, `read(path)`, `search`, `backlinks`, `on(fn)` |
| `vault:write` | `ctx.vaultWrite`: everything in `vault`, plus `create`, `append`, `update`, `setProperties`, `write` |
| `live` | `ctx.live.channel(name)`: `send(json)`, `on(fn)`, `peers()`, `onPeers(fn)` |
| `agent` | `ctx.agent`: `addTool`, `addInstructions` for Hatch's AI chat |
| `editor` | `ctx.editor.active()`: the open note's text and properties |
| `network` | `fetch` to `https:` addresses |
| `data` | `ctx.data`: `addSource`, `addAction`, `refresh` |
| `local` | `ctx.local`: `run`, `fetch` with a key, `hasSecret`, `available` (desktop app only; the manifest lists the commands and keys) |

In a plugin, `search`, `backlinks`, `resolveLink`, `tags` and `tree` return promises: always `await` them. `notes()` and `get()` don't.

## 4. The hooks for building an app

**A screen** (`ui`): `ctx.ui.addView({ id: 'board', title: 'Tasks', render(el, { arg }) { ...; return cleanup } })`. Open it with `ctx.ui.openView('board', 'Projects')`. `arg` is what the screen shows (a folder, a channel) and goes in the address. Add a command that opens it, or nobody can find it.

**Live updates** (`live`): `const room = ctx.live.channel('general')`. `room.send({ type: 'posted' })` reaches everyone else who has that channel open, up to 16 KB of JSON. Nothing is stored: write the record to a note first, then send a small message saying what changed. Others redraw from the vault, or show the change right away.

**Safe writes** (`vault:write`):
```js
await ctx.vaultWrite.append('Log.md', '\n- Done\n')
await ctx.vaultWrite.update(path, (text) => (text === null ? null : text.replace('status: todo', 'status: done')))
```
Return `null` from `update` to write nothing.

**The AI chat** (`agent`):
```js
ctx.agent.addTool({
  name: 'create_task',                       // lowercase_with_underscores
  description: 'Make a task with the next free id.',
  parameters: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] },
  run: async ({ title }) => `Created ${title}`, // return text for the model, throw to report a problem
})
ctx.agent.addInstructions('Tasks are notes in Tasks/. Use tasks__create_task to make one.')
```
The chat sees the tool as `<plugin id>__<name>`. Also write `AGENTS.md` beside the manifest with the exact note format: agents outside Hatch read it through the MCP `vault_guide` and use plain note tools.

**Data in notes** (`data`, plus `site` for components):
```js
ctx.data.addSource({ name: 'stars', title: 'Stars', async read({ repo }) { return { stars: 12 } } }) // JSON, 128 KB max
ctx.data.addAction({ name: 'star', title: 'Star this repo', confirm: 'Star {repo}?', async run({ repo }) {} })
ctx.site.addComponent({ name: 'my-stars', source: YAML }) // its data: { source: myplugin/stars?repo={{repo}} }
```
A source is private to the plugin's own components unless `public: true` (charts read public ones only). A button runs an action with `data-hb-action="myplugin/star?repo={{repo}}"`, with no `title` (the tooltip is the action's). After an action the plugin's sources are read again. Give every source a `sample=yes` mode so the component can be seen without real data. Commands and keys go in the manifest's `local` block, with typed arguments (`host`, `number`, `word`); never a shell or an interpreter. The full rules are in `docs/plugins.md`, Data sources.

## 5. Check it

1. `node --check main.js` (copy it to a `.mjs` name first) catches syntax errors.
2. Turn it on in Settings, Plugins. An error shows next to its name there.
3. Open its screen in light and dark, and at phone width.
4. Inside the Hatch repo, a plugin in `examples/plugins/` also gets a test in `packages/plugin-api/src/examples.test.ts`: load it and call its agent tools against a `MemoryFileSystem` vault. Run `npx vitest run packages/plugin-api`.

The full API with every type is `docs/plugin-api.md` (made from `packages/plugin-api/src/types.ts` by `scripts/build-plugin-reference.ts`: change the TSDoc, then run it). The guide for people is `docs/plugins.md`.
