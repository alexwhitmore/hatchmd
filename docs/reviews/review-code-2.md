# Code review 2: data safety, security, accessibility

Independent pass, 2026-11-28. `pnpm vitest run` (148 tests) and `pnpm typecheck` pass. **Verified** findings were reproduced with throwaway tsx scripts (`MemoryFileSystem`, fake editor). The rest were traced in code. The new `setupCloud` code, which was still changing during this review, is out of scope.

## High

### H1. Desktop vault switch sends the old note's saves into the new vault
`apps/desktop/main/main.ts:68-74`, `packages/platform/src/desktop.ts:241-252`, `packages/app/src/store.ts:196-213`

- `vault:pick` calls `setVault()` in main as soon as the dialog returns. The renderer uses one `BridgeFileSystem` for every vault, so every `fs:*` call now reaches the new folder.
- `loadVault` then runs `flushActive()` and `Vault.open()`. Indexing a large vault takes seconds. During that time the old `NoteView` is still mounted and editable, and its `NoteSync` poll keeps running.
- **Scenario:** you open vault B while `Welcome.md` from vault A is on screen.
  - The 2.5 s poll reads B's `Welcome.md` and loads it into A's editor.
  - If you type during indexing, the save finds `disk !== base`. It writes `Welcome (conflict).md` into B and replaces B's `Welcome.md` with A's text.
  - If the path doesn't exist in B, a stray note is created there. Either way the edit never reaches A.
- **Fix:**
  - Make `vault:pick` return the path only. Switch with a separate `vault:activate` that the renderer calls after `flushActive()` and after unmounting the note view.
  - Better: pass a vault token with every `fs:*` call and have main reject calls with a stale token.
  - Set `ready: false` before `await Vault.open`.

### H2. A failed save is silently dropped when you switch notes or vaults (H3 from review 1 is still open)
`packages/app/src/noteSync.ts:95-108`, `:86-90`. **Verified.**

`save()` catches its own error, so `flush()` resolves. `load()` then detaches the editor, switches `path`, and calls `onState('idle')`, which clears "Not saved". The retry timer fires against the new note, finds nothing to save, and A's edit is gone. Repro: the write throws EBUSY, you type in A, then open B. A stays at its old content and the save states go `error → idle`. `loadVault` and `deleteNote` take the same path.

**Fix:** keep a `dirty` flag that only a successful write clears. Have `flush()` reject while dirty. `load()`, `loadVault` and `renameNote` should refuse to continue (or prompt) on rejection, and must not reset the save state to idle.

### H3. Case-only name differences overwrite notes on macOS and Windows
`packages/vault/src/vault.ts:403`, `:446`, `packages/plugins/src/core-plugins.ts:171-173`

`has()` and `freePath()` are case-sensitive map lookups. The default filesystems on macOS and Windows are not. The "rename can clobber" part of review-1 M5 was not fixed.
- **Rename:** "Draft" → "ideas" while `Ideas.md` exists. `has('ideas.md')` is false, and `fs.rename` replaces `Ideas.md`. The note is lost with no undo.
- **Daily notes:** with an Obsidian folder `journal/` and the default setting `Journal`, `vault.get('Journal/2026-11-28.md')` misses. `write()` then atomically replaces today's note with `# Saturday, Nov 28`.
- **create, MCP `create_note`, conflict copies:** same pattern.

**Fix:** keep a lowercase path set in `Vault` and use it in `has()`, `freePath()` and the rename guard, allowing only a true case-only rename of the same file. In `NodeFileSystem.rename`, `lstat` the destination and refuse if it exists and isn't the same inode. Daily notes should resolve an existing note case-insensitively and call `create`, never a blind `write`.

### H4. Plugin consent isn't tied to the code or permissions the user approved
`packages/plugin-api/src/host.ts:226-233`, `loader.ts:49-69`, `Settings.tsx` consent dialog, `apps/desktop/index.html:6`

`plugins:enabled:<scope>` stores only plugin ids. On every launch the host activates whatever `main.js` and `manifest.json` say at that moment.
- **Scenario:** a git pull, Syncthing or Obsidian Sync changes `.hatch/plugins/<enabled-id>/main.js`, or adds `vault:write` to the manifest. The new code runs at startup without a prompt.
- **What a plugin can reach:** it runs in the app realm. The desktop CSP allows `script-src blob:` and `connect-src https:`, so a plugin can call `window.hatch.fs.remove` and send data anywhere.
- **Misleading consent text:** the dialog tells users a plugin with no permissions can do "nothing beyond showing itself". `network` is never enforced (`docs/plugins.md` admits this).
- **Web scope collision:** on web the scope is `handle.name`, so two different folders that share a name also share consent.

**Fix:**
- Store `{ id, sha256(main.js), permissions }` when the user consents. Ask again on any mismatch, before `import()`.
- Change the dialog text to "Runs with full access to this vault and the network" until plugins are sandboxed.
- Scope web consent by something stable, such as a stored handle id.

## Medium

### M1. Append merge duplicates the appended text when the write fails
`packages/app/src/noteSync.ts:71-74`, `:89`. **Verified.**

`reloadEditor(out)` puts the merged text into the editor before the write runs. If the write throws, `base` keeps its old value. The retry reads `md = ours + appended`, still sees `disk.startsWith(base)`, and appends again. Result: `"mine\nagent\nagent\n"`.

**Fix:** reload the editor and set `base = out` together, and only after the write succeeds. On failure, retry the unmerged `md`.

### M2. Each retry of a failing save creates another conflict copy
`noteSync.ts:77-79`. **Verified.**

The copy is written before the main write. If the main file stays locked (OneDrive, antivirus), every backoff retry calls `freePath` and writes a new copy. In 3.5 s that produced `A (conflict).md`, `A (conflict) 1.md` and `A (conflict) 2.md`, and the count keeps growing.

**Fix:** after writing the copy, set `base = disk` so the next attempt is an ordinary save. Or write the copy only after the main write succeeds.

### M3. Untouched notes that don't round-trip count as edited, so outside changes get reverted
`noteSync.ts:159`, `packages/editor/src/bridge.ts:274`. **Verified.**

These inputs don't round-trip:
- `"---\na: 1\n---\n\n"` (properties followed by blank lines, common from templates) comes back as `"---\na: 1\n---\n"`.
- Whitespace-only files (`"\n\n"`, `"  \n"`) come back as `""`.

`check()` treats `getMarkdown() !== base` as local edits. So if an agent or a sync client edits the properties of such a note while it is open, Hatch writes a conflict copy and puts back the old text without you typing anything. Repro: `E.md` = `---\ntags: [a]\n---\n\n\n`, changed outside Hatch to `tags: [a, b]`. Hatch writes `E (conflict).md` and the file goes back to `[a]`.

**Fix:**
- Track dirtiness explicitly: an edit counter bumped in `changed()`, compared against the counter at the last save. Stop comparing serialized text.
- Return `frontmatter + trailing` when there are no blocks, and add these inputs to the torture round-trip tests.

### M4. Link rewriting on rename misses some links and edits code
`packages/vault/src/vault.ts:386-389`, `store.ts:360`. **Verified.**

- `[[note 3]]` resolves (and appears in backlinks) case-insensitively, but the rewrite compares case-sensitively. It stays broken after renaming `Note 3`.
- `[[Note 3]]` inside fenced code and inline code is rewritten.
- If the open note links to the renamed note, `updateLinks` writes it behind `NoteSync`'s back. Typing in it within 2.5 s triggers a conflict copy and reverts the link update.

**Fix:**
- Compare names case-insensitively.
- Rewrite only `wikilink` nodes, using the parsed blocks (skip `code`, `math` and `raw`).
- Send changes to the open note through the sync controller, with something like `sync.applyExternal(path, text)`, which reloads the editor and sets `base`.

## Low

- **L1. `check()` doesn't re-check after its awaits** (`noteSync.ts:152-168`). On slow storage, a save can finish between `check()`'s read and its comparison. `getMarkdown() === base` (the new base) then holds, so the editor reloads the *older* disk text and the next keystroke writes it back. **Fix:** capture `base` and a save counter before the read, and bail out if either changed or `this.timer` is set.
- **L2. Temp-file name can collide** (`packages/vault/src/node-fs.ts:75`). `${pid}-${Date.now()}` repeats for two writes to the same path within one millisecond, for example a plugin write overlapping a save. Both then write the same temp file, and the content can end up interleaved. **Fix:** add `randomUUID()`. Note also that rename-over turns a symlinked note into a regular file. Write through `realpath` for symlinked targets.
- **L3. CORS reflects `Origin: null` with credentials** (`apps/server/src/app.ts:17`). Sandboxed iframes and `data:` pages send `null`. Safe only while auth is bearer-only. **Fix:** allow `null` only without `credentials`, or only on bearer-only routes.
- **L4. Accessibility.**
  - `NoteView.tsx:323-327`: the cover in repositioning mode is a focusable `div` with `aria-label` but no role, so screen readers announce nothing useful. **Fix:** use `role="slider"` with `aria-valuemin/max/now` and `aria-valuetext="45% from top"`.
  - `ui.tsx:179`: `d.focus()` overrides `Confirm`'s `autoFocus` on Cancel. Alert dialogs should start on the least destructive button. **Fix:** skip the surface focus when the dialog contains `[autofocus]`.
  - `store.ts` notify and `Chrome.tsx:214`: the conflict message, which is the only notice that a copy was made, is a polite toast that disappears after 3.2 s. **Fix:** error toasts persist until dismissed and use `role="alert"`.
  - `Chrome.tsx:59`: `role="alert"` is added at the same moment as the text, which many screen readers don't announce. "Saved" is never announced. **Fix:** keep a permanent polite live region and put the text in it.
  - `Chrome.tsx:179-197`: the "Close panel" button sits inside `role="tablist"`, and the tabs have no arrow-key or roving-tabindex support. **Fix:** move the button out of the tablist and add arrow keys.

## Resolution

All findings fixed except one, with tests:

| Finding | Fix | Test |
| --- | --- | --- |
| H1 | Every desktop file call names its vault. Main refuses unknown vaults, so late saves land in the vault they came from. The app goes not-ready while the next vault indexes. | Electron check: `fs.list('/etc')` refused |
| H2 | NoteSync counts edits instead of comparing text. A note whose save failed stays pending and keeps retrying after you move on. Opening it again continues from the unsaved text. | `noteSync.test.ts` |
| H3 | `Vault.findPath` and `canonical` match case-insensitively. `write`, `freePath` and `rename` refuse case-only collisions. `NodeFileSystem.rename` refuses to replace a different file. Daily notes use an existing `journal/` folder and never overwrite. | `vault.test.ts` |
| H4 | Consent stores a SHA-256 of `main.js` plus the permissions. A changed plugin stays off and shows "changed since you turned it on". The dialog now says plugins have full access. | `host.test.ts` |
| M1, M2 | A merge is shown and becomes the base only after the write succeeds. A conflict copy is written once per disk version. | `noteSync.test.ts` |
| M3 | Notes with only properties or only whitespace round-trip exactly. | `bridge.test.ts` |
| M4 | Link rewrites ignore case and skip code and math. The open note is rewritten through the editor, as an undoable edit. | `vault.test.ts` |
| L1 | `check()` bails out if the base, the edit count or the timer changed while it was reading. | |
| L2 | Temp file names use a random UUID. | |
| L3 | CORS no longer allows credentials. Clients only use bearer tokens. | |
| L4 | The cover slider has `role="slider"` with values. Confirm starts on Cancel. Problem toasts stay until dismissed and use a permanent alert region. Save failures and recovery are announced. Panel tabs use roving focus and arrow keys, and Close sits outside the tablist. | `a11y-check.py` |

Still open: on the web, plugin consent is scoped by folder name. Two folders with the same name share consent until handles get stable ids.
