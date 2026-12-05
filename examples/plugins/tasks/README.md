# Tasks

A board for a folder of notes. Each note with a `status` property is a card, each status a column.

- **Use it:** turn on Tasks in Settings, Plugins (Hatch lists it in every vault). To change it, copy this folder to `.hatch/plugins/tasks` in your vault, and your copy takes its place. Open it from the palette with "Open tasks board". It shows `Tasks/`. Other folders open with `ctx.ui.openView('board', 'Projects/Cabin')` or the address `/view/tasks/board/Projects/Cabin`.
- **Move cards** by dragging them, or with the arrow buttons on each card (keyboard and screen readers).
- **Live:** a move shows on everyone's board as it happens, before the note itself syncs.
- **AI:** Hatch's chat gets `list_tasks`, `create_task` and `move_task`. Agents outside Hatch read [AGENTS.md](AGENTS.md) through the MCP `vault_guide`.

## How it's built

`main.js` is one plain ES module. A task is only a note, so the plugin reads `ctx.vault.notes()` and changes one property with `ctx.vaultWrite.update`, which never loses a change made at the same moment. See `docs/plugins.md` for the whole API.
