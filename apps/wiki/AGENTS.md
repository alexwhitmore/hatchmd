# @hatch/wiki

Wiki: a team wiki built only on Hatch's packages (collections, nested pages, drafts, stars, pins, templates, archive, trash, search). Like Team, it tests Hatch as a platform, so it uses the packages the way an outside app would.

## Rules

- Everything is a note in the vault, in the formats `Wiki.md` describes (written by `packages/wiki-model/src/seed.ts`). Never add a store of its own: an agent with only the files must be able to do anything the app does.
- Formats and writes are `@hatch/wiki-model`, with no React and no DOM. A fix to how pages are read or written goes there, with a test.
- The shell (sidebar, pages, rows, phone) is `@hatch/app/shell.css`; the wiki's own styles are `src/wiki.css`, with theme tokens. Controls come from `@hatch/app/ui`.
- Opening and watching the vault is `openWorkspace` (`@hatch/platform/workspace`); saving the editor is `useNoteText` (`@hatch/react`). Both are shared with Team: fix them there.

## Agents

`wikiTools(wiki, as)` in `packages/wiki-model/src/agent.ts` is the wiki's API for agents: overview, search, read, create (drafts by the agent), edit (merged with typing) and comment. `@hatch/mcp` registers them when the vault has `Wiki.md`, and `src/webmcp.ts` gives them to the browser's built-in AI where it has WebMCP. Add a tool there, not in either host.

## Team and sync

Set `VITE_HATCH_SERVER` (with `HATCH_DEV_SERVER=http://localhost:8787` and `VITE_HATCH_SERVER=/` in dev) to sign in and share. `src/cloud.ts` is the account plus `createSyncClient` over the wiki's own files and `vaultTeam` for people and folder rules: no wiki-only server code. A collection's Access is a folder rule; `useCanEdit` (state.ts) hides editing where the rules say read-only, and the server is what holds. Opening a wiki from the server never touches this device's pages: it syncs into a browser folder of its own (`wiki-<vault id>`) and the app switches only after the first sync. A wiki that ever synced is never seeded with the starter pages (`wasLinked`). Pages edit live together through `startLiveSession` (@hatch/live, shared with the notes app) in rooms of shape `wiki`, since the wiki's editor holds a page without its properties and title line. Without a server the wiki works on its own, as before.

## Inbox

Following and the inbox are `wiki.inbox` (`packages/wiki-model/src/inbox.ts`): follows and how far you've read are `.hatch/wiki/inbox/<name>.json`; the items are worked out from comments and, in a synced wiki, the server's history (who changed a followed page). You follow what you create or comment on.

The public link is `session.site` (`src/site.ts`): signed in to a server, putting the first page on the web makes a site on it (`createSite`, then `deploy` of the built zip) and writes `site`, `siteId` and `siteBy` to Wiki.md's properties, so everyone sees the link. Only the account that made it updates it: from that device, a change to a public page rebuilds and sends the site a few seconds later, and only when its files changed. Drafts, archived pages, templates and the trash are never on it.

## Check it

- Dev server: `pnpm --filter @hatch/wiki dev` (port 5198)
- Unit tests: `npx vitest run packages/wiki-model`
- End to end: `python3 scripts/e2e-wiki.py`; with the server on :8787 (as `scripts/check.sh` starts it), `python3 scripts/e2e-wiki-team.py`
