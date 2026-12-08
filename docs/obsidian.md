# Coming from Obsidian

Point Hatch at your Obsidian vault and it opens as it is. Nothing is converted or moved, and you can keep using both apps on the same folder.

## Obsidian features that work in Hatch

| In Obsidian | In Hatch |
|---|---|
| Wikilinks, `[[Note#Heading]]`, `[[Note\|label]]` | The same, with suggestions as you type `[[` |
| Embeds, `![[Note]]` and `![[picture.png\|300]]` | Shown in place. Resizing a picture saves the width as `![[picture.png\|300]]` |
| Callouts, tasks, tags, tables, footnotes, math | The same Markdown, rendered the same way |
| Properties (frontmatter) and their types in `.obsidian/types.json` | Edited above the note, with the same types |
| Bases (`.base` files) | Collections: tables, cards, lists, boards and charts. See [Collections](bases.md) |
| Canvas (`.canvas` files, JSON Canvas) | The same files, edited in Hatch's canvas |
| The templates folder in `.obsidian/templates.json` | The same setting, so both apps use one folder |
| Bookmarks in `.obsidian/bookmarks.json` | Read and kept |

## What's different

- **Saves are careful.** Hatch never rewrites a file you didn't change, and editing one block rewrites only that block. Inline HTML, odd spacing and anything it doesn't understand stay exactly as typed. Two apps open on the same vault won't fight over formatting.
- **Pictures go next to the note** in a `<Note name>.assets/` folder beside the note, so they don't fill your file tree. Obsidian reads them like any other picture.
- **Obsidian's community plugins don't run in Hatch.** Hatch has its own plugin API, and its own features use it too. See [Writing a Hatch plugin](plugins.md).
- **Settings in `.obsidian/`** that Hatch doesn't use are left alone.

## What Hatch adds

- **Agents.** An MCP server gives Claude Code, Codex, Cursor and your own agents search, read and write over the vault. See [Connect an agent](mcp.md).
- **A chat that proposes edits.** It shows each change as a diff to keep or undo. See [The chat](ai.md).
- **Publishing.** Any folder becomes a blog, docs site or portfolio. See [Site templates and style](site-templates.md).
- **Components.** Charts, tabs, steps and forms, written as fenced blocks that still read fine in Obsidian. See [Components](components.md).
- **Sync and sharing** from a server you can run yourself, end-to-end encrypted if you want it. See [Live editing](live.md).
