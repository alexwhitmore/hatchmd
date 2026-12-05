# Platform review 2: Team and Orbit, measured

Both apps ran on the same Mac with the same data and the same browser steps. This fills the row left open in review 1 (`docs/reviews/review-platform-1.md`, on PR 281 when this was written). Nothing here is estimated unless it says so.

**Short answer:** Orbit is the far more complete product and handles a big board better on first load and on screen. Team is lighter and quicker at almost everything else, because its data is already in the browser. That advantage is also its limit: one person, one device, until sync and live updates are wired in.

## How it was run

- MacBook with Apple M1, 8 cores, 16 GB. Orbit 0.5.1 (`ghcr.io/coollabsio/orbit:latest`, arm64) in Apple's `container` 1.7.1 with 4 cores and 2 GB, production mode, SQLite, behind a local HTTPS HTTP/2 proxy. Team at `17cbec03` (PR 281), production build, gzip, static server, data in the browser's file system (OPFS).
- Data: two projects, the same titles, descriptions, statuses and priorities. Small: 12 tasks, 24 messages. Big: 3,000 tasks (1,500 a board), 2,400 messages in one channel (Team spreads them over 24 day-notes, and one 2,400-message day was run too).
- Headless Chrome, a new browser process each run, HTTP cache cleared (and Orbit's IndexedDB), runs alternating between the apps, median of 5. Orbit was already signed in. Times are from navigation or input event until the result has painted.
- Orbit's request limits were raised so seeding wasn't throttled. That doesn't affect the timings.
- **Caveat:** another session's test suite ran on the Mac throughout (load 3 to 12 on 8 cores). Both apps shared it, and the local round was done twice. Team's big cold load varied most (1.1 to 2.5 s).
- Review 1's Team numbers (2,377 ms, 272 ms) came from a Linux container with other data. Compare only within this page.

## Speed, server and browser on one machine (ms, round 1 / round 2)

| Step | Orbit, 12 tasks | Team, 12 tasks | Orbit, 3,000 | Team, 3,000 |
|---|---|---|---|---|
| Cold load to the board | 411 / 474 | **89 / 92** | **866 / 906** | 1,224 / 1,672 |
| Switch boards | 111 / 109 | **77 / 76** | 578 / 582 | **123 / 125** |
| Open a task with its editor | 123 / 121 | **46 / 46** | 175 / 153 | **64 / 64** |
| Post a message | 51 / 54 | **43 / 47** | **52 / 67** | 75 / 76 |

With all 2,400 messages in one day-note, a Team post takes **178 ms**. A Team post writes a note locally. An Orbit post shows at once and is saved on the server for everyone.

## Speed with a 40 ms, 20 Mbit network

| Step | Orbit as documented | Orbit with gzip at the proxy | Team |
|---|---|---|---|
| Cold load, 12 tasks | not run | 1,238 | **248** |
| Cold load, 3,000 tasks | 4,528 | 2,036 | **1,193** |
| Switch boards, 3,000 | 1,603 | 967 | **126** |
| Open a task, 3,000 | 221 | 212 | **64** |
| Post a message, 3,000 | **49** | **54** | 76 |

Orbit's server doesn't compress its scripts, and the Caddyfile in its guide doesn't turn compression on, so "as documented" sends 4.3 MB of main script raw. A site that adds one `encode` line gets the middle column.

## Size and resources

| | Orbit | Team |
|---|---|---|
| Main script at start | 4.3 MB raw, 1.26 MB gzip | 496 KB raw, 163 KB gzip |
| Main CSS | 431 KB raw, 65 KB gzip | 18 KB gzip (review 1) |
| Requests by the end of the steps | 52 | 5 |
| Browser main-thread work to load, 12 / 3,000 tasks | 311 / 409 ms | **115** / 593 ms |
| JavaScript heap, 12 / 3,000 | 18 / 31 MB | **6 / 14 MB** |
| Renderer process memory, 12 / 3,000 | **114 / 192 MB** | 124 / 201 MB |
| Page nodes on the 3,000-task board | **2,543** (a virtual list, 52 cards drawn) | 13,209 (all 1,500 cards drawn) |
| Idle CPU in the page | under 0.5% | 0% |
| Server | 92 MB resident after use, 111 MB peak, 2 to 3% of a core idle, 114 MB binary | none |
| Image | 58 MB download, 137 MB unpacked | a folder of static files |
| Data on disk, both workspaces plus demo data | 16 MB SQLite | Markdown files |

Orbit wrote about 110 tasks or 95 messages a second through its API one request at a time, 9 to 10 ms each including HTTP.

## Install and self-hosting

- **Orbit:** a Linux server with Docker, a DNS name, an HTTPS proxy, three settings (origin, trusted proxy ranges, a key to keep safe), then a setup link for the first account. Production refuses plain HTTP. The image started in about 2 seconds. It brings scheduled and verified backups, restore of single tasks, migrations at start and a Postgres option. On Apple's `container` (not its documented setup) the data volume first had to be given to user 65532, and the published port didn't work, so the container's own address was used.
- **Team:** static files, no server and no account. There is nothing to back up for, and nothing shared, until Hatch sync is added. Hatch's own server is then a container of its own to run.
- For one person Team is much simpler. For a group, Orbit is simpler today, because it is the thing that works for a group.

## Features

| | Orbit | Team |
|---|---|---|
| Boards, lists, custom statuses, ids, priority, assignee, due, labels, sub-tasks | Yes | Yes |
| Timeline, saved views, cycles, milestones, estimates, custom fields, time tracking, relations | Yes | No |
| Docs tree, rich editor, backlinks | Yes | Yes |
| Live co-editing, version history, comments | Yes | No |
| Channels, threads, mentions | Yes | Yes |
| Direct messages, files, unread state, push notifications | Yes | No |
| Search over everything | Yes | Yes |
| Several people, roles, guests, two-step sign-in, audit log | Yes | No |
| Imports (Linear, Asana, Trello, Notion, Obsidian), GitHub sync, webhooks, REST API | Yes | No |
| Phone app | Yes | Phone web layout |
| Mail client | In progress, per its README | No |
| Files are yours and open in other apps | Export | Yes, always |

Orbit's rows are from its README, docs and source at 0.5.1, not each tried by hand.

## Agents (MCP)

- **Orbit wins on safety and typing.** A remote MCP endpoint with its own OAuth, per-project and per-workspace consent, optimistic versions on writes and about 75 named tools in its main table (counted from `docs/mcp.md`). Chat is read-only for agents.
- **Team wins on openness.** Any agent with file access or Hatch's MCP server can read and write tasks, docs and chat, offline, with no sign-in and no app code. But it works from prose rules in `Team.md`, with no typed schema, and no permissions beyond the whole vault.

## Offline

Tested by cutting the network after load.

| | Orbit | Team |
|---|---|---|
| Switch boards | No ("Reconnecting", loading forever) | Yes |
| Open a task and its text | No | Yes |
| Post in chat | Not reached: the link couldn't be clicked in that state, so sending from a chat already open is untested | Yes |
| Reload the page | No | **No** (no service worker, so the app itself doesn't load) |

## Getting your data out

- **Team:** it is already Markdown with properties. Obsidian opens it. Nothing to export.
- **Orbit:** owners and admins export a workspace ZIP (JSON per task with Markdown descriptions, chat, members, a documented README), and another Orbit can import it. Good, and better than most. It isn't a live copy, and other tools would need a converter.

## What the extension API changes

Merged in `5a6fff39` while this was measured: plugin screens, live channels, agent tools and safe writes, with small chat and tasks plugins (`docs/plans/extension-api.md`). It wasn't measured here. Reading its plan against this page:

- **Changes:** live updates between people on a synced vault (gap 1), typed agent tools inside Hatch's chat (8), append and update without racing other writers (14).
- **Doesn't change:** outside agents still follow prose formats, writes still go through whole notes, so the one-big-day post stays to be fixed, and roles, notifications, direct messages, history and imports stay open.

## What to do next, in order

1. Draw only the visible cards on a board. It is Orbit's clearest win.
2. Start from a saved index so 3,000 files don't have to be read on load. Orbit's other clear win.
3. A service worker for Team, so offline survives a reload.
4. Cheaper chat writes on a busy day (append without re-reading the note).
5. Re-run this with the plugins on a synced vault with two people, which is the fair test of chat.

## Resolution

Review only: no product code changed. Still open: all five items above. The benchmark scripts aren't in the repo, since they depend on a running Orbit.
