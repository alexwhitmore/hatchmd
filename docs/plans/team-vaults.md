# Team vaults: people, roles, history and merging

The paid tier is a team vault. Hatch already syncs vaults (end-to-end encrypted or not), shares them by email and through workspaces, merges notes changed on different lines, and co-edits open notes live. What a team still can't do, measured against Orbit (`docs/reviews/review-platform-2.md`) and the gap list in `review-platform-1.md`:

1. **Page history is per device.** A version kept on Alex's laptop doesn't exist on his phone or for anyone he shares with. Nobody can see who changed a page.
2. **Roles are coarse.** A direct share is always an editor. There is no read-only share, no "only these people see this folder", no guest who sees one folder.
3. **Merging stops at the line.** Two people changing different words of one line, or different properties, get a conflict copy.
4. **Sync lives in the notes app.** Team, the wiki and anything else built on Hatch have to rebuild the sync loop, its stores and its timing (gap 2), and have no people model (gap 11).

Plain Markdown in the vault stays the record. Everything below is server metadata about those files, and every part keeps working with no server.

## Shape for apps (the API other apps code against)

`@hatch/sync` stays the one package for talking to a Hatch server. It gains:

```ts
// Who is here and what they may do. One object per linked vault.
const team = vaultTeam({ request, vault })          // request = fetch with the account's session
await team.me()                                      // { id, name, email, role }
await team.members()                                 // [{ id, name, email, role }] owner first
team.roleFor(path)                                   // 'owner' | 'manager' | 'editor' | 'viewer' | null, folder rules applied
team.can(path, 'read' | 'write' | 'manage')          // boolean
await team.rules()                                   // [{ folder, who: userId | '*', role }]
await team.setRule({ folder, who, role })            // managers and the owner
await team.setRole(userId, role)                     // vault-wide role of someone shared with
await team.history(path)                             // [{ rev, at, by: { id, name }, size, deleted }] newest first
await team.version(path, rev)                        // Uint8Array, decrypted for encrypted vaults

// The sync loop without the notes app: any FileSystem, any storage for its state
const client = createSyncClient({ fs, request, vault, device, state, bases, passphrase? })
client.start(); client.soon(); client.on('report', fn); client.on('status', fn); client.stop()
```

`@hatch/react` wraps them: `useTeam()`, `useMembers()`, `useRole(path)`, `useHistory(path)`, `useSyncStatus()`. Storage stays swappable: `createSyncClient` takes the file system, a state store and a base store as interfaces (IndexedDB, memory and file-backed ones ship), and the server side is just the HTTP contract in `@hatch/api`, so another backend can implement it.

## Roles

| Role | Read | Write | Rules and people | Delete the vault |
|---|---|---|---|---|
| owner | yes | yes | yes | yes |
| manager | yes | yes | yes, except the owner | no |
| editor | yes | yes | no | no |
| viewer | yes | no | no | no |
| guest | only folders a rule opens | as the rule says | no | no |

- A direct share gets a role when it's sent (editor by default) and the owner or a manager can change it. Workspace roles map as today (workspace viewer to viewer, the rest to editor, workspace owner and admins to manager).
- **Folder rules** give a role in one folder and everything under it, to one person or to everyone (`*`). The deepest rule that names the person wins, then the deepest `*` rule, then their vault role. `none` hides a folder. The owner is never limited.
- The server enforces rules on every route that reaches contents: `changes` leaves out paths the person can't read, `readFile`, `writeFile`, `deleteFile`, history and live rooms check the path. A rename is a delete and a write, so both sides are checked.
- **Encrypted vaults** keep vault-wide roles only. The server sees keyed hashes, not paths, so it can't apply folder rules, and anyone with the passphrase could read every file anyway. Settings says so where rules are set, rather than offering rules that wouldn't hold.
- Live rooms in plain vaults: the client sends the note path with `join`. The server checks the room id is that path's hash and applies the rules. Viewers join as watchers: they see edits and cursors, and their steps are refused.
- Everything is in the audit log (`role.change`, `rule.set`), and losing access to a folder closes its live rooms for that person.

## Page history on the server

- Every accepted write keeps a version row: path, content hash, size, rev, who, when. The blob it points at is kept while a version uses it (garbage collection checks versions as well as current files).
- Bursts collapse: a write by the same person to the same path within 5 minutes of their last one replaces that version instead of adding one. Live editing saves often, so this keeps history readable.
- Keep the newest 100 versions per path and drop versions past the plan's retention (30 days free, 1 year on team plans). Deleted files keep their versions for the same time, which gives "bring back a deleted page" across devices.
- Live saves are uploaded by the room's leader. The leader's save names everyone in the room who sent steps since the last save, so "who changed it" is the people who typed, not the device that uploaded.
- Encrypted vaults: versions are ciphertext like everything else. The client lists by keyed id and decrypts.
- The app's History panel gets a second group, "Shared history", through `addHistoryGroup` (like Git backup): who, when, size change, compare, copy and restore. A restore is an ordinary write, so it shows up as a new version by whoever restored it.
- Readers of a path can see its history. Writers can restore.

## Merging without conflict copies

- `mergeText` (packages/text) merges at the word level inside a line when the two sides changed different words, falling back to the line rule, then the conflict copy, only when both sides changed the same words.
- Properties (frontmatter) merge per key: different keys never clash, the same key changed differently on both sides keeps the conflict copy.
- Append-only files (chat day notes, `.hatch/moves.jsonl`) merge as a union of lines in order, with no base needed, as the move log does today.
- Online, two people in the same note already merge through the live room. Offline edits merge on the next sync by these rules.
- `FileSystem` gets an optional `writeIf(path, data, expectedHash)` so apps on Hatch (Team, plugins, agents) can do compare-and-write locally and stop racing (gap 14). Server-side it already exists as the `base` hash.

## Order of work (one feature each, one commit each)

1. **Shared page history**: version rows, retention, collection, `versions` and `version` routes, encrypted listing, `team.history` and `team.version`, the History panel group. Server tests, sync tests, `e2e-history`.
2. **Roles**: roles on direct shares, manager, `setRole`, `vaultTeam` with `me`, `members`, `roleFor` (vault-wide for now), Settings changes, workspace mapping. `e2e-workspaces`.
3. **Folder rules and guests**: rule table, enforcement on every route and on live rooms, `rules` and `setRule`, the rules editor in the vault's sharing settings, audit lines. Peer review before merging.
4. **Word and property merging**, append-only union, `writeIf`. Peer review (vault writes).
5. **Sync client package**: `createSyncClient` out of `packages/app/src/cloud.ts`, the notes app moved onto it with no change in behavior, `@hatch/react` hooks. Peer review.
6. **Team on real accounts**: Team signs in, syncs through `createSyncClient`, takes members from the vault instead of `Team.md`, and shows page history on docs.

## Peer review of this plan (Fable, round 1)

16 findings, folded in as follows. Each later step names the ones it must close.

- **Vault guard (1, 5, 16).** `reach` decides by HTTP method before the handler sees a path. Step 3 adds `reachPath(user, vault, path, need)` inside every path handler, run before anything that answers with a hash (so a 409 is never an oracle for a hidden path: 403 first), and a test that walks every `guard: 'vault'` route, history and deleted-page routes included.
- **Stored roles (2, 3).** `access`, `addMember` and `sharedWith` hard-code editor today, and every management check is `role !== 'owner'`. Step 2 reads the stored role, checks plan and seats against the owner (not the caller), stops managers from granting owner or manager or touching the owner, and takes the higher of a direct share and a workspace role. A guest is a `vault_member` row (so seats, the inside-only rule and removal cover them) and their folder rules go with that row. Step 2 doesn't offer guest until step 3 enforces it.
- **Guests and non-file routes (4).** People, activity, careers and plugin channels need a vault-wide role, not a guest's.
- **Changes and the client (6).** `changes` leaves out hidden paths and their deletes, and answers with a rules epoch so a client re-lists from 0 when its access grows. The engine gets a per-path write check (a 403 holds the file instead of failing the run), and a move only sends its delete after the paired upload went through.
- **Shared config (7).** `.hatch/` and `.obsidian/` are writable only by vault-wide editors and above (plugins run code), and the move log is withheld from anyone with a limited view.
- **Live rooms (8, 9).** Joins in plain vaults must carry the path. Watchers can't send steps, snapshots or properties and are never the leader. Channels need a vault-wide role. Role and rule changes recheck every peer. The server, not the leader, records who sent steps and stamps them on the next save.
- **History (10, 11, 12): done in step 1.** A big change is never folded into a burst. History counts against twice the owner's storage, oldest first, and a deleted file's versions go entirely after the plan's days. Encrypted versions open with every check except the replay counter.
- **Merging (13, 14).** Union of lines stays for the move log only (`mergeText` already keeps both sides' appends). Word merging runs only where the line rule found the same lines changed on both sides, needs an unchanged word between the two edits, treats inserts at one spot as a conflict, and leaves frontmatter, tables, links and code to the line rule. Properties merge per top-level key on line ranges, never by parsing and writing YAML again. A delete against a change stays a conflict.
- **Paths (15).** Rules match paths NFC-normalized and case-folded, and a folder rename moves its rules (a server call the client makes with the rename).
- **Order (16).** Old clients treat unknown roles as their own vault, so the server refuses folder-limited access to clients below a minimum version. The sync client (step 5) moves ahead of rules and merging, so those change the shared engine once.

Revised order: 1 history (done, PR 305), 2 roles (done, PR 306: viewer and manager, `vaultTeam`; guest waits for folder rules), 3 sync client (done, PR 307: `createSyncClient`, the hooks), 4 folder rules and guests (done: see below), 5 merging, 6 Team on accounts.

Step 4 as built: `vault_rule` rows (migration 24) with a rules epoch; `rules.ts` decides a path's role; every per-file route (`perPath` in the contract) checks it before answering, and the vault guard lets guests reach only those; `changes` filters and sends the epoch; clients below sync protocol 2 get 426 when a rule applies to them; live joins in plain vaults carry the note's path (checked against the room id) and anyone with rules on them must send it; the engine holds refused files and re-lists on a new epoch; folder renames queue a rules copy that every run sends first (copied, never moved, so old paths and their history stay covered; only someone who manages both folders carries grants, anyone else only what takes access away). Precedence as built (round 2 of review): the deepest rule that applies wins, a personal rule beats `*` in the same folder, and `*` rules skip managers, so a grant on a parent never opens a hidden folder inside it. The same holds the other way: a deeper rule for everyone opens its folder under a personal hide above it, so hiding a folder from one person covers only what no deeper rule opens. A rule naming a manager binds them: they can't change rules in a folder it narrows, though they can still invite another account. Copies are judged where they land: only someone who manages that folder carries any rule; anyone else copies only into a folder with no files yet, and only rules that lower that person's access there. Rules for someone who keeps a vault through its workspace stay when their direct share goes. Known side channels left: the vault list's file count and size, and `changes` revisions, show activity in hidden folders. Not yet: viewers joining live notes as watchers (viewers still can't join), and the server stamping who sent live steps on the next save.

## Not now

- Public share links for one page or folder (published sites already cover public pages).
- Comments shared between people (comments are a vault file, so they already sync, but there's no notification).
- Per-folder keys for encrypted vaults.

Step 5 as built: `mergeText` merges properties per top-level key (a key with its indented lines and list items, blank lines inside a block value included). It gives up when a merge would repeat a key, quoted or not, or when both sides gave properties to a note that had none. Inside one prose line, different words merge when the stretch is that single line, each side keeps at least half its words, and an unchanged word sits between the two edits. Tokens split at spaces, so a URL, a number or a date changes whole. Edits must be plain words and punctuation (no emphasis or other marks), and two number changes on one line conflict. Lines with links, code, tables, math, HTML, footnotes, link definitions, inline fields or indented code keep the line rule, and so does every line of a note with display math or HTML blocks. Three review rounds (Fable). A known false conflict: a note that opens with a `---` rule and has another later reads as properties, so repeated `Word:` lines there look like a repeated key; a conflict keeps both copies, so nothing is lost. The union of lines stays for the move log, which already has it. `writeIf` already exists for apps as the plugin `vault.writeIf` and `update`, and on the server as the `base` hash.

Step 6 as built: Team built with `VITE_HATCH_SERVER` signs in (from the first-visit dialog or the sidebar's foot) and runs `createSyncClient` per workspace, with `mergeText` and the notes app's held deletes and encrypted-vault unlock. Linking picks a vault, an invite waiting for the account (accepted on the spot), or a new vault. Joining a vault that has notes removes this browser's unchanged sample files first (remembered by path and content when seeded), so the samples never go up into the team's vault; anything the person wrote stays and merges, and a real folder is never touched. Each account gets its own sync client, link and member list. Signed in, you are your account's name, and the vault's people join `Team.md`'s list (`Team.setPeople`) for assignees and mentions. Docs have a History button: the server's versions with who saved each, a diff against now, and restore (saved as a new version, so it can be undone). `scripts/e2e-team-sync.py` covers it against the account server.
