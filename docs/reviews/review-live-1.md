# Review: Live editing (1)

An independent review of live editing as committed in `9d83648` and `e4f0696`: the server rooms, the editor collab API, the live client, the sync engine changes (`hold`, `wins`, `follow`, `recheck`) and the app wiring.

How it was checked:

- Reading every file in the two commits.
- Scratch vitest tests against the real sync engine and server (`S` tests below), and against the real `LiveNote` and room code with a stub editor (`L` tests). All deleted afterwards.
- Scratch Playwright runs with two browsers on one encrypted vault, against a production build and a real server (`B` runs).

Each finding says whether it was verified by running code. Line numbers are from `e4f0696`.

The short version:

- The room code on the server is small and its ownership check is right. No way was found to reach another account's vault.
- The client is not safe yet. A short network drop can leave two devices with different text that both say "live". A slow device can write one note's text into another note's file.
- The sync handoff (`follow`, `wins`) trusts that the server copy is the newest and that the room holds every edit. Both are often false, and edits are lost or old text comes back.
- A plain join makes a "(my changes)" copy almost every time.
- Room memory has no byte limit, and there is no heartbeat.

## High

### 1. After a reconnect, a device silently skips its own earlier edits and drifts apart

- Where: `packages/live/src/note.ts:49` (one `clientID` for the life of the note), `:164-169` (`joined` replays the log with it), `packages/editor/src/editor.ts:250-257` (`receive`)
- Verified: yes, in the browser (B2)

`receiveTransaction` treats leading steps that carry your own client id as confirmations of your unconfirmed steps, and does not apply them. After a rejoin the editor starts from the room's snapshot with nothing unconfirmed. If the step log after that snapshot begins with this device's own steps, they are skipped. The version still moves forward, so nothing notices.

Scenario: A and B are in a room. B types " BBB" (the first steps after the snapshot). B's socket drops for a second and reconnects.

- B's heading loses " BBB" while A still has it. Both show "live" with two people.
- A's next typing throws `RangeError: Position 147 out of range` on B, which is caught and logged. B never gets A's text.
- Anything B types is now sent as steps made on a different document and lands in the wrong place for everyone else.
- B also got a second "(my changes)" copy.

Fix:

- Use a new client id on every `startCollab` (each `seed`, `joined` and rejoin). Then replayed steps are never mistaken for confirmations.
- Add a unit test that runs two real editors through disconnect and rejoin.

### 2. A message still being handled when you switch notes writes the old note into the new one

- Where: `packages/live/src/note.ts:148-149` (the only `stopped` check is at the top of `handle`), `:164-184` (`joined`), `:227-234` (`meta`), `:82-88` (`stop`)
- Verified: yes. L3 with a stub editor, and in the browser with `crypto.subtle.decrypt` slowed to 1.2 seconds

`handle` awaits the cipher and `onDiverged`, then keeps using the editor. The same editor is reused for the next note. Nothing rechecks `stopped` after an await.

Scenario (encrypted vault, slow phone or a large note): open Obsidian.md while another device has it open, then open Welcome.md before the join finishes. The old `joined` handler then calls `startCollab` with Obsidian's document on the editor that now holds Welcome. `onChange` fires, NoteSync saves, and Welcome.md on disk now contains Obsidian's text. The browser run showed exactly that. Welcome's own text is gone from this device and then syncs.

Related effects of the same gap:

- `meta` after an await puts the old note's frontmatter into the new note.
- If `stop()` runs during `await onDiverged`, `ready` is still false, so `stopCollab` is skipped. The editor stays in collab mode and `ready` flips to true on a stopped note (L4). The next note then loads as an edit with history, so undo brings back the previous note's text.

Fix:

- Check `this.stopped` after every await in `handle` and return.
- In `stop()`, always call `editor.stopCollab()`. It is already a no-op when collab is off.
- Better still, give `LiveNote` a guard the editor calls go through, for example `this.o.holds()` wired to `sync.holds(path, ed)`.

### 3. Leaving a session can replace newer local text with an older server copy

- Where: `packages/sync/src/index.ts:240-247` (`follow`), `:424-436` (`recheck`), `packages/app/src/cloud.ts:276-286`, `packages/app/src/store.ts:379`
- Verified: yes, at the engine (S2, S3). Seen in the browser as a silent revert that later healed

`follow` records whatever is on disk as agreed with the server, and the next run downloads the server copy over it. That assumes the server copy is newer and contains everything this device typed. Neither holds:

- The device that saves uploads 2 seconds after its last save, or every 30 seconds while typing goes on. So the server copy is usually older than the room. S2: the follower's "one two three" became "one" again.
- Text typed here that the room never confirmed is on disk but not on the server. S3: "UNSENT" was overwritten, with no copy anywhere.

Scenarios that lose text for good:

1. You type the last few words and switch notes before the room confirms them. `stop()` leaves at once, the steps are dropped, and the recheck overwrites your file.
2. The saving device has gone away without closing its socket (lid closed, phone in the background). There is no heartbeat, see finding 12, so it stays leader. The others keep editing, held, and nobody uploads. Each one that leaves gets its file put back to the old server copy. The leader never had those edits.
3. A joiner stuck in "joining" is already held (`peers.length > 1` gives it `follows`). It types, leaves, and the recheck overwrites what it typed.
4. The socket drops but sync still works. `disconnected` clears peers, the role goes to null, `follow` runs, and the older server copy replaces the file. The poller then reloads the editor with it.

Fix:

- Never overwrite on leave when the device had unconfirmed steps or was never merged (`offlineEdits`, `sendable()`, not `ready`). Release the hold without `follow` in that case so the normal rules make a conflict copy.
- Only take the server copy when it is known to be at least as new as the local one. One way: the saving device announces "saved through version N with hash H" in the room, and a follower only follows when its own version is at or below N. Otherwise it keeps the path held until that message arrives or the server copy changes after the leave.
- Do not treat `disconnected` as leaving. Keep the hold while the note is open and reconnecting.

### 4. The saving device wins over edits from outside the room, with no copy

- Where: `packages/sync/src/index.ts:407-411` and `:457`, `packages/app/src/store.ts:379`
- Verified: yes, at the engine (S1)

`wins` skips the conflict copy for any change to the path on the server. It cannot tell a save from the session apart from an edit by a device that was never in the room.

Scenario: the laptop leads a session. A tablet that was offline edits the same note and syncs before it opens the note. The laptop's next run drops the tablet's version without a copy and uploads its own. The tablet then pulls it. "TABLET OFFLINE EDIT" is in no file on either device.

It gets worse because the role sticks. `note.live` stays true after everyone else leaves, so a device that once led keeps `wins` for as long as the note stays open, alone.

Fix:

- Only win over a version the session produced. Track the hashes this session's devices uploaded (the "saved" message from finding 3 gives this), or have the saving device remember the hash it last uploaded and win only when the server copy is one that the room has seen.
- Any other server change takes the normal path: a conflict copy.
- Drop `saves` when the device is alone again.

## Medium

### 5. Almost every join makes a "(my changes)" copy

- Where: `packages/live/src/note.ts:92-96` (`changed`), `:168-175` (`joined`), `packages/editor/src/editor.ts:228` (`startCollab` calls `onChange`)
- Verified: yes, in the browser (B1)

`startCollab` with the room's document calls `onChange`, which calls `LiveNote.changed()` while `ready` is false. That sets `offlineEdits`. The next line then sees `offlineEdits && markdown differs` and calls `onDiverged`.

Scenario: A types alone. B, whose file is a few seconds behind, opens the note. B gets "Obsidian (my changes).md" and a warning toast, though B typed nothing. Every reconnect does it again (B2 made "(my changes) 1.md").

Fix:

- Read `offlineEdits` into a local before `startCollab`, or ignore `changed()` while a join is being applied.
- Keep the real protection. Edits made before the `LiveNote` existed (typed offline yesterday, not yet synced) are not flagged today and only survive because of this bug. Compare the file with the sync base, or ask NoteSync whether it has unsynced edits, before replacing the document.

### 6. A failed message leaves the device held, unmerged and labelled "live"

- Where: `packages/live/src/note.ts:78` (errors are only logged), `:186-196` (gap means leave and join), `packages/app/src/store.ts:379`
- Verified: partly. The stuck "live" state was seen in B2. The rest is from reading

When `joined` or `steps` throws (a step that will not apply, a snapshot with a node type this device's plugins do not have, a decrypt error), the handler stops halfway. The header still shows people, the path stays held, and this device's typing goes nowhere. Leaving then hits finding 3. A bad step in the log also loops: each new message is a gap, each gap is a rejoin, each rejoin replays the bad step and can add another copy.

Fix:

- On any error in `joined` or `steps`: stop collab, mark the note offline, release the hold without `follow`, tell the person, and retry with backoff.
- Send a schema fingerprint with the snapshot and refuse to join with a clear message when it differs.

### 7. Renaming a live note splits it in two

- Where: `packages/app/src/components/NoteView.tsx:161` (returns before `startLive`), `:173-176`
- Verified: yes, in the browser (B4)

A rename changes `activePath`, the cleanup stops live, and the effect returns early because the editor already holds the note. Live never restarts on the renaming device. The other device stays in the old room, becomes the saver, and its next edit beats the delete.

Result in B4: both devices ended with Obsidian.md and Renamed.md, each with different new text.

Fix:

- Call `startLive()` in the "already showing this note" branch.
- Tell the room about a rename (a `moved` message with the sealed new path) so peers retarget instead of resurrecting the old file. Do the same for delete, or at least show peers that the note was deleted.

### 8. Quitting mid session gives a conflict copy on the next start

- Where: `packages/app/src/cloud.ts:44-46` (held and leading sets live in memory only)
- Verified: no, from reading. It is the engine's normal "changed on both sides" path

`follow` only runs from `stop()`. Closing the tab or the app while others are in the note skips it. On the next start the local file differs from the base, the server copy has moved on, and the engine keeps both.

Fix: store the live paths in `SyncState` when the role is set, and treat them as released (with the safer rules from finding 3) on the next start.

### 9. `follow` races a running sync and is forgotten

- Where: `packages/sync/src/index.ts:240-247`, `:324`, `:495`
- Verified: yes, at the engine (S5)

`follow` loads and saves the state on its own. A run in progress saves its older copy afterwards, so `recheck` and the new base are lost. In S5 a conflict copy appeared. `follow` can also write back a state from before the run and undo the run's bookkeeping.

A second order problem: `NoteView` calls `stopLive()` before `sync.flush()` (`:142-143` and `:175`), so `follow` can hash the file before the last save lands. S4 at the engine gave a conflict copy. It did not reproduce in the browser.

Fix:

- Queue `follow` behind the running sync (`await this.running` first, or apply it inside `once`).
- Flush the note before releasing the hold.

### 10. Two property edits at the same moment swap instead of settling

- Where: `apps/server/src/live.ts:268-272`, `packages/live/src/note.ts:98-102`, `:227-234`
- Verified: yes (L1)

The server sends `meta` to everyone except the sender. With two edits in flight each side applies the other's. L1 ended with A showing "from-b", B showing "from-a" and the room keeping "from-b". The saved file then differs from what one person sees.

Also, frontmatter travels as one string, so a change to `tags` on one device and `status` on another loses one of them even when they are seconds apart on a slow link.

Fix:

- Echo `meta` to everyone with a counter, and apply in server order.
- Later: send key level changes, or keep frontmatter in the document so steps cover it.

### 11. A room can hold gigabytes

- Where: `apps/server/src/live.ts:18-31`, `:243-266`, `:286-295`, `apps/server/src/app.ts:168-172`
- Verified: yes for the step log (S6: 300 messages left 300 MB in one room). The rest from reading

- The log is capped at 2000 steps, not bytes, and one step may be 2 MB. One room can reach about 4 GB. An account can open 20 connections with 20 rooms each.
- `/api/live/ticket` has no rate limit. The ticket map is only cleaned of expired entries once it passes 10,000, so a signed in client can grow it without bound inside each minute.
- `meta` adds 256 KB per room and a snapshot 2 MB.

Fix:

- Cap bytes per room (for example 8 MB of log, then ask for a snapshot or resync) and bytes per account across rooms.
- Cap steps at a sane size (64 KB) and keep the 2 MB limit for snapshots only.
- Rate limit the ticket route by account and by `clientIp`, and cap live tickets per account.

### 12. No heartbeat on either side

- Where: `apps/server/src/app.ts:185-205`, `apps/server/src/index.ts:24`, `packages/live/src/client.ts`
- Verified: no, from reading (no ping anywhere in the server or client)

A device that vanishes without closing its socket stays in the room, and stays leader, until TCP gives up. Followers stay held and nobody uploads (finding 3, scenario 2). A client on a dead socket also believes it is live and keeps typing into nothing.

Fix:

- Server: ping every 20 to 30 seconds and drop connections that miss two.
- Client: expect traffic or a pong within a window, else close and reconnect. Also reconnect on the browser's `online` event.
- Consider making the leader prove it is saving (the "saved" message), and pass the role on when it stops.

### 13. Every peer has your own name

- Where: `apps/server/src/app.ts:171`, `packages/app/src/components/NoteView.tsx:440-468`
- Verified: yes, in the browser (both peers were "Ann Lee")

Rooms only hold devices of one account, so every avatar, caret label and announcement says the same name. "Editing with Ann Lee" tells Ann nothing.

Fix: send the device label (`deviceLabel(platform)` already exists) and show "Phone", "Laptop".

## Low

### 14. Typing during the first snapshot can stall

- Where: `packages/live/src/note.ts:152-162`, `:120-128`, `apps/server/src/live.ts:244`
- Verified: yes (L2, with a cipher that takes longer for larger text)

After `seed`, `ready` is true while the snapshot is still being sealed. A keystroke then seals faster than the snapshot and reaches the server first. The server drops steps silently when there is no snapshot. `inflight` never clears, so this device sends nothing until someone else types.

Fix: set `ready` after the snapshot is sent. On the server, answer dropped steps with `behind` or `resync` instead of nothing. Add a resend timer for unanswered steps.

### 15. `behind` causes duplicate sends

- Where: `packages/live/src/note.ts:208-212`, `:202`
- Verified: no, from reading

`inflight` is cleared by any `steps` message and by any `behind`. A late `behind` for an old send triggers a resend of steps that are already on their way, which earns another `behind`. No step is applied twice, because the version check refuses them. It doubles traffic while typing.

Fix: have the server echo the refused version, and only clear `inflight` when it matches.

### 16. The message rate limit can cut off a held key

- Where: `apps/server/src/live.ts:28`, `:163-168`
- Verified: no, from reading

The limit is 400 messages in 10 seconds and going over closes the socket. A held Backspace sends about 30 step messages a second on a fast link, plus presence at up to 12 a second. A close means a rejoin for every open note.

Fix: batch steps on the client (send at most every 50 ms), and drop or delay over limit presence instead of closing.

### 17. "Reconnecting" never shows, and leaving is not announced

- Where: `packages/app/src/store.ts:377`, `packages/live/src/note.ts:214-223`, `packages/app/src/components/NoteView.tsx:446-448`, `:453-466`
- Verified: no, from reading

- On `disconnected` the peers are cleared and `live` becomes null, so the "Reconnecting" label and tooltip can never render. The person gets no sign that the session dropped.
- The status region is set to an empty string when the last person leaves, so screen readers hear nothing.
- "+2" has no name for screen readers.

Fix: keep the last known peers while offline and show the label. Announce "Ann's phone left". Give the overflow chip a label like "2 more".

### 18. Styles

- Where: `packages/app/src/styles/28-live.css:36`, `:69`, `:2-11`, `:13-20`
- Verified: no, from reading. No screenshots were taken

- `color: #fff` is a raw color outside a token definition, twice.
- The peer colors have no dark theme values.
- `.h-live` is absolutely placed at the top right of the header. Check it against the header controls at phone width and with a cover.

### 19. Smaller protocol and security notes

- Verified: no, from reading

- Cursors: `paintCursors` repaints every peer from stored raw positions whenever any presence arrives, so a caret that had been mapped through edits jumps back (`note.ts:138-141`, `:236-245`). Presence carries no version.
- Undo: `startCollab` and `stopCollab` build a new editor state, so undo history is lost on every join, leave and reconnect (`editor.ts:219`, `:233`).
- Sealing: the extra data is only the room id (`crypto.ts:251`). A hostile server could replay old steps or an old snapshot, or deliver a presence message as a step. Add the message type, and the version for steps and snapshots.
- The ticket rides in the URL, so it can end up in proxy logs. It is one time and lasts 60 seconds, which is acceptable. A short note in the deploy docs would help.
- Access is checked on join only. A deleted vault's rooms live on until people leave.
- Any peer can replace the snapshot (`live.ts:236`). Fine while rooms are one account, not once notes are shared.
- `Origin: null` is accepted on the socket. The ticket still gates it.

## What held up

- Ownership: the room key includes the vault id and `canUse` runs on every join. Messages for a room you are not in get `resync`. No cross vault path was found.
- The server never parses payloads. For encrypted vaults it sees a keyed hash for the room, sealed steps, sealed presence and sealed frontmatter. It does learn timing, sizes and the account name.
- Duplicate steps are refused by the version check, on the server and in `fresh = m.steps.slice(at - m.version)`.
- The seed handoff when the first leader leaves before sending a snapshot is handled.
- The shipped browser suite passes its own scenarios. It does not cover reconnects, a stale joiner, rename, or leaving with the server behind.

## Suggested order

1. Findings 1, 2 and 5. They are small client fixes and remove the worst corruption.
2. Findings 3, 4, 8 and 9 together. They need one design change: the saving device tells the room what it saved, and `follow` and `wins` act only on that.
3. Findings 6, 7, 11 and 12.
4. The rest.

## Resolution

Saving was redesigned around finding 3's suggestion. The saving device says what each upload holds (`saved`, with the step version), and the others act only on that:

- A device that edited along holds the file while it's live. On leaving, it waits up to 10 seconds to hear that a save holds everything it typed. Only then does the next sync take the server's copy, and only if the local file is still what the session left. Otherwise the normal sync rules apply, which keep both versions instead of losing one.
- `wins` is gone. A device that takes over saving starts from the upload it was told about (`adoptServer`). Edits from outside the room get a conflict copy as before.

Fixed:

1. A new client id for every session start.
2. `handle` checks it was stopped after every await, and `stop` always leaves collab mode. The suite switches notes quickly and checks the other note is untouched.
3. and 4. As above, with engine tests for both, including a tablet outside the room.
5. Session changes to the editor are marked, so they don't count as offline edits.
6. A message that fails starts the note over from the room's copy.
7. A rename restarts the room under the new name.
9. `follow` and `adoptServer` are queued and applied at the start of the next run.
10. The server sends property changes to everyone in its order, the sender too.
11. Steps are capped at 64 KB and the log at 8 MB per room. Tickets are rate limited per account and per network.
12. Clients ping every 25 seconds and reconnect after a quiet minute or when the browser comes back online. The server drops connections quiet for 75 seconds. While offline for 30 seconds a device stops holding the file.
13. Peers show the device name ("Mac browser").
14. The first snapshot goes before any steps.
16. The message limit is 1200 per 10 seconds.
17. Peers stay listed while reconnecting, and the "+2" chip has a name.
18. Peer text uses a token.
19. Sealed messages are bound to their kind (step, snapshot, meta, presence, saved).

The browser suite now also covers a dropped connection and quick note switching.

Still open:

- 8. Quitting mid-session can leave a conflict copy on the next start. No text is lost.
- 15. A late `behind` can cause a duplicate send. It's refused, so it only costs traffic.
- 19. Cursors can jump back after edits until the next presence message, and undo history resets on joining and leaving.
- Sharing a vault with other accounts, which needs per-room authority on snapshots.
