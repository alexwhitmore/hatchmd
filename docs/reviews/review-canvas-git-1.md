# Review: canvas and Git backup (1)

Scope: `packages/canvas`, `CanvasView.tsx`, canvas CSS, the vault/store/App changes for canvases, `packages/git-backup`, `gitBackup.tsx`, `store.restoreFile`.

"Verified" means a throwaway test reproduced it. "Traced" means read through the code only (there is no DOM test setup for the React parts).

## High

**H1. A canvas that fails to parse opens as an empty board, and the next edit overwrites the file.** Verified.
`packages/canvas/src/index.ts:51-55`, `CanvasView.tsx:137-139,157`
- Scenario: the file has a merge conflict marker, or the 2 second poll reads it while sync or Obsidian is halfway through writing. `parseCanvas` returns `{nodes: [], edges: []}`. Press N once and the whole board is replaced on disk.
- Fix: make `parseCanvas` report failure (return `null` or throw). On failure show a read-only "can't read this canvas" state and never save. In the poll, ignore a read that doesn't parse.

**H2. A failed canvas save is never retried, and the poll then throws the edits away.** Traced.
`CanvasView.tsx:105-114,152-158`
- `flush` sets `lastText` before the write. If `vault.write` rejects, the next `flush` sees "nothing changed" and skips. The poll then sees disk differs from `lastText` and replaces the board with the old disk copy.
- The same early `lastText` causes a second bug: a poll tick that lands while a write is still in flight reads the old file and reverts the board. An edit in the next 2 seconds saves the reverted board.
- Fix: set `lastText` only after the write succeeds. Keep a `saving` flag and a `dirty` flag. Skip the poll while either is set. Chain flushes so two writes never overlap.

**H3. Restore goes ahead when the "keep today's version" backup failed.** Traced.
`gitBackup.tsx:436-437`, `gitBackup.tsx:124`
- `c.run('Before restoring').catch(() => {})` swallows every error (offline, expired token, rate limit). The note is then overwritten, although the dialog promised the current version stays in history.
- `run()` also rethrows the error of a backup that was already running, so the safety backup can fail without even starting.
- Fix: if the backup fails, stop and ask ("Couldn't back up first. Restore anyway?"). Or write the current text to a local `.trash` copy before restoring.

## Medium

**M1. History can restore one note's old text into a different note.** Traced.
`gitBackup.tsx:347-353,437`
- `show()` awaits the network, then calls `setOpen` without checking the path is still the same. One backup commit usually covers many notes, so the stale `sha` matches a row in the new note's list. Restore then writes note X's text to note Y.
- Fix: store `path` inside `open`. Drop the result if `store.state.activePath` changed. Restore using `open.path`.

**M2. Edits made on a canvas right after a restore undo the restore.** Traced.
`store.ts:384-386`, `CanvasView.tsx:145-151`
- CanvasView has no `applyExternal`. It only learns about the restored file on the next poll. Any edit in that window saves the old board over it. The same window loses outside edits from sync or Obsidian in general, because `flush` never checks the disk first.
- Fix: implement `applyExternal` for canvases and call it for any path. In `flush`, re-read and compare with `lastText` before writing. If it changed, keep a conflict copy.

**M3. A backup deletes every remote file the vault doesn't have, with no guard.** Verified.
`packages/git-backup/src/index.ts:111`
- An empty or partial `fs.list()` (folder permission lost, drive unmounted) commits the removal of all files. Pointing at an existing repo by mistake does the same to its contents. Two vaults with the same name and no location share one config (`gitBackup.tsx:70`).
- Fix: on connect, refuse a non-empty repo that has no `.hatch-backup` marker unless confirmed. Hold a backup that removes more than a set share of files, like sync's held deletes.

**M4. `javascript:` links get into card HTML through wikilinks.** Verified.
`CanvasView.tsx:45`
- `[[javascript:alert(1)|click]]` renders `<a href="javascript:alert(1)">`. The renderer only checks `safeUrl` for Markdown links, and the canvas hook returns any scheme as is. Only the click handler at line 731 stands between a shared canvas and script running in the app.
- Fix: in the hook, return `safeUrl(target) ? target : null`.

**M5. `backUp` can run twice at once.** Traced.
`gitBackup.tsx:124,153`
- Two callers waiting on `this.running` both start when it settles. The first to finish sets `running = null` while the other still runs.
- Fix: `while (this.running) await this.running.catch(() => {})`. Clear `running` only if it is still your job.

**M6. Files that start with a UTF-8 BOM make a new commit on every backup.** Verified.
`packages/git-backup/src/index.ts:42-50`
- `TextDecoder` strips the BOM, so the uploaded blob never matches the local sha. Three backups of an unchanged file made three commits. The backed up copy also loses the BOM.
- Fix: pass `ignoreBOM: true`, or send such files as blobs.

**M7. Large first backups will not get through.** Verified for request size, traced for the rest.
`packages/git-backup/src/index.ts:102-122`, `gitBackup.tsx:117-119`
- 400 text files of 200 KB go out as one 80 MB tree request. Chunk by bytes as well as count.
- Every changed file is held in memory at once, including 50 MB attachments.
- A rate limit error fails the whole run. The next tick, 60 seconds later, re-reads the vault and uploads every blob again. Add backoff and commit in batches.
- One unreadable file (deleted between list and read) fails the whole backup. Skip it instead.

**M8. Saving drops or changes canvas data.** Verified.
`packages/canvas/src/index.ts:59-68,74`
- Unknown node types, edges with a missing end, and nodes without a string `id` are removed on save. Sizes under 20 are raised to 20. Fractional coordinates are rounded. The file header says unknown data is kept.
- Fix: keep unrecognised nodes and edges in a pass-through list and write them back untouched. Round only nodes the user moved.

**M9. Renaming a note leaves canvas file cards pointing at the old path.** Traced.
`store.ts:412-430`
- Only Markdown backlinks are rewritten. The card shows "isn't in this vault". Obsidian updates canvases on rename.
- Fix: on rename, rewrite `file` in every `.canvas` that references the old path.

**M10. Edges can't be reached from the keyboard.** Traced.
`CanvasView.tsx:603,617-626,743`
- The SVG is `aria-hidden`, and connect handles are pointer only. Keyboard users can't create, select, recolor or delete a connection.
- Fix: add "Connect to…" in the selection toolbar with a node picker, and list a node's connections there with a remove button.

## Low

- `CanvasView.tsx:46`: `[[100% done]]` throws in `decodeURIComponent` and the whole card falls back to plain text. Verified. Wrap it in try/catch.
- `packages/canvas/src/index.ts:52`: `parseCanvas('null')` throws a TypeError. Verified. Check `raw` is a plain object.
- `gitBackup.tsx:83-84`, `App.tsx:17`: the `?e2e` hooks work in production builds. A page script that sets `__hatchGitFetch` receives the token. Sandboxed plugins can't reach it. Gate both on a build flag.
- `github.ts:56`: `call` would send the token to any absolute URL. No caller does this today. Remove the branch.
- `gitBackup.tsx:169`: the saved token is put back into the password field. Leave it blank.
- `index.ts:34-40`: `.obsidian/plugins/*/data.json` is backed up, and plugins often keep API keys there. Say so in the public repo warning.
- `CanvasView.tsx:153`: `drag` in the poll is a stale closure, always null. Use a ref.
- `CanvasView.tsx:588`: a cancelled drag never schedules a save.
- `CanvasView.tsx:311-315`: a touch that starts on a card is not tracked, so pinch fails there.
- `CanvasView.tsx:456`: Enter on a focused link inside a card starts editing instead of following it.
- `CanvasView.tsx:724`: `aria-selected` is not valid on `role="group"`. The file picker does not return focus on close.
- `gitBackup.tsx:349`: a network error shows "didn't exist in that backup". After a restore, focus falls to the page body. The `+`/`−` labels on plain spans are not announced.
- `gitBackup.tsx:119`: after a failure, auto backup retries every minute with a full vault read.
- Performance: each pan or drag frame re-renders all cards and re-parses their Markdown (about 50 ms per 1000 small cards, measured). Memoize `NodeBox`. Renaming a canvas reindexes the whole vault (`vault.ts:449`).
- `github.ts:74`: `empty` relies on `size === 0`, which GitHub updates lazily. Use the 409 from `head()`.

## Checked and clean

- Git blob sha matches git for empty and text input (verified).
- Line and word diffs rebuild both sides exactly over 500 random cases (verified).
- Raw HTML in cards: `onerror`, `<svg onload>`, `javascript:` and `file:` hrefs are stripped (verified).
- Link nodes and card links only open `http(s)` on click, with `noopener`.
- A missing branch in a non-empty repo is created correctly (verified).
- The retry after "branch changed" restarts from the new head (existing test).
- The token lives only in localStorage under the plugin's key. It is not written to the vault, logged, or put in error text. Vault plugins can't take the `git-backup` id.
- Canvas flush on note switch, rename and unmount writes to the right path (traced).

## Resolution

Fixed:
- H1. `parseCanvas` throws on text that isn't a canvas. The view shows the board read-only with a notice and never saves until the file can be read again.
- H2. `lastText` is set only after a write lands. A failed save keeps the edits and retries. The poll skips while there are unsaved edits, a save in flight or a drag, and drops a read that raced a save.
- H3. If the "Before restoring" backup fails, nothing is restored and the reason is shown.
- M1. The history entry remembers which note it was loaded for, and restore checks it is still that note.
- M2. The canvas view registers `applyExternal`, and restores of `.canvas` files go through it.
- M3. Backups stop before writing when the vault looks empty, when more than half the backed-up files (and over 20) would be removed, or when the repo has files but no `.hatch-backup` marker. The settings page offers a button to go ahead for the last two.
- M4. Card links run through `safeUrl`.
- M5. One backup runs at a time. Waiting callers queue.
- M6. The UTF-8 check keeps a byte-order mark, so the content id matches.
- M7. A file that can't be read is skipped and reported, instead of failing the backup. Memory use and backoff for very large first backups are still open.
- M8. Unknown node types and edges Hatch doesn't draw are kept and written back. Sizes are no longer raised and coordinates no longer rounded on save.
- M9. Renaming a note updates file cards in every canvas.
- M10. The selection bar has a Connections menu to connect to nearby items or remove a connection, all by keyboard.

Low, fixed: bad `%` escapes in card links, `parseCanvas('null')`, the client no longer accepts absolute URLs, the saved token isn't put back in the field, the public repo warning mentions plugin settings, the poll reads the drag from a ref, a cancelled drag saves what moved, Enter on a link in a card follows the link, `aria-selected` replaced by the label, the file picker returns focus, a network error is shown as an error, focus returns to the editor after a restore, diff lines are announced as added or removed, automatic backups wait 15 minutes after a failure, cards are memoized so a drag re-renders only what moved, and empty repos are detected from the 409.

Not changed: the `?e2e` fetch hook. Any script running in the page can already read the token from local storage, so the hook adds no new exposure.
