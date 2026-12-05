# Platform review 1: rebuilding Orbit on Hatch

Can a product like [Orbit](https://github.com/coollabsio/orbit) (Coollabs' open-source workspace: tasks, docs and chat, "the best parts of Linear, Notion and Slack") be built on Hatch's packages instead of from scratch? We built our own version, **Team** (`apps/team`), on Hatch's vault, editor, text engine, search, theme, controls and MCP server, and compared the two. None of Orbit's code, names or assets were used: it was read for its feature list and measured, nothing more.

## Candidates

| App | What it is | Stack, license | Fit as a Hatch test |
|---|---|---|---|
| **Orbit** (coollabsio) | Tasks (projects, workflows, board, sub-issues), docs (page tree, live editing), chat (channels, threads), MCP | Rust + React, SQLite or Postgres, Apache 2.0 | **Picked.** Touches every layer: properties and collections (tasks), the editor and links (docs), realtime (chat), the agent layer (MCP) |
| Huly | All-in-one: tracker, docs, chat, calls, HR | TypeScript, EPL 2.0 | Same idea as Orbit, far larger scope |
| AFFiNE | Docs, whiteboard and databases on one canvas | BlockSuite, Yjs CRDTs, MIT core | Mostly tests the canvas and CRDTs, less the vault |
| AppFlowy | Notion alternative: docs, databases, AI | Flutter + Rust, AGPL | Different stack; databases test collections |
| Plane | Linear/Jira alternative with pages | Django + Next.js, AGPL | Tasks only, a subset of Orbit |
| Docmost | Confluence/Notion-style wiki | NestJS + React, AGPL | Docs only |
| Outline | Team wiki | Node + React, BSL | Docs only |
| Mattermost, Rocket.Chat | Chat | Go or Node, MIT/AGPL mixes | Chat only, the part Hatch is weakest at |

Orbit is the broadest of the buildable ones, so it finds the most gaps.

## What was built

Team keeps everything as Markdown in a vault, in formats an agent can follow from the `Team.md` guide in the workspace:

- `Projects/<Project>/<Project>.md` is a project (`key`, `statuses`, `lead`). Every other note in the folder is a task (`id`, `status`, `priority`, `assignee`, `labels`, `due`, `parent`).
- `Docs/` is the page tree. A page's sub-pages sit in a folder with its name.
- `Chat/<channel>/<YYYY-MM-DD>.md` holds a day of messages, each starting `###### Name · HH:MM ^m-id`. A thread is `Chat/<channel>/Threads/<m-id>.md`.

| Orbit feature | Team v1 | Built on |
|---|---|---|
| Projects with custom statuses | Yes (`statuses` in the project note) | `@hatch/vault` index, `@hatch/markdown` properties |
| Board and list views, drag between columns | Yes | Vault index |
| Task ids (KEY-n), priority, assignee, labels, due dates | Yes | Properties written in place with `setFrontmatterField` |
| Sub-issues | Yes (`parent: "[[Task]]"`) | Vault links (property links fixed in this work) |
| Task description, rich text | Yes | `@hatch/editor` (React) |
| Rename without breaking links or old addresses | Yes | `moveWithLinks`, the move log |
| Page tree, nested pages | Yes | Vault folders |
| Backlinks ("mentioned in") across tasks, docs and chat | Yes | `Vault.backlinks` |
| Channels, threads, edit and delete own messages, @mentions, links in messages | Yes | Vault notes, `@hatch/text` rendering and sanitizer |
| One search over tasks, docs and chat | Yes | `@hatch/search` through `Vault.search` |
| AI clients read and write tasks, docs, chat | Yes, with no Team code (tested in `agents.test.ts`) | `@hatch/mcp` |
| Light and dark, phone layout, keyboard and screen reader | Yes | `@hatch/theme`, `@hatch/app/ui` controls |
| Files stay the person's (open a folder, Obsidian opens it too) | Yes. Orbit keeps data in its database | `@hatch/platform` web |
| Live collaborative docs | No (Hatch has it for the notes app, not reusable yet) | |
| Multi-user accounts, roles, sharing | No (needs sync wiring) | |
| Direct messages, files in chat, calls | No | |
| Saved views, timeline, trash, labels admin | No | |
| Version history | No (app-internal in Hatch) | |
| GitHub sync, Linear/Asana/Trello/Notion import, webhooks, mail | No | |
| Mobile app | Phone web layout only | |

## Measurements

**Lines of code** (non-blank, no tests):

| | Orbit | Team |
|---|---|---|
| Whole product | ~550,000 (server 212,800, web 96,000, shared packages 73,500 of which most is the generated API client, mobile 46,500, crates 23,400) plus 144,000 of server tests | 3,271 (model 700, screens 1,718, CSS 773, start-up 80) plus 291 of unit tests |
| The comparable parts (tasks, docs, chat, realtime, views, MCP) | ~79,000 (web features 55,400, their server routes 23,700) | 3,271 |
| Platform underneath | Their own | Hatch packages it uses: ~28,000 (editor 10,600, import 4,600, blocks 3,900, vault 1,900, markdown 1,600, text 1,000, theme 900, ui-dom 800, mcp 800, platform 600, and smaller), plus about 2,600 of shared controls (the date picker Team needed, 141 lines, went into Hatch's controls) |

The ratio isn't a like-for-like claim: Orbit has far more features (see the table) and real multi-user server code. The first count, 2,477, was taken when Team still used the browser's own selects and date field and looked unfinished next to Hatch. It's now 3,271 with Hatch's property rows, menus, date picker, chips, avatars, an account row and the speed work for big boards. What it does show is that the overlapping features cost about 3,300 lines on Hatch, because the hard parts (rich text, Markdown round trips, link-safe renames, search, agent access) are already packages.

**Speed** (Team production build, Chromium on a Linux container, median of 5 cold runs):

| | Starter workspace (12 tasks) | Big workspace (3,000 tasks, 2,400 messages) |
|---|---|---|
| Cold load to the board | 158 ms | 2,377 ms |
| Open a task with its editor | 82 ms | 121 ms |
| Switch boards | 11 ms | 41 ms |
| Post a chat message | 28 ms | 272 ms |

Start-up JavaScript: 162 KB gzipped (React DOM is about 60 KB of it), CSS 18 KB. The editor (143 KB) loads in idle time after the first screen.

Orbit's speed was not measured: its Docker image is on a host the build container can't reach, and building it from source runs its install scripts, which this environment doesn't allow. The way to finish this row is to run `ghcr.io/coollabsio/orbit:latest` on a Mac and drive both apps through the same steps.

## What Hatch lacked as a platform (the infra gap list)

Ordered by how much they'd matter to the next product built on Hatch.

1. **No realtime channel beyond the editor.** Live rooms (`packages/live`, `apps/server/src/live.ts`) carry ProseMirror steps for one note. Chat, presence, typing and board updates need a general publish/subscribe room on the server. Without it Team is one device at a time, or as live as sync's cadence.
2. **Sync is a headless engine, but everything around it lives in the app.** `SyncEngine` takes any file system, which is great. Signing in, the sync loop and its timing, state and base stores in IndexedDB, conflict prompts and held deletes are in `packages/app/src/cloud.ts` and its UI. A second app has to rebuild all of it.
3. **The shared controls were locked inside the notes app.** Buttons, menus, selects and dialogs lived in `@hatch/app`, and some of their styles in unrelated files (the segmented control and switch were in the Settings styles). *Fixed here in part:* `@hatch/app/ui` and `@hatch/app/controls.css`. It should become its own package, so an app doesn't depend on the notes app.
4. **Links in properties weren't links.** `parent: "[[Task]]"` was skipped by the index, so renaming a task left its sub-tasks pointing nowhere and backlinks missed them. Obsidian counts these. *Fixed here* in `packages/vault` (`indexNote`, snapshot version 3).
5. **Start-up at scale.** Opening 3,000 files from the browser's file system takes over two seconds. The notes app keeps a vault snapshot to start instantly; that cache is app code, not part of `Vault`.
6. **Chat as notes is write-heavy.** Each message rewrites and re-indexes the day's note (272 ms at 3,000 tasks). Fine for a team's chat, slow for a busy one. Incremental indexing of appended text, or an append-only log type, would fix it.
7. **The text engine drags every component along.** Rendering a chat message with `@hatch/text` pulls in `@hatch/blocks`, code highlighting and the HTML importer. It should take components as an option so plain Markdown rendering stays small.
8. **MCP can't learn an app's shapes.** Agents work Team's formats from prose in `Team.md`. There's no way for an app to add tools (`create_task` with the next id, `post_message`) or a typed schema, and `create_note` adds an H1 the app doesn't want.
9. **The editor isn't self-styling from source.** Installed as a package it injects its CSS; imported from the workspace an app must import `editor.css` into the right layer itself. Easy to miss.
10. **No file watching on the web.** A folder the person opened is re-read every 2 seconds to pick up agents' writes.
11. **No people model in a local vault.** Accounts and workspace members are server features. Team uses a "You are" picker and a members list in `Team.md`. Mentions don't notify anyone.
12. **Version history and comments are app-internal** (`history.ts`, `commentStore.ts`), so Team has neither.
13. **No per-folder permissions.** Orbit has roles per project; Hatch shares whole vaults.
14. **No atomic append or compare-and-write in `FileSystem`.** Team serializes its own writes per note and reads fresh just before writing, merges editor saves with outside changes (`mergeText`, a copy when they clash), but a chat post from Team and one from an agent landing in the same moment can still race, and two devices can hand out the same task id before sync meets. An `append` and a write-if-unchanged on the file system (and server-side ids for synced vaults) would close it.

## Resolution

Fixed in this work: property links (4), shared controls exported (3, in part), and the segmented control and switch styles moved to the controls file. Team itself is in `apps/team` with unit tests, an MCP test and the `e2e-team` browser suite.

Still open: 1, 2, 3 (own package), 5 to 14.

Later, with team vaults (docs/plans/team-vaults.md): 2 is fixed (`createSyncClient` in `@hatch/sync`, which Team now runs), 11 is fixed for synced workspaces (Team signs in, and the vault's people are on the team next to `Team.md`'s list), 12 is fixed for page history (the server keeps every version with who saved it; Team's docs show it), and 13 is fixed (folder rules and guests).

Since this review, the plugin hooks ([plugins.md](../plugins.md), plan in [extension-api.md](../plans/extension-api.md)) answer parts of 1, 8 and 14 for apps built as plugins inside Hatch: live channels between devices, tools and instructions for the AI chat, an AGENTS.md that shows in the MCP guide, and append or update writes that don't race. `examples/plugins` has a chat and a tasks board on them. Team is a separate app on the packages, so it doesn't get these yet; moving the same hooks into the packages (a live room client, `append` and write-if-unchanged on `FileSystem`, app tools in `@hatch/mcp`) would close the gaps for both kinds of app.

The peer review (Codex, round 1) found 9 problems in Team, all fixed: unsaved typing lost on a rename, outside edits overwritten by the editor's save, chat posts racing each other, message edits rewriting other lines (CRLF, blank lines), silent failed saves, ids racing within one device, controls too small on touch screens (`controls.css` now includes the touch styles), who you are leaking between workspaces, and overdue dates in UTC. Round 2 found 5 more, also fixed: the editor carried one note's text and save state into the next when going task to task (now one editor per note), a rename went ahead when the waiting save failed (it now stops), the phone sidebar had no Escape or close button and left the page behind reachable, the created date was UTC, and the search row was hand-made (now the shared button). Round 3 (Grok) found 7 more, also fixed: an editor save that clashed with an outside edit lost the outside text (it's now kept as a copy in `.hatch/conflicts` and the editor says so; CRLF notes merge too), a save after a rename elsewhere wrote to the old path (saves follow the move log, and a deleted note stops retrying), the move log wasn't reloaded when agents moved notes, the first visit picked a person for you (it now asks), replying before a thread's first message loaded, search missed task ids and properties, and phone rows under 44px. A re-review of those fixes found 5 more, also fixed: typing in a note deleted mid-edit is now kept in a copy and the "gone" page says where, the identity dialog has a name field (a workspace with no members could not be entered) and no longer offers Agent, conflict copies are written past the index so they never show up as links or backlinks, an exact task id ranks first in search (WEB-2 before WEB-20), and replying to a thread whose first message is older than the loaded days works. A last read of the code found 3 more, fixed: the "kept in" line now appears when the copy lands (Team tells the page, since a hidden write raises no vault event), a note that exists but can't be read is never treated as empty and written over (Team.md, chat days), and a failed join in the identity dialog says so. What can't be fixed inside Team is gap 14. The next steps that would most change what can be built on Hatch are a general realtime room (1) and a reusable sync client (2), since together they turn Team into a real multi-user product.
