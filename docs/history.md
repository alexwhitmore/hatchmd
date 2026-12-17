# Version history

Hatch keeps older versions of every Markdown note on this device so you can compare, copy or restore them without an account or Git backup. Local versions don't sync and are erased if you clear site data, so use sync or Git backup when you need an off-device backup.

## Open, compare and restore a version

Open **Version history** from the note's **…** menu or the command palette. The **History** panel opens and lists the open note's versions, newest first, with how long ago and how the size changed.

In the panel:

- Click a version to see what changed since then. Removed lines are from that version. Added lines are in the note now.
- "Restore this version" puts the old text back. The text you had is kept as a version first, and undo works too.
- "Copy" copies that version as Markdown.
- Notes you deleted in Hatch show under "Deleted notes". "Bring back this note" writes the last kept text to the same path, and puts the note's comments back (see [Comments](comments.md)).
- With Git backup set up, the same panel also lists the note's GitHub backups in a second group.

## When a local version is kept

- The first time you edit a note on this device, the text from before the edit is kept.
- After that, a save is kept when it differs from the newest version and that version is at least 5 minutes old.
- A large change is kept right away: 2,048 characters or more, or more than 20% of the note when that is at least 200 characters.
- The current text is always kept before a restore, before a change from outside Hatch is loaded into the open note, and before a note is deleted in Hatch.
- Text that matches the newest version is never kept twice. Empty text is never kept.

## Local version history limits

- 100 versions per note. The oldest go first.
- Versions older than 60 days are dropped.
- About 50 MB across all notes (counted in characters). Past that, the oldest versions go first, whichever note they belong to.
- Versions follow a note when you rename it in Hatch.
- Only notes (`.md`) have versions. Canvases, collections and attachments do not.
- Local versions stay in storage on this device. They do not sync and are not stored in the vault. Clearing site data removes them. Use Git backup or sync for a copy somewhere else.
- If the browser won't open IndexedDB (some private windows, storage turned off), versions are kept in memory instead. The panel then says "Versions are kept only until you close Hatch on this device".
- Turning off the "Version history" plugin stops recording and hides the panel. Versions already kept stay.

## Synced versions

When the vault syncs, the History panel also shows "Synced versions": every save that reached the Hatch server, from any device and anyone the vault is shared with, with who saved it.

- Saves by one person within 5 minutes of each other are one version (for up to 30 minutes), unless a save changes a lot (the same size rule as above).
- A save an agent made through Hatch's MCP tools or the in-app chat shows as "You, via Claude Code" (or the person's name and the agent). It is never folded into the person's own saves, so the text from just before the agent wrote is always a version you can restore. Hatch knows the agent wrote it when the note goes up exactly as the agent left it: edit it yourself before it syncs and the version is yours. The agent's name goes to the server as plain text, also for end-to-end encrypted vaults.
- The server keeps the newest 100 versions of each file, for 30 days on the free plan and a year on paid plans (`HATCH_HISTORY_DAYS`). A deleted file's versions go when its days are up. History can take up to twice the owner's storage, and past that the oldest versions go first.
- Everyone who can read the vault can read its history, including versions saved before they joined and versions of deleted files. Remove anything you don't want them to see before you share, and know it stays in the history for the plan's days.
- Moving to a plan with fewer days drops the versions past them on the next save.
- Restoring writes the old text as a new save, and going back to text a file held before is always its own version, so it syncs to everyone and shows in the history as yours. Viewers can compare and copy, not restore.
- End-to-end encrypted vaults keep their history encrypted too. The server lists versions by a keyed id and only the devices with the passphrase can open them.

## In the code

- `packages/app/src/history.ts` holds the rules (`VersionHistory`) and the `VersionStore` interface, with `MemoryVersionStore` for tests.
- `packages/app/src/historyDb.ts` is the IndexedDB store. Text sits in its own object store, so listing never loads it. `DeviceVersionStore` is what the app uses: IndexedDB, or `MemoryVersionStore` when it can't be opened (`history.temporary` is then true).
- `NoteSync` reports saves through `onSaved` and `onReplaced`. `store.history.saved` only queues the text. The IndexedDB work runs about 1.5 seconds later and can never fail a save.
- `store.restoreFile` and `store.deleteNote` call `store.history.snapshot`. `store.renameNote` calls `store.history.renamed`.
- `packages/app/src/historyPanel.tsx` is the panel and the built-in `history` plugin. Other features add a group with `addHistoryGroup` (Git backup does).
- `packages/app/src/components/DiffView.tsx` draws the diff for both groups. It is a labelled group that can be focused and scrolled by keyboard, and each changed line starts with a hidden "Added:" or "Removed:".
- Tests: `packages/app/src/history.test.ts` and `scripts/e2e-history.py`.
