# Rename-proof URLs

Goal: a link to a note keeps working after the note is renamed or moved, on the web, the desktop app, the phone app, published sites and for agents. The vault stays plain Markdown.

## What we have

- The address is the note's path: `/Projects/Cabin` for `Projects/Cabin.md`. Readable, matches the vault, and an agent can write it without looking anything up.
- Side panels are view state in the query: `?panel=outline`, `?panel=chat`, `?chat=<id>`.
- Renames inside one tab already fix that tab's Back and Forward entries. Nothing else follows a rename: a shared link, a bookmark, a `hatch://open/...` link, another device's tab, an agent's saved path and a published page all break.

## Decision: keep path addresses, add a vault-wide move log

Linear and Notion put an id in every address (`/Cabin-a1b2c3`) because their pages live in a database where the id is the real key. In Hatch the path is the real key: it's what Obsidian, git, agents and every other tool see. So instead of a second key, Hatch remembers where things went.

- Every rename or move made in Hatch, by a person or by an agent through MCP, adds a line to `.hatch/moves.jsonl`: `{"at":"2026-12-02T20:52:06.000Z","from":"Projects/Cabin.md","to":"Projects/Lake cabin.md"}`. A folder move is one line for the folder, not one per file.
- An address that names a file that isn't there follows the log, newest move first, until it reaches a file that is. The address bar is then replaced with the new address (a redirect, not a new history entry).
- A real file always wins. If someone makes a new "Cabin" after renaming the old one, `/Projects/Cabin` opens the new one, the way a wiki works.
- The notes themselves never change. Nothing goes in frontmatter. Obsidian ignores `.hatch/`.
- Sync merges the log by taking every line from both sides, so two devices never make a conflict copy of it. It keeps the newest 2,000 moves.

Why not ids in the address:

| | Path + move log | Path + id (Notion style) |
|---|---|---|
| Address | `/Projects/Lake-cabin` | `/Projects/Lake-cabin-k3x9q2` |
| Agents writing links | the path they already know | must look the id up first |
| Survives rename in Hatch | yes | yes |
| Name reused after a rename | opens the new note | opens the old note |
| Published sites | old page addresses redirect (same log) | ids can't go in public addresses anyway |
| Vault changes | one hidden file, written on moves | an id for every note, written on every new note |

The one case ids win (a name reused after a rename) is rare and the wiki behavior is defensible. If it ever matters, a note can opt in to a permanent link later with an `id` property, without changing anything here.

## Where each piece goes

1. **Panel names.** Every built-in panel has one short word: `outline`, `backlinks`, `chat`, `site`, `history`, `comments`, `slides`, `tags`. Old `plugin:panel` forms (`ai:chat`, `site-page:site`) still open and are rewritten. Plugin panels keep `plugin:panel` only when the short word would be ambiguous.
2. **Move log** in `@hatch/vault` (`MoveLog`), recorded by `moveWithLinks`, so the app and the MCP server both write it.
3. **Addresses follow moves.** `parseRoute` follows the log when nothing matches. The router replaces the old address, Back and Forward entries from a reloaded tab follow moves instead of being skipped, and `hatch://open/...` deep links (desktop and phone) go through the same path.
4. **Copy link everywhere.** Web copies its `https://` address. Desktop and phone copy `hatch://open/...`, which opens the note in the app. Copying always gives the current readable address, with the panel state and without test flags.
5. **Agents.** MCP tools given a path that moved answer with the new path ("moved to ...") instead of "not found", and the vault guide says how to write a link to a note.
6. **Published sites.** A published page whose note moved gets a redirect from its old address to its new one, on top of the redirects in `site.json`. The Hatch server answers those with a real `301`, and the redirect page keeps `rel="canonical"` for other hosts. Canonical tags on pages are unchanged.

## Not changing

- Headings stay in the fragment (`#the-site`), feature state in the query, test flags (`?e2e`) sticky.
- No `<link rel="canonical">` in the app itself: it's signed-in and not indexed.
