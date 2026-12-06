# Code review 3: home-grown subsystems against the libraries they replace

Independent pass, 2026-12-05, before the public `hatchmd` repo. Hatch keeps its dependency list short, so each subsystem it built instead of adopting a library was held against that library: the editor against Tiptap, Markdown against markdown-it and micromark, live editing against Yjs and Hocuspocus, sync against Obsidian Sync's model, the plugin sandbox against Obsidian and VS Code, the site builder against Astro and Eleventy, the highlighter against Shiki and Prism. Then a security pass (server auth, sync, publishing, webhooks, rendering, vault paths, secrets) and a quality pass (formatting, slow inputs, file size, coverage).

Peer review: a second reviewer checked the fix commits (1 high, 4 medium, 6 low, all checked against the code). Codex was out of usage for the day.

## Verdicts

| Subsystem | Verdict |
| --- | --- |
| Editor (ProseMirror, own schema and input rules) | Keep. Same foundation as Tiptap, without its abstraction layer. The `**` input rule deleted links inside the bold; fixed. |
| Markdown parser and writer | Keep. Lossless round trip is something markdown-it and micromark don't offer. Hostile text took 1 to 30 s; now linear-ish, under 200 ms. CommonMark gaps remain (reference links, flanking rules, autolinks). |
| HTML rendering and sanitizer | Keep. Two attribute breakouts and a scheme check fixed. |
| Plugin sandbox | Keep. Iframe plus permissions is stronger than Obsidian's (plugins there run with full Node access). Writes could reach `.git` and `.obsidian`; fixed. Manifests now name their API version. |
| Sync and merge | Keep. Rev-based sync with a three-way merge is Obsidian Sync's model. The line diff was an O(n·m) table with a size cutoff; it is now a Myers diff, so big notes merge. |
| Live editing (prosemirror-collab relay) | Fine for small teams on one server. Yjs would add offline merge and multi-server, at a cost in size and a second document model. Sockets now close on sign-out and session expiry, memory has budgets per person and in all, step labels belong to one connection. Single process. |
| Site builder | Keep. Tag pages broke for non-Latin, nested and `#` tags; fixed. |
| Highlighter | Keep. Worst case took 6.6 s; now under 230 ms. Shiki is more accurate but far heavier. |
| YAML, search, errors, git backup | Keep, with the gaps listed below. |
| Server auth (Better Auth, Hono) | Above average for its size: request body limits now cover every route, printing mail is off in production. Open items below. |

No subsystem needs replacing with a dependency.

## Fixed in this pull request

- Rendering: attribute breakout through a planted marker, and through an unfinished attribute that swallows the inside (peer review, high). Character references render as characters. Links with a scheme read the way browsers read them.
- Web CSP: only the app's own scripts (and blob workers) run; inline scripts only on the dev server.
- Plugins: `vault:write` never reaches dot folders or makes dot files; unknown permissions are errors.
- Editor: closing `**` keeps links and wikilinks.
- Markdown: linear-time scanning (sticky regexes, scan budget, memo of failed scans, which no longer trusts a scan that skipped a code span); nesting capped at 64 without losing text; marks already open stay outside when writing, except after a combined `***` opener; property names YAML would misread are quoted.
- Server: every API body limited; `HATCH_MAIL=log` sends nothing in production and says so at start.
- Live: sign-out and expiry close sockets; memory budgets, released when someone leaves a room others keep open; steps cost a minimum; four labels per connection; a refused room pauses editing together on clients instead of rejoining per keystroke.
- Sites: tag folders for any script, nested tags, `#`, and distinct folders for tags that only differ in such letters.
- Highlighter: bounded rules and a global start search.
- Diff: Myers, shared by history and merges.
- Formatting: oxfmt over the code it hadn't reached; lint baseline down to 120.
- Startup JS: the starter vault and boards load on demand (453 kB of a 455 kB budget).

## Open, as follow-ups

- Registration can't be closed (`HATCH_SIGNUPS`), and without mail an invite goes to whoever signs up with that address. Fixed: `HATCH_SIGNUPS`, and accepting an invite needs a confirmed address or the invite's link.
- SSO doesn't check the resolved address of a provider's endpoints. Fixed: checked at setup, and Better Auth 1.7 checks again before each fetch.
- E2EE: deletes aren't authenticated, a failed integrity check is silent, key wrapping should be reviewed. Fixed: deletes carry a sealed proof and other devices keep a file without one; failed checks and unproved deletes show in Settings, Sync; keys never fall back to settings when IndexedDB fails. The key wrapping itself (non-extractable HKDF-derived keys in IndexedDB) holds up.
- Sign-in lockout per address and IP pair. Fixed: wrong passwords count per account and address (10 in 15 minutes); the account-wide count (50 an hour) isn't enforced at places the account last signed in from less than 30 days ago.
- Webhook and SIEM secrets are stored in plain text. Fixed: sealed at rest, bound to their site or workspace.
- Live and rate limits are per process; about 22 accounts at their limit fill the server's live memory. Fixed: every rate limit counts in the database in production; each account's first 4 MB of live memory comes from its own reserve. Live rooms themselves stay in one process, which is how Hatch runs (one process per SQLite database).
- RSS: invalid dates, a feed without a site URL, the sort comparator. Slug collisions between notes.
- Search splits CJK text poorly. YAML ignores `<<` merge keys and `%YAML`.
- git backup retries by matching a UI string. `buildWith` in the site builder is a 645-line function.
- Some packages lack AGENTS.md or a README; credit nuqs where its ideas are used.
- Plugin frames can navigate to exfiltrate on the web build. PDF export loads `file://` subresources. Symlinked notes are replaced on save. Component CSS can use `position: fixed` (mitigated by `contain: paint`).
- Markdown inputs still slow: `_a __b__ ` repeated (inline recursion is uncapped and throws past about 140 KB), long runs of `<!-- a ` and `[a](<b `.
