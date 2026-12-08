# Everything Hatch does

Look up every feature in Hatch by area, with links to the full guide for each one. For what Hatch doesn't do, see [capabilities](capabilities.md).

## Writing

- **Your files, untouched.** Opening a note never changes it. Editing a block rewrites only that block. Inline HTML, math, footnotes and reference links are kept exactly as typed.
- **Safe saves.** Edits from agents or other apps are merged in. A real conflict keeps both versions. Failed saves retry instead of disappearing.
- **Obsidian compatible.** Wikilinks, embeds, callouts, tasks, tags, tables and frontmatter.
- **Page layout and panels.** Add page icons, covers, folder icons and editable tables, and use the Slash menu, Outline panel, Backlinks panel and Tags panel.
- **Images.** Images go next to the note in `Note.assets/`, not in your file tree. Drag a corner to resize (saved the Obsidian way, `|300`), double-click to see full size and step through the note's pictures with the arrows or a swipe, and use Attachments to spot and clean up unused files.
- **Embeds.** `![[Note]]` and `![[Note#Heading]]` show that note in place, in the app and on published sites. Videos, maps and Figma files embed from a link, and load only when clicked.
- **Math and diagrams.** `$math$` renders with KaTeX and ```` ```mermaid ```` blocks become diagrams. Both are edited as source and loaded only when a note uses them.
- **Components.** Charts, progress bars, tabs, buttons, a table of contents and forms, written as fenced blocks. Suggestions come up as you type, and problems are marked on their line. See [components](components.md).
- **Templates.** Notes in a templates folder, filled in with `{{title}}`, `{{date}}` and `{{time}}`. Start a note from one, or insert one with `/template`. The folder setting is Obsidian's, so both apps share it. A collection's New button makes a note that already matches the view.
- **Template gallery.** Ready-made templates, collections (projects, reading list, contacts, habits, content) and pages. Its setups add a whole way of working in one folder, with notes, collections and templates that link up: a second brain (projects, areas, resources, archive), goals with to-dos and a focus session log, a Zettelkasten, a daily journal with mood and sleep, and a student planner. A new vault's start screen offers them too.
- **Themes.** Seven built in, and a theme studio for making your own from three colors. Themes are small JSON files, and Hatch keeps them readable (WCAG AA) automatically.

## Organizing

- **Collections.** Notes gathered by a rule, shown as a table, cards, a list, a board, a calendar or a chart, with filters, formulas, sorting, grouping and summaries. Edit a note's properties right in the table. They're saved as Obsidian `.base` files, so Obsidian opens them too. See [Collections](bases.md).
- **Canvas.** Boards of cards, notes, images and links joined by arrows. They're saved as `.canvas` files (JSON Canvas), so they open in Obsidian too.
- **Graph view.** See the notes around the one you're reading, or the whole vault. The graph also comes as a keyboard-friendly list.
- **Version history.** Every note keeps older versions on this device. Compare, copy or restore one from the History panel. No setup needed. See [history](history.md).
- **Git backup.** Back up a vault to a private GitHub repo on a schedule, see how a note changed, and restore an older version. Its backups show in the same History panel. It's a backup, not sync.
- **Import** from Notion, Evernote, Apple Notes and OneNote (HTML), and Markdown folders. Links and images come along.

## Agents

- **Agents.** A Model Context Protocol (MCP) server gives Claude Code, Codex, Cursor and your own agents search, read and write over a vault, and they follow the filing rules in its `AGENTS.md`. See [Connect an agent](mcp.md).
- **The chat.** Ask about your notes with your own key or a local coding agent. Every change it suggests is a diff you keep or undo. See [The chat](ai.md).
- **Agent memory and browser agents.** Vault tools for apps built on Vercel's AI SDK ([AI SDK](ai-sdk.md)), and tools for browser-based AI ([WebMCP](webmcp.md)).
- **Agent sessions** (desktop). A board of the Claude Code, Codex and Grok sessions running on your computer, with the ones waiting on you first and a warning when two change the same files. Search every session, copy a hand-off for the next agent, and turn corrections you keep repeating into rules for all of them. Hatch only reads the folders you choose. Secrets are stripped out, and saved session data is encrypted. See [sessions](sessions.md).

## Sync and sharing

- **Optional accounts.** Writing never needs an account.
- **End-to-end encrypted sync** (optional per vault). Sign in to keep a vault the same on every device. When two devices edit the same note, both versions are kept. Notes deleted on another device go to `.trash/`. If an unusually large number of files disappear at once, Hatch waits for you before deleting them anywhere else.
- **Shared vaults.** Invite people by email to a synced vault, each as someone who can view, edit or manage (invite and remove editors and viewers). You get a link to send them, and they accept from their own account by opening it or after confirming their address, then read and edit it on their devices, live when you both have a note open. A workspace's owners and admins manage its vaults. Encrypted vaults stay encrypted: you share the passphrase separately.
- **Folder access.** Give someone, or everyone, a different role in one folder (edit, view or hidden), and a **guest** sees only the folders opened to them. The server enforces it on every file, history and live note, and a renamed folder keeps its rules. Plain vaults only: in an encrypted one anyone with the passphrase reads every file. Apps built on Hatch can read the same people and roles through `@hatchmd/sync`.
- **Live editing.** Open the same note on two devices and edit it together, with cursors. End-to-end encrypted when the vault is. See [live](live.md).

## Publishing

Turn chosen notes in a Hatch vault into static or hosted websites:

- **Sites.** Publish a vault as a docs site, blog or portfolio. Download it as static files for any host, or host it on your Hatch server for anyone, anyone with the link, or only people you invite. Only the notes you pick leave the vault.
- **Email updates and SEO.** Readers can subscribe by email (with a confirm step), and you can send a post to them, with a one-click unsubscribe in every email. Every page gets link previews, and with a public address, canonical links, structured data, a sitemap and robots rules. `noindex: true` in a note keeps it out of search.
- **Careers pages and boards.** Publish job posts as a careers site with an application form. Applications come into the vault as candidate notes with their resumes, and the server copy is deleted. Any folder opens as a board, with cards grouped by a property like `stage`, and moving a card updates the note.
- **Roadmaps and forms.** Publish a roadmap from notes with a `status` property. Visitors upvote and suggest ideas, and vote counts come back into each note. Any note can hold a ```` ```form ```` block that becomes a form on the published site, and each response arrives in the vault as a private note.

## Apps and platforms

- **One codebase** for web, desktop (Electron) and mobile (Capacitor).
- **Opens at once.** The web app keeps your vault in the browser and opens it with no loading screen on later visits, even offline.
- **Plugins.** Every built-in feature is a plugin on the same typed API community plugins use. Community plugins run in sandboxed frames. They can't reach the app, your keys or the network unless they ask, and they have to ask again if their code changes.
