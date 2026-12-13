# What Hatch can do

Check whether Hatch supports a feature before you start, see what it does not do (lines that start with **No**), and open the guide with the details. Anything this page doesn't mention, Hatch doesn't do today.

AI tools read this page through the `about_hatch` tool (in the MCP server and the app's chat), so agents answer questions about Hatch from the same list.

## What Hatch is
A notes app for people and their agents. Notes are plain Markdown files in a folder the person owns.
Words: overview, about, product, notes app, markdown, obsidian alternative, notion alternative, open source, license, price
Guides: [README.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/README.md)

- Notes are Markdown files with YAML properties in a folder (a vault). Obsidian opens the same vault.
- Runs on the web, as a desktop app (macOS, Windows, Linux) and on phones, from one TypeScript codebase.
- Writing never needs an account. Sync, sharing, live editing and publishing come from an optional server, which anyone can run themselves.
- Agents (Claude Code, Codex, Cursor and others) read and write the same vault through an MCP server, and the built-in chat proposes edits as diffs.
- Open source: the app and packages are MIT. The pieces are on npm under `@hatchmd`.
- **No**: Hatch is not a hosted database or a team chat like Slack.

## Writing and the editor
A Markdown editor that keeps your files exactly as you wrote them.
Words: editor, write, format, markdown, wikilinks, links, template gallery, planner, habit tracker, travel, trip, reading list, meal plan, recipes, budget, backlinks, embeds, callouts, tasks, checklists, todo, tables, math, latex, katex, mermaid, diagrams, code blocks, highlight, slash menu, icons, covers, columns, images, video, youtube, figma, daily notes, templates, outline, headings, word count, page width, full width, wide note, dashboard, attention map, focus, where my time went, neglected areas, weekly review
Guides: [components.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/components.md), [tree.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/tree.md), [attention.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/attention.md)

- Wikilinks `[[Note]]`, embeds `![[Note]]` and `![[Note#Heading]]`, callouts, tasks, tags, tables (edited in place), frontmatter, footnotes.
- Opening a note never changes it. Editing a block rewrites only that block. Inline HTML and odd Markdown are kept as typed.
- The Slash menu (`/`), the Selection toolbar over selected text, page icons and covers, columns, and side-by-side pictures. `width: full` (or `wide`, `narrow`) in a note's properties sets that note's width, so a dashboard can use the whole window.
- Math with KaTeX (`$x^2$`) and Mermaid diagrams, loaded only when a note uses them.
- Pictures go beside the note in `Note.assets/`. Resize by dragging a corner. YouTube, Vimeo, Loom, Figma, Google Maps, CodePen and Spotify embed from a link.
- Templates with `{{title}}`, `{{date}}`, `{{time}}`, a template gallery, and daily notes. The gallery's setups start a whole system with example notes: a second brain (PARA), goals with focus sessions, a Zettelkasten, a daily journal with mood tracking, a student planner, and everyday ones: a weekly planner, a habit tracker, a travel planner, a reading list, a meal planner and a budget. Their examples are dated around the day they're added.
- Outline, backlinks and tags panels, and a graph of linked notes (also as a keyboard-friendly list).
- An attention map (the Attention panel): where the work in the vault went over the last 7, 14 or 30 days, by area (top folder or an `area` property), yours and your agents', and which areas got none, in one plain sentence on top. See [attention.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/attention.md).
- **No**: Templater syntax, colored highlights beyond `==text==`, or a fixed Word-style toolbar.

## Components in notes
Charts, forms, tabs and other blocks written as fenced code in a note.
Words: blocks, components, total row, sum, currency, chart colors, show more, pagination, load more, long list, chart, graph, bar chart, progress, tabs, button, form, table of contents, toc, page list, custom block, widget, live data, github stars, api data, json, refresh
Guides: [components.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/components.md)

- Built in: chart, progress, tabs, steps, columns, cards, button, toc (table of contents), form, posts (a list of posts), pages (a folder's notes as nested links that follow the folder), files, sketch, preview, demo and prompt (a prompt readers hand to their AI agent, with a copy button and Open in Claude Code, Codex or Cursor links). Each is a fenced block, with suggestions as you type and problems marked on their line.
- Sketches: plain lines like `idea -> draft -> ship` drawn as a hand-drawn diagram (boxes, arrows, handwriting) that draws itself in, in the theme's colors.
- Your own components (a carousel, a pull quote) as YAML files in `.hatch/components/`. They are data with checked CSS, never code.
- Charts write numbers as money or percents (`format: currency`, `currency: EUR`, `format: percent`) and take a color per series (`colors: [default, teal]`). Tables get a Total row that adds up each column of numbers as you type (Add total row, or a last row starting with Total).
- Long tables and feeds in your own components show a part at a time with a Show more button (`more: rows` in the file, 50 at a time, up to 1,000 items), in notes and on published sites. No pagination.
- Charts can read their numbers from a collection instead of copied values.
- Built-in components have settings for the common changes, so a near fit needs a setting, not a new component: tabs `sync` (which tabs switch together, or `off`) and `open` (the tab shown first), steps `start`, cards `look` and `cols`, pages `look`, chart `type`, button `style`, form `align`. The `components` tool lists every setting.
- Live data: your own components can show current values from any public JSON address (a repo's stars, a status page), read in notes, at build, and again on Cloudflare Pages as pages go out (`data:` in the component file, `every: 1h`). Keys stay in environment variables, never the vault.
- Charts read live data too: `url` plus `x` and `y` paths into the answer, like a package's daily downloads, with `last: 30` to keep the latest part of a long list.
- Any data from a plugin: components and charts read a plugin's source (`data: { source: fleet/hosts }`) in the app, every 30 seconds or more, and buttons run its actions.
- In the desktop app a plugin can run the commands its manifest lists (tailscale, ssh, gh) and use keys you give it, after you approve each command line.
- Plugin examples: a dashboard of machines and GitHub runners (`examples/fleet`), and personal finance from bank exports in the vault, with accounts, net worth, spending, a budget and transactions (`examples/finance`).
- Sites hosted by Hatch keep live values current too, read by the server from public addresses only. Sources that need a key keep the values from publishing there.
- **No**: components that run your own JavaScript, or settings that pass in behavior (code) for a built-in one.

## Files, folders and search
The file tree, moving things safely, and fast search.
Words: file tree, folders, sidebar, move, rename, delete, trash, search, find, full text, search filters, search operators, tags, tag colors, attachments, links survive rename, command palette, keyboard shortcuts, hotkeys
Guides: [tree.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/tree.md), [navigation.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/navigation.md)

- Drag to move notes and folders. Renaming or moving updates links, and old links and paths keep working afterwards (`.hatch/moves.jsonl`).
- Ranked full-text search across titles, tags and text, and a command palette (Ctrl or Cmd K). Filters narrow it and are colored as you type: `#work` or `tag:work`, `path:Projects`, `file:plan`, a property like `status:done` or `[status]`, `"exact words"`, and `-` in front to leave notes out. Agents' `search_notes` takes the same filters.
- Tag colors, folder icons, an Attachments panel that finds unused files.
- Every keyboard shortcut can be changed in Settings, Hotkeys. Picking one that another app takes for the whole system (1Password, Raycast, Alfred, Spotlight) is allowed, with a warning. Toggle sidebar is ⌃⌘S on a Mac and Ctrl+Shift+\ elsewhere, since 1Password owns ⌘\ and Ctrl+\.
- Every open note, panel and search is in the address, so back, forward and shared links work.

## Collections, boards and spreadsheets
Notes as tables, boards, calendars and charts, plus Excel and CSV.
Words: database, collections, bases, obsidian bases, table view, kanban, board, calendar, chart view, filter, sort, group, formulas, properties, spreadsheet, excel, xlsx, csv, google sheets, grid, airtable, notion database
Guides: [bases.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/bases.md), [spreadsheets.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/spreadsheets.md)

- Collections are Obsidian Bases (`.base` files): table, cards, list, board, calendar and chart views with filters, formulas, sorting, grouping and summaries.
- Edit a note's properties right in the table. Any folder opens as a board, and moving a card changes the note.
- Import Excel, CSV or a Google Sheets link as a collection, one note (a plan or schedule keeps its headings, notes and tables) or a CSV file, from the + menu in the sidebar.
- CSV and TSV files open in a fast grid (a million rows): sort, filter, type in cells, copy and paste, add or delete rows and columns, undo. Changes save back to the file. The chat can propose cell edits too.
- **No**: Excel formulas, charts inside the grid, or a map view.
- Reads and keeps property types from `.obsidian/types.json`.

## Canvas
Boards of cards, notes, pictures and links joined by arrows.
Words: canvas, whiteboard, mind map, infinite canvas, json canvas, cards, arrows, miro
Guides: [README.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/README.md)

- Saved as `.canvas` files (JSON Canvas), so Obsidian opens them too.
- **No**: freehand drawing or handwriting.

## Slides
Any note can be presented as slides.
Words: slides, presentation, deck, present, powerpoint, pptx, keynote, speaker notes
Guides: [slides.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/slides.md)

- `slides: true` in a note's properties makes it a deck. `---` starts a slide, `Note:` starts speaker notes. Layouts are picked from what each slide holds.
- Present full screen, export as PowerPoint or PDF, and publish a deck on a site.
- **No**: animations, transitions or hand-placed layouts.

## Import and export
Bring notes in from other apps, and take them out as Word or PDF.
Words: import, migrate, notion, evernote, apple notes, onenote, obsidian, markdown folder, docs site import, export, word, docx, pdf, html, backup
Guides: [export.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/export.md), [spreadsheets.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/spreadsheets.md), [migrate-docs.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/migrate-docs.md)

- Import from Notion (Markdown or HTML export), Evernote, Apple Notes and OneNote (HTML), and Markdown folders, with links and images.
- An Obsidian vault opens as it is, no import needed.
- Import a docs site from Mintlify, Fumadocs, Docusaurus, Starlight or VitePress.
- Export a note as a Word file or a PDF. Slides export as PowerPoint or PDF. Sites download as static files.
- **No**: import from Roam, Logseq, Bear or Google Docs, or live two-way sync with Notion.

## History and backup
Older versions of every note, and Git backup.
Words: version history, undo, restore, versions, deleted notes, recover, git, github backup, backup
Guides: [history.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/history.md)

- Every note keeps older versions on the device: compare, copy or restore, and bring back deleted notes. No setup.
- Up to 100 versions per note for 60 days, about 50 MB in all. They stay on the device and don't sync.
- Git backup to a private GitHub repo on a schedule, with its versions in the same History panel.
- **No**: Git backup as sync. It only backs up.

## Comments
Comment on text in a note, like a shared document.
Words: comments, annotate, discuss, threads, replies, resolve, review, feedback
Guides: [comments.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/comments.md)

- Select text and add a comment. Threads can be replied to, resolved and deleted.
- Kept in `.hatch/comments/`, never inside the note, so notes stay plain Markdown.
- **No**: mentioning people to notify them.

## Sync, sharing and live editing
Keep a vault the same everywhere, share it with people, and edit together.
Words: sync, devices, cloud, offline, share, invite, team, collaborate, real time, multiplayer, live cursors, encryption, end-to-end, e2ee, roles, permissions, folder access, guest, conflicts
Guides: [live.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/live.md), [security.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/security.md)

- Optional sync with an account. End-to-end encryption per vault. When two devices edit the same note offline, both versions are kept.
- Share a synced vault by email as view, edit or manage. Folder rules give someone a different role in one folder, or hide it.
- Live editing with cursors when two people or devices have the same note open, encrypted when the vault is.
- The web app works offline and opens with no loading screen.
- **No**: sync through iCloud, Dropbox or Obsidian Sync from inside Hatch (any of them can still sync the folder itself).

## Workspaces and enterprise
Accounts for a company: members, single sign-on, provisioning and audit logs.
Words: workspace, organization, company, admin, members, roles, sso, saml, oidc, okta, scim, provisioning, audit log, activity, siem, passkeys, two-factor, 2fa, compliance
Guides: [security.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/security.md)

- Workspaces with owners, admins and members, invites, email domains and workspace vaults.
- Single sign-on (OIDC and SAML) for a verified domain, with an SSO-only option. SCIM user provisioning.
- Workspace activity with filters, CSV and JSON export, retention, and streaming to a SIEM.
- Passkeys, two-step sign-in, and a list of signed-in devices.
- **No**: SOC 2 or other certifications yet.

## Publishing sites
Turn a folder of notes into a website.
Words: publish, website, site, blog, views, page views, docs site, documentation, portfolio, roadmap, careers, jobs, custom domain, newsletter, subscribers, email, rss, seo, analytics, forms, static site, hosting, cloudflare, vercel, netlify
Guides: [site-templates.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/site-templates.md), [docs-sites.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/docs-sites.md), [forms.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/forms.md), [careers.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/careers.md), [site-announcements.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/site-announcements.md), [view-counts.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/view-counts.md)

- Site kinds: blog, docs site, portfolio, careers site and public roadmap. Only the notes you pick leave the vault.
- Host on your Hatch server (public, by link, or invite only) or download static files for any host, Cloudflare Pages included.
- Custom domains, email subscribers and sending a post to them, site analytics, view counts on posts, link previews, sitemaps, RSS, SEO tags.
- Templates and typed style settings for a blog's look, a live preview while you write, banners and popups.
- Forms whose responses come back into the vault as notes, with an optional webhook (Zapier, Slack). Roadmaps take votes and ideas.
- Docs sites get search, a table of contents, `llms.txt` and `llms-full.txt`, a Markdown copy of each page, an agent skill that `npx skills add <site>` installs (with `url` set), text for agents only (`> [!agents]`, kept in the Markdown, off the page) or people only (`> [!humans]`), and sidebar icons from an `icon` property.
- **No**: e-commerce, payments on a site, comments on published posts, or a drag-and-drop page builder.

## The AI chat in the app
A chat panel that answers questions about your notes and proposes changes.
Words: ai, chat, assistant, ask ai, gpt, claude, openai, ollama, local model, llm, rewrite, summarize, api key, byok, agent, codex, gemini
Guides: [ai.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/ai.md)

- The Chat panel reads, searches and lists notes, then proposes edits and new notes as diffs you accept or reject. Nothing is written before you accept.
- Bring your own model: an Anthropic key, any OpenAI-compatible service (OpenAI, OpenRouter, Ollama, LM Studio), or on desktop a coding agent you already use (Claude Code, Codex, Gemini CLI).
- API keys stay on your device and go straight to the provider, never through a Hatch server.
- Ask AI in the Selection toolbar rewrites just the selected passage.
- The Chat panel can create components, collections, slides and spreadsheet changes.
- **No**: a built-in model you don't bring yourself, or deleting, moving or renaming notes from an API key provider.

## Agents and MCP
Let any agent read and write the vault.
Words: mcp, agents, claude code, claude desktop, cursor, codex, windsurf, tools, memory, agent memory, ai sdk, vercel, webmcp, browser agent, chatgpt
Guides: [mcp.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/mcp.md), [ai-sdk.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/ai-sdk.md), [webmcp.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/webmcp.md)

- An MCP server (`npx hatch-mcp ./vault`) for Claude Code, Claude Desktop, Cursor, Codex or any MCP client: search, read, create, append, edit sections, move notes, daily notes, and `vault_guide` for where things go.
- `--read-only` hides the write tools. Rules for agents go in `AGENTS.md` at the vault root.
- `@hatchmd/ai-sdk` gives agents built on Vercel's AI SDK a vault as memory, with Vercel, Cloudflare and Coolify templates. Vaults can live in R2 or Vercel Blob.
- WebMCP tools let the AI built into the browser use the open app.
- Links like `hatch://open/Projects/Cabin` open a note in the app.


## Routines
Chores that run on a schedule with no model in the loop, on a machine that stays on.
Words: routines, automation, schedule, cron, jobs, feeds, rss, runner, always on, vps, raspberry pi
Guides: [routines.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/routines.md)

- A routine is a YAML file in `.hatch/routines/`: fetch JSON or an RSS or Atom feed, keep new items, query notes, write lines or notes, on a schedule.
- Agents write routines through MCP (`save_routine`), but a routine runs only after the owner approves that exact file on their runner.
- `hatch-runner` runs them on a machine that stays on. Keys stay in its own config, bound to the hosts they may go to.
- **No**: routines don't run models or code from the vault, and don't run inside the app yet. The runner reads a vault folder on its own machine. Joining a synced Hatch vault is coming.

## Agent sessions (desktop)
See what the coding agents on your computer are doing and teach them your rules.
Words: sessions, claude code, codex, grok, opencode, antigravity, agy, neon, board, transcripts, history, corrections, rules, hand-off, handoff, continue, pick up, usage limit, switch agents, guard, hooks, usage, collisions
Guides: [sessions.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/sessions.md)

- A board of Claude Code, Codex, Grok, OpenCode and Antigravity sessions running on this computer, waiting ones first, with a warning when two change the same files.
- Search every session, read one session's story, copy a hand-off for the next agent, or open Claude Code or Codex in the repo with the hand-off waiting. Any agent with the sessions tools can call `pick_up` to continue where the last one stopped, even at a usage limit.
- Corrections you keep repeating become rules for every agent. Banned commands can be blocked for Claude Code and Codex.
- Notes you keep in Hatch reach new agent sessions at the start and when a prompt matches.
- Agent sessions reads only the folders you choose, leaves secrets out and keeps all session data on your computer.
- **No**: web or phone support. Agent sessions also doesn't start or control agents.

## Plugins and building apps on Hatch
Extend Hatch, or build your own app on its packages.
Words: plugins, extensions, api, sdk, data source, dashboard, local commands, developers, build an app, react hooks, shadcn, components library, editor package, headless, embed editor, npm, themes, design tokens, figma, css variables
Guides: [plugins.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/plugins.md), [plugin-api.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/plugin-api.md), [react.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/react.md), [shadcn.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/shadcn.md), [npm.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/npm.md), [themes.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/themes.md), [stability.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/stability.md), [changelog.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/changelog.md)

- Plugins add commands, views, panels, status items, settings, editor extensions, agent tools, live channels, data sources and actions, each behind a permission. Community plugins run in sandboxed frames.
- Custom views over note properties, like Obsidian Bases but with your own code: a CRM pipeline, inbox triage, a reading list. A plugin is two plain files in the vault, reads every note's properties, and changes them one line at a time (`setProperties`). The guide has a complete CRM to copy (`examples/plugins/pipeline`).
- Themes are small JSON files, with a theme studio that makes one from three colors and keeps it readable. Colors made readable keep their hue (worked out in OKLCH).
- Every design token (`--h-*`) is described in plain words and checked like a type (names, kinds of value, contrast), for people, editors (a JSON schema) and agents (the `design_tokens` tool). Themes read and write the W3C Design Tokens format used by Figma, Tokens Studio and Style Dictionary.
- npm packages: the editor, headless React hooks, the MCP server, the vault, sync, publishing.
- shadcn components: board, chat, search, editor and grid (`npx shadcn@4.24.1 add @hatchmd/board`).
- A documented HTTP API for the server, with versioning rules.
- **No**: running Obsidian community plugins. There is no plugin marketplace in the app yet.

## Settings and turning things off
Make Hatch as plain or as full as you like.
Words: settings, features, notes only, minimal, turn off, disable, privacy, telemetry, data collection, dark mode, theme, appearance, contrast, high contrast, accessibility, low vision
Guides: [features.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/features.md), [security.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/security.md)

- Settings, Features turns off AI chat, agent sessions, publishing, slides, canvas or collections. Gone means gone: no menus, no teasers.
- Seven built-in themes, light and dark.
- Settings, Appearance, Contrast: More makes text, icons and lines stronger in any theme, for people who need it. System follows the device's own setting.
- Any data collection is off until you turn it on in Settings, Privacy.

## Apps and platforms
Where Hatch runs.
Words: platforms, desktop, quick capture, inbox, global shortcut, mac, windows, linux, mobile, phone, ios, iphone, android, tablet, web, browser, offline, app store, electron
Guides: [development.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/development.md), [desktop-size.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/desktop-size.md), [capture.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/capture.md)

- Web app (works offline), desktop app on Electron (macOS, Windows, Linux), phone and tablet layouts.
- iOS and Android builds come from the same code with Capacitor.
- Quick capture (desktop): ⌥⇧Space in any app opens a small box, and what you type lands in `Inbox.md` as a task.
- **No**: Hatch is not in the App Store or Google Play yet, and desktop builds aren't code signed yet.

## Plans and self-hosting
What's free, what's paid, and running it yourself.
Words: price, pricing, cost, free, paid, plans, pro, subscription, self host, docker, coolify, server, deploy, backups, sqlite
Guides: [deploy.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/deploy.md)

- Hatch is in alpha and prices may change. Free: sync one vault (1 GB) and publish one site. Pro, $6 a month: more vaults and sites, live editing, email updates, custom domains, analytics. Careers, $29 a month: Pro plus a careers site and a shared hiring vault.
- The app works fully without an account or plan.
- Run your own server with Docker or Coolify: SQLite with Litestream backups to R2.
