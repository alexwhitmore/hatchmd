# Code review 1: data safety, security, performance

Reviewer: independent pass over `packages/*` and `apps/desktop`, 2026-11-28.
Experiments were run with vitest/tsx against the working tree. Snippets live under `/tmp/hx/`.

## Summary

The block-level "emit `src` when canonical form matches" design is sound, and the CRLF and frontmatter round trips hold for untouched notes. The weak points are the save pipeline in `NoteView` and the plugin loader:

- **Two critical issues.** (1) Switching vaults, or switching notes while the editor is being rebuilt, writes an empty string over a note. (2) Community plugin code runs as soon as a vault opens, whether or not the user enabled the plugin.
- **The save path assumes nothing else touches the file.** There is no conflict check and no watcher. A failed write is marked as saved. Rename sends autosaves to the old path.
- **Editing a block corrupts constructs the parser doesn't model.** Inline HTML, footnotes, reference links, inline math and extra table cells are affected. Text is dropped or escaped. This only happens when that block is edited.
- **"Byte for byte" only holds when the whole note is untouched.** Any edit rewrites untouched neighbours: blank lines are inserted, a trailing newline is added, and an unclosed fence grows.
- **Backlinks performance was the worst hot path.** It is already being fixed in the working tree with a reverse index: 1648 ms down to 55 ms first call on a 2,000-note vault. Rename still triggers a full reindex.

---

## Critical

### C1. Vault switch (or note switch during an editor rebuild) overwrites a note with ""
`packages/app/src/components/NoteView.tsx:76-157`, `packages/app/src/store.ts:175-200`

**What happens.** `NoteView` is not keyed by vault (`App.tsx:104`). `loadVault` sets `vault` first and `activePath` only later (`store.ts:185`, `:197`). In the commit where `vault` changes:
1. The rebuild effect destroys the old editor and creates a new **empty** editor. It then starts an async `vault.read(state.current.path)`. That is the *old* path, read against the *new* vault.
2. The load effect runs `await flush()` in the same tick. `editorRef.current` is the new empty editor, so `getMarkdown()` returns `''`. `s.path` is the old path. `s.saved` holds the old note's content, which differs from `''`.
3. As a result, `vault.write(oldPath, '')` runs against the **new** vault. `flush` is the current render's closure, which captured the new `vault`.

**Result.** If the new vault has a note at the same path, it is truncated to zero bytes. A shared path like `Welcome.md` is likely: Hatch's default vault and Obsidian's starter vault both have one. Otherwise a stray empty note is created in the user's vault.

The same mechanism fires without a vault switch. Enable or disable a plugin that registers an editor extension (which bumps `extensionsVersion`), then click another note before the re-read resolves. The previous note is written as `''`.

**Repro (traced).** On desktop the default vault opens `Welcome.md`. Choose "Open vault" and pick a folder containing `Welcome.md`. That file is now empty.

**Fix.**
- Make "which file does this editor hold" a property of the editor instance, not of a shared ref. Set `loadedPath` only after `setMarkdown` and clear it on destroy. `flush` must return early unless `editorRef.current.loadedPath === s.path`.
- Key the note view by vault: `<NoteView key={vaultLocation || vaultName} />`. Then a vault switch unmounts the view, after the old editor has been flushed against the old vault.
- In the rebuild effect, don't create an empty editor and fill it later. Read first, then `createEditor({ content: md })`. Alternatively, keep the old editor alive until the new content is ready.

### C2. Every vault plugin's `main.js` runs when the vault opens, enabled or not
`packages/plugin-api/src/loader.ts:44-48`, `packages/plugin-api/src/host.ts:126-142`, `packages/app/src/store.ts:191-195`

**What happens.**
- `loadVaultPlugins` calls `import(blobUrl)` for every `.hatch/plugins/*/main.js` at load time. Importing executes the module's top-level code. The "off until the user turns them on" consent dialog in `Settings.tsx:362` only controls whether `activate()` is called, which is too late.
- **Web build.** There is no CSP, so a shared vault or a git-cloned folder runs arbitrary JS as soon as it opens. That JS holds the user's File System Access handle and can read, write and delete the folder.
- **Desktop.** The CSP `script-src 'self'` blocks `blob:` imports. Community plugins therefore never load on desktop, which is a functional bug.
- **Consent is global, not per vault.** `plugins:enabled` lives in global `localStorage` and is keyed only by plugin id. Enabling `foo` in vault A auto-enables any plugin named `foo` in vault B.
- **Plugins leak across vault switches.** `loadVault` never unregisters or deactivates the previous vault's plugins. Their context resolves `this.b.vault()` lazily, so a plugin from vault A keeps running with access to vault B.

**Fix.**
- Read manifests only at load. Import `main.js` only inside `activate()`, after consent.
- Store consent per vault, keyed by `vaultLocation` plus a hash of `main.js`. Ask again if the hash changes.
- On `loadVault`, deactivate and unregister every non-builtin plugin before registering the new set.
- Pick one execution model: either a Worker/iframe sandbox, or same-realm with an explicit CSP that allows `blob:` only for that loader. Until then, the permission list is advisory. The UI should say "full access" instead of listing permissions.

---

## High

### H1. Rename sends autosaves to the old path, which duplicates the note and leaves the user on a stale copy
`packages/app/src/store.ts:263-273`, `packages/vault/src/vault.ts:324-330`, `NoteView.tsx:56-72`

**What happens.**
- `renameNote` runs `await v.rename()`, which does `fs.rename` and then a **full `reindex()`** that re-reads every note. On desktop that goes over IPC and takes seconds on big vaults. Only after it finishes does it set `activePath`.
- During that window, `NoteView.state.current.path` is still the old path. Any pending or new autosave calls `vault.write(oldPath, ...)` and recreates the old file with the newest text.
- The load effect then flushes to the old path again and opens `to`, which holds the pre-edit text. The user keeps editing the stale copy. The newest text sits in a resurrected file that may be missing from the index, because `reindex` cleared the maps mid-flight.
- `deleteNote` (`store.ts:275`) has the same shape. A pending timer resurrects the deleted file.

**Fix.**
- Add `store.flushActive(): Promise<void>`, registered by `NoteView`. Await it at the top of `renameNote` and `deleteNote`.
- Retarget the editor synchronously, before any await. Set `state.current.path = to`, or cancel the timer and mark the editor read-only until the rename resolves.
- Make `Vault.rename` incremental: move the `notes`/`files`/`lower` entries, then call `filesChanged()`. A full reindex isn't needed.

### H2. External changes are silently overwritten (MCP agent, sync clients, other editors)
`NoteView.tsx:56-72`. The app has no file watcher anywhere (`grep watch` finds none).

**What happens.** `flush` writes `getMarkdown()` without checking whether the file changed on disk since it was loaded. Typical case: an agent calls the MCP tool `append_to_note` (`packages/mcp/src/server.ts:120-127`) on the open note. The next keystroke in Hatch saves the editor's copy and erases the append. The same applies to Obsidian Sync, iCloud, git pulls and a second Hatch window. For an "agent-native" app this is the main multi-writer path, and it loses data.

**Fix.**
- Before each write, `const disk = await vault.read(path)`. If `disk !== s.saved`, the file changed under us. Do a 3-way merge per block, with base `s.saved`, ours = editor, theirs = disk. The SourceBlock model makes that tractable. If the merge fails, stop autosave and show a conflict banner instead of writing.
- Add watching: `fs.watch` or chokidar in `apps/desktop/main` pushed over IPC, polling of `getFile().lastModified` on web. Reload untouched open notes when they change.

### H3. A failed write is recorded as saved, so the edit is dropped on the next note switch
`NoteView.tsx:63-71`

**What happens.** `s.saved = md` runs *before* `await vault.write`. If the write throws (EBUSY or EPERM from OneDrive or antivirus, a full disk, a revoked File System Access permission), the next `flush` sees `md === s.saved` and returns. The note-load effect then resets `saveState` to `'idle'` (`:148`). Switching notes discards the unsaved text with no visible error.

**Fix.** Set `s.saved = md` only after the write resolves. In `catch`, schedule a retry with backoff. Make the load effect refuse to switch, or prompt, while `saveState === 'error'`.

### H4. Editing a paragraph escapes inline HTML, footnotes, reference links and inline math
`packages/markdown/src/inline.ts:310-337` (escapeText), with no parser support for these constructs.

**Confirmed by the bridge edit experiment**, appending "X" to the block:

| Input | Output |
|---|---|
| `See [docs][r] and[^1].` | `See \[docs\]\[r\] and\[^1\].X` (links and footnote broken) |
| `Press <kbd>Ctrl</kbd>` | `Press \<kbd>Ctrl\</kbd>X` |
| `text <!-- note --> more` | `text \<!-- note --> moreX` (comment becomes visible) |
| `Area $\pi r^2$ and $a_1 * b_2$` | `Area $\\pi r^2$ and $a_1 \* b_2$X` (math broken in Obsidian) |
| `[ref]: https://x` (definition paragraph) | `\[ref\]: https://x` (every use of `[ref]` breaks) |
| `[[Note [draft]]]` | `\[\[Note \[draft\]\]\]` |
| `    indented code` | ` indented code` (indentation lost, block turned into a paragraph) |
| `$$a$$ and $$b$$` | `$$\na$$ and $$b\n$$` |

**Fix.** Add opaque inline tokens to the AST: `{ type: 'raw', text }` for inline HTML and comments, `$…$` math, footnote refs `[^x]`, reference links `[t][r]`/`[t][]`/`[t]`, and autolinks kept as written. Emit them verbatim and never run escapeText on them. Parse link reference definitions and footnote definitions as `raw` blocks. Parse 4-space indented code as a `code` block with `fence: ''`. Add every row above to `markdown.test.ts` as an edit test, not only as a round trip.

### H5. Editing a table drops cells beyond the header width
`packages/markdown/src/block.ts:367-371`

**Repro.** Edit the header of `| a | b |\n|---|---|\n| x | y | z |` and it saves as `| aX | b |\n| --- | --- |\n| x | y |`. The `z` cell is deleted.

**Fix.** Keep `width = max(row lengths)` and pad the header and `align` with empty or null values instead of truncating. Alternatively, if any row is wider than the header, parse the table as `raw` with kind `table`.

---

## Medium

### M1. Any edit rewrites untouched neighbouring blocks
`packages/editor/src/bridge.ts:237`, `:246`

Confirmed with untouched round trips through `markdownToPM`/`pmToMarkdown`. These are written as soon as any other block in the note is edited:
- `para\n# Heading` becomes `para\n\n# Heading`. The same happens for a paragraph, list, quote or table followed by a fence, list, quote or heading.
- `no trailing newline` gets a `\n` appended (`meta.trailing || '\n'`).

Line 237 forces `\n\n` after a "soaking" block type even when both blocks are verbatim. That defeats the keep rule on line 235. This causes git-diff churn across synced vaults and breaks the stated promise.

**Fix.** Apply the soak rule only when one of the two neighbours is not verbatim: `if (!keep && newlines < 2 && prevType && SOAKS.has(prevType)) gap = '\n\n'`. Return `out + meta.trailing` unchanged when the last block is verbatim. Add `'\n'` only when it was edited.

### M2. Unclosed fences and math grow on every edit session, and lists starting with a block are rewritten
`packages/markdown/src/block.ts:95`, `:120`, `packages/editor/src/bridge.ts:88`

- An unclosed fence or `$$` takes `lines.length - 1` as its last line, which is the empty line after the final `\n`. So `src` includes the trailing newline, `trailing` is `''`, and line 246 adds another one. Confirmed: `"```\nunclosed\n"`, then `"…\n\n"`, then `"…\n\n\n"`, one extra line per edit session. **Fix:** stop at the last non-empty line, so `endIdx` skips a trailing empty line.
- `- ```\n  code\n  ```` becomes `- \n  ```…` because `blockToPM` inserts an empty paragraph and `blockFromPM` keeps it (`i === 0`). The same happens for `- > quote` and `- # h`. The editor also shows a phantom empty line. **Fix:** allow `list_item` content to be `block+`, or mark the inserted paragraph with `synthetic: true` and drop it in `blockFromPM`.

### M3. Plugin-defined node types are silently dropped on save
`packages/editor/src/bridge.ts:196-197`, `:226`

`blockFromPM`'s default branch flattens unknown nodes to a paragraph made of their *direct inline children*. A plugin block node with block content or attrs only serializes as `''`, and `isEmpty` then drops it. The extension API says plugins get "the exact API the app is built on", but there is no serialization hook.

**Fix.** Add `toMarkdown(node)` and `fromMarkdown` hooks to `Extension`. When no hook exists, emit `node.attrs.src || node.textContent` as a `raw` block rather than dropping it.

### M4. Editor rebuild re-reads the file while the flush write is still in flight
`NoteView.tsx:114-124`

The cleanup calls `void flush()`, which starts `fs:writeText`. The new effect immediately calls `fs:readText`. In `main.ts` both handlers run concurrently, and `writeText` awaits `mkdir` first, so the read usually wins. The editor reloads the pre-flush content and sets `s.saved` to it. The next keystroke saves the stale text, so the last edits before the rebuild are lost.

**Fix.** Chain the reads behind the write: `const pending = flush(); … await pending; vault.read(...)`. Better, hand the in-memory markdown to the new editor instead of re-reading.

### M5. Disk writes are not atomic or serialized, rename can clobber, remove can delete the vault root
`packages/vault/src/node-fs.ts:170-198`, `apps/desktop/main/main.ts:51-59`

- **Not atomic.** `writeFile` truncates and then writes. A crash or power loss leaves a partial or empty note. Two overlapping writes to one path (possible on slow or network sync folders) can finish out of order, and the older text wins. **Fix:** write to `path.tmp-<rand>`, `fsync`, then `rename`. Use a per-path promise queue in `Vault.write`.
- **Rename can clobber.** `rename` overwrites an existing destination. `freePath` checks the case-sensitive index only. On macOS or Windows, renaming `A.md` to `b` while `B.md` exists replaces `B.md`. **Fix:** `stat` the destination first. Refuse if it exists, unless it is the same inode (a case-only rename).
- **Remove can delete the root.** `remove('')` and `remove('.')` normalize to the root and run `rm -rf` on the whole vault. Any renderer code, including a community plugin, can call `window.hatch.fs.remove('')`. **Fix:** throw when `normalizePath(p) === ''` in `remove`, `rename` and `writeText`. Use `shell.trashItem` for note deletion; today it is irreversible, and the dialog even says so.

### M6. Tag decorations rescan the whole document on every transaction
`packages/editor/src/core.ts:519-532`

`props.decorations` runs `doc.descendants` and a regex over all text on every keystroke and every selection change. That is O(doc) per cursor move, and noticeable on long notes.

**Fix.** Move the decorations into plugin `state`. In `apply`, `map` the old DecorationSet through `tr.mapping` and rescan only the textblocks touched by `tr.steps`, using each step map's ranges.

### M7. Theme "no CSS injection" filter is bypassable
`packages/theme/src/index.ts:305-309`

The blocklist `/[;{}]|url\(|expression/` misses several things:
- `image-set("https://x/beacon.png" 1x)` needs no `url(`.
- A CSS escape like `\75 rl(https://x)` is tokenized as `url(` once escapes are processed.
- `/*` comments out the remaining declarations in `cssText`.

Only `bg`, `text` and `accent` are colour-checked. A value like `surface`, used as `background: var(--h-surface)` in the CSS, can therefore load remote images: a beacon on each note view, allowed by desktop CSP `img-src https:`.

**Fix.** Allowlist instead: accept only values that `parseColor` handles, or `hsl()`/`color-mix()` with validated arguments. Allow a strict box-shadow grammar for `shadow` and `shadowLg`. Reject everything else.

### M8. Rename doesn't update links, and resolution can pick hidden files
`packages/vault/src/vault.ts:167-184`, `:324`

- Confirmed: after renaming `Note 3`, 10 backlinks drop to 0 and `[[Note 3]]` stays unresolved everywhere. A same-named note elsewhere may silently resolve instead. **Fix:** `rename` should rewrite `[[old]]`, `[[old|…]]`, `[[old#…]]` and relative `](old.md)` links in the reverse-index sources. Rewrite through the parsed AST so only wikilink and link targets change.
- `files` includes dot paths, so `[[Foo]]` resolves to `.trash/Foo.md`. It is shown as existing, and `openLink` opens a hidden note. **Fix:** skip `HIDDEN(p)` paths in `nameIndex()` and in the exact-path checks.

### M9. Last edits are lost when the window closes
`NoteView.tsx:120-122`

`beforeunload` starts an async flush that is not awaited, and the edit timer is 350 ms. On Windows and Linux, `window-all-closed` calls `app.quit()`, which can win the race.

**Fix.** In main, `win.on('close', e => { e.preventDefault(); win.webContents.send('flush'); })`. Destroy the window after the renderer replies through `ipcRenderer.invoke('flushed')`. On web, keep the `visibilitychange` flush.

---

## Low

- **L1. `setNoteProperty` targets the wrong note during a load.** `store.ts:398-401` compares `path === activePath`, but during the note-load window the editor still holds the previous note. The property lands in the previous note's frontmatter and is saved there. **Fix:** compare against the editor's `loadedPath` from C1.
- **L2. Typing during a load is lost.** Keystrokes typed between `await flush()` and `setMarkdown` in the load effect (`NoteView.tsx:138-145`) go to the old note's doc and are then replaced. **Fix:** set the editor non-editable during the load, or flush again right before `setMarkdown`.
- **L3. `setFrontmatterField` can orphan list items.** Confirmed: removing `sources:` with unindented items containing `:` leaves orphan `- https://a.com` lines, which is invalid YAML (`frontmatter.ts:73`). Also, "Remove cover" writes `cover:` instead of deleting the key (`NoteView.tsx:371`). **Fix:** treat any `^- ` line as continuation regardless of colons, and pass `undefined` for the cover.
- **L4. CRLF notes get mixed line endings.** A multi-line edited block is emitted with `\n` inside, while the gaps keep `\r\n`. **Fix:** detect the dominant EOL in `markdownToPM`, store it in `DocMeta`, and convert fresh output.
- **L5. MCP issues.**
  - `read_note` with a hidden `.md` path, such as `.trash/x.md`, crashes on `v.get(path)!` (`server.ts:73`).
  - `create_note` can write into `.hatch/`.
  - `fresh()` re-reads the entire vault whenever more than 1 s has passed (`:23-29`), which is O(vault I/O) per tool call.
  - **Fix:** reject `HIDDEN` paths, and use mtime-based incremental reindex.
- **L6. Electron IPC hardening.**
  - Handlers don't check `event.senderFrame.url` (`main.ts:48`).
  - `abs()` is lexical, so a symlink inside the vault lets writes escape it (`node-fs.ts:139`).
  - **Fix:** validate the sender. Use `realpath` on the parent directory before writes and check that it stays under `realpath(root)`.
- **L7. Unresolved-link styling goes stale.** The wikilink node view computes `linkExists` once (`core.ts:455`), so the unresolved styling stays after the target is created. **Fix:** re-render wikilink views on vault `created` and `deleted` events, for example with a decoration plugin keyed on `indexVersion`.
- **L8. StatusBar selector work.** StatusBar calls `vault.backlinks()` inside a `useAppState` selector (`Chrome.tsx:91`), so it runs on every `store.set`, including scroll. The reverse index makes this cheap now, but it still sorts on every call. **Fix:** select `indexVersion` and `useMemo` the count.

## Verified as fixed in the working tree during review

- `Vault.backlinks` now uses an incremental reverse index plus a basename index (`vault.ts:186-255`). Synthetic vault with 2,000 notes and 10 links each: the first call went from 1648 ms to 55 ms, and later calls are O(k).
- Tree rebuild is skipped on `changed` events (`store.ts:178`).
- One residual: `Vault.rename` still runs a full `reindex()` (60 ms in memory, seconds on disk over IPC), which is what widens H1.
