# Extension API: building apps on Hatch

Hatch can't have every feature everyone wants. Like Vite, it should have a small set of hooks that other people's code plugs into, so what they build feels like part of Hatch. This plan turns the platform gap list from building Team (`docs/reviews/review-platform-1.md`, on the `apps/team` branch) into that set of hooks.

## What we borrow from Vite and Rollup

- **One plugin shape.** A plugin is an object with a name and hooks. Built-in features use the same shape (Hatch already does this: the outline, tags and chat are plugins).
- **Few hooks, each general.** Vite has about a dozen hooks and people build everything with them. Each hook here has to serve many plugins, not one feature.
- **Plain data at the edges.** Hooks take and return JSON, so the same plugin runs in the app or in the sandbox, and a model can write one from an example.
- **Examples over reference.** Vite's plugin ecosystem grew from copying small real plugins. So the reference plugins here are short, complete and commented, written to be handed to an agent.

## What Hatch already had

`@hatch/plugin-api`: commands, side panels, status items, settings tabs, themes, editor extensions, site components and looks, vault read and write, and a sandbox for community plugins with permissions people agree to. That covers notes-app plugins. It doesn't cover an app like Team: a whole screen of its own, live updates between people, safe concurrent writes and teaching agents its formats.

## The new hooks (v1)

Four additions, all on the existing `ctx`, all working in the sandbox too.

| Hook | Permission | Gap it closes |
|---|---|---|
| `ctx.ui.addView` and `ctx.ui.openView` | `ui` | A plugin's own screen in the main area, with its own address (`/view/<plugin>/<view>/<arg>`), Back and Forward |
| `ctx.live.channel(name)` | `live` | 1: a general realtime channel (chat, presence, board updates), not only note editing |
| `ctx.agent.addTool` and `ctx.agent.addInstructions` | `agent` | 8: the chat learns an app's actions and formats. Plus `.hatch/plugins/<id>/AGENTS.md` shows in the MCP `vault_guide`, so outside agents learn them too |
| `ctx.vaultWrite.append` and `ctx.vaultWrite.update` | `vault:write` | 14: adding to a note and read-change-write without racing other writers or an open editor |

### Views

```ts
ctx.ui.addView({
  id: 'board',
  title: 'Tasks',
  icon: 'check',
  render(el, { arg }) { /* draw, return a cleanup */ },
})
ctx.ui.openView('board', 'Projects/Cabin')
```

A view sits in `activePath` as `/view:<plugin>:<id>` plus an optional `/<arg>`, like boards and Sessions do, so the address, Back and Forward work with no extra code. In the sandbox a view is a frame that fills the main area.

### Live channels

```ts
const room = ctx.live.channel('general')
room.on((data, from) => draw(data, from.name))
room.send({ typing: true })
room.peers() // [{ id, name, self }]
```

- Messages are small JSON values (up to 16 KB), sent to everyone else in the channel. Nothing is stored: the vault is the record, the channel only says "something changed" or carries what doesn't need keeping (typing, cursors).
- On a synced vault it goes through the server's live rooms, sealed with the vault key for end-to-end encrypted vaults, and channel names are keyed hashes like note rooms. The server only relays.
- Without a server it still reaches other windows on the same device (BroadcastChannel), so a plugin works the same before anyone signs in.
- Channels belong to the plugin: the room name includes the plugin id, so two plugins can't read each other's channels.

### Agent tools

```ts
ctx.agent.addTool({
  name: 'post_message',
  description: 'Post a message to a chat channel',
  parameters: { type: 'object', properties: { channel: { type: 'string' }, text: { type: 'string' } }, required: ['channel', 'text'] },
  run: async ({ channel, text }) => `Posted to ${channel}`,
})
ctx.agent.addInstructions('Chat lives in Chat/<channel>/<day>.md. Use post_message to write there.')
```

- Tools show in Hatch's chat as `<plugin>__<name>`, next to the vault tools, and each call shows in the conversation like the others.
- Agents outside Hatch (MCP) can't run plugin code. For them a community plugin puts an `AGENTS.md` beside its `manifest.json`, and `vault_guide` includes it, so they can follow the plugin's formats with the plain note tools.

### Safe writes

```ts
await ctx.vaultWrite.append('Chat/general/2026-12-04.md', '\n###### Alex · 09:12 ^m-1\nHello\n')
await ctx.vaultWrite.update('Projects/Cabin/CAB-3.md', (text) => text?.replace('status: todo', 'status: done') ?? null)
```

- Both read the note as it is right now (an open editor's unsaved text included), then write. Writes from all plugins and the chat go one at a time, so two appends never lose one.
- `update` returning `null` or the same text writes nothing. A note open in the editor takes the new text like any outside change.

## Reference plugins

Community plugins, plain JavaScript, no build step, in `examples/plugins/`. Copy a folder into a vault's `.hatch/plugins/` and turn it on. Each has a README and an `AGENTS.md` (the formats it writes, for agents).

- **Chat**: channels as notes (`Chat/<channel>/<YYYY-MM-DD>.md`, the same format as Team), a view per channel, live updates and "typing" over a channel, and a `post_message` agent tool.
- **Tasks**: a board of notes with a `status` property in a folder, drag between columns, new task with the next id, live refresh over a channel, and `create_task` and `move_task` agent tools.

`.claude/skills/hatch-plugin/SKILL.md` and `docs/plugins.md` teach writing a plugin from these, clear enough for Haiku-class models.

## Not in v1

Listed so the API stays small. Each is a candidate once a real plugin needs it.

- A reusable sync client (gap 2). Plugins don't need it: their notes sync with the vault. Separate apps like Team do, and it's a package extraction, not a hook.
- MCP tools from plugins. Plugin code runs in the app, MCP runs beside the vault. `AGENTS.md` covers the formats meanwhile.
- A shared UI kit inside sandbox frames beyond the base styles. Frames get the theme's tokens and styled buttons and fields.
- Per-folder permissions, a people model, file watching on the web, incremental indexing (gaps 5, 6, 10, 11, 13).

## Review

An independent review (a different model, reading the code) found 13 problems. Fixed:

- Two users of one channel on a device (a view and an agent tool) took each other's server room. Each key now has one shared hub on the device, which counts its users, and every listener gets each message once.
- A channel opened before sync started (a view restored at start) stayed on the device for good. The hub now follows signing in, linking and unlocking.
- Messages near the limit could be dropped by the server once sealed. The limit is now 16 KB of UTF-8, and the server allows the sealed worst case.
- Sends while the connection was opening were lost. They wait until the room is joined.
- A plugin could flood the connection that live notes share. Each plugin gets 20 sends a second (40 at once) and 10 channels, all plugins together 50 a second.
- An append to a note that failed to read replaced it. A note that's there but can't be read now stops the write, and the text from before goes to History.
- The `agent` permission understated what it allows. Its text now says the chat can pass what you ask it to the plugin, and its tools change notes without asking.
- Two plugins could end up with the same tool name, or one longer than models take. Both are refused.
- A sandboxed plugin could call `openView` in a loop. It's limited to once a second.
- Tasks: two quick creates could share an id, any status could be written, and a drop could change a note outside the board. All three are checked now.

Left as they are:

- `vaultWrite.write` doesn't refuse hidden paths, as before this work. `append` and `update` do.
- `vault_guide` includes a plugin's `AGENTS.md` whether or not the plugin is on, since that choice is per device and MCP reads the files.
