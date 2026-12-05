# Security review 1: sync and end-to-end encryption

Scope: `packages/sync/src/{crypto,index}.ts`, `apps/server/src/{sync,app}.ts`, `packages/app/src/cloud.ts`.
Verified findings were reproduced with throwaway tests against the in-process server (same harness as `apps/server/src/sync.test.ts`). Traced findings were followed in code only.

## Summary

| # | Severity | Finding | Status |
|---|----------|---------|--------|
| 1 | High | A remote edit skipped by the pre-write re-check is never pulled. The file stays stuck on 409 | Verified |
| 2 | High | Case-insensitive file systems silently destroy one of two colliding notes | Verified |
| 3 | High | A malicious server can downgrade a new device to plaintext sync | Traced |
| 4 | High | A malicious server can roll back or resurrect encrypted files and inject files | Verified |
| 5 | Medium | The vault root key sits in localStorage, readable by plugins | Traced |
| 6 | Medium | Upload size limit is enforced only after buffering the body | Verified |
| 7 | Medium | No per-user quotas on vaults, files or tombstones | Traced |
| 8 | Low | Mass-delete confirmation is not bound to the held set | Traced |
| 9 | Low | Ciphertext metadata leaks | Traced |
| 10 | Low | KDF parameters from the server are not bounded | Traced |
| 11 | Low | "Deleted here, edited there" overwrites without a re-check | Traced |

---

## 1. Skipped remote change is lost, file livelocks (High, verified)

`packages/sync/src/index.ts:310`, `:351`, `:368`

If the user saves between `scan()` and the pull, the re-check returns early, but `st.rev` still advances past that change (`:351`). The next push uses the old base, gets a 409, and the 409 is ignored apart from `again` (`:368`). The change is never offered again.

**Scenario (reproduced):** A edits `X.md` and syncs. B saves `X.md` locally during B's pull. Three runs on B each end with `again: true`, no conflict copy and nothing pushed. A keeps "from A" and B keeps "from B" forever. The status shows "Synced" because `again` is not surfaced.

**Fix:**
1. Don't advance `st.rev` past a page that had a skipped change. Or keep a `pending` set of paths and re-run them in the next round.
2. On 409, treat `r.current` as `theirs`: download it and run the same conflict branch.
3. Surface `again` after the last round as a non-idle status.

## 2. Case-insensitive collisions delete a note (High, verified)

`packages/sync/src/index.ts:233-245`, `:371`, `apps/server/src/sync.ts:32`

Paths are compared as exact strings. On macOS and Windows, `Note.md` and `note.md` are the same file.

**Scenario (reproduced):** Linux device A has `Note.md` ("UPPER original") and `note.md` ("lower"). Mac device B pulls both into one file. Its scan then lists only one, so B deletes the other on the server and uploads "lower" over `Note.md`. A ends with `Note.md = "lower"` and `.trash/note.md = "lower"`. "UPPER original" no longer exists anywhere. NFC vs NFD names on macOS behave the same way.

**Fix:**
1. In the engine, key by `path.normalize('NFC').toLowerCase()` and detect collisions before writing.
2. On a collision, pull the second file to a conflict path instead of overwriting.
3. Optionally, have the server reject a new path that case-folds onto an existing live path.

## 3. Encryption downgrade on link (High, traced)

`packages/app/src/cloud.ts:89-94`

The client decides whether a vault is encrypted only from `remote.encryption` in the server's vault list. A server that returns `encryption: null` for an encrypted vault skips the passphrase prompt. The new device then links in plaintext mode and uploads every local note with its real path and content. Devices that are already linked are safe because they read `link.encryption` from local settings.

**Fix:**
1. Make encryption a client-side choice when joining. Ask "Is this vault encrypted?" or remember it per account on the device.
2. Refuse plaintext linking when the remote change list has only 64-hex paths.
3. Long term, sign vault metadata with a key the user's other devices hold.

## 4. Rollback, resurrection and file injection by the server (High, verified)

`packages/sync/src/crypto.ts:61-72`, `:140-152`, `:157-167`, `packages/sync/src/index.ts:316-320`

- Ciphertexts carry no version, and AES-GCM uses no AAD. Any old blob for a path stays valid forever.
- `changes()` decrypts unknown ids but never checks `idOf(path) === c.path`. It also overwrites `idCache` with the server's id.
- `download()` returns the server's `x-hatch-hash` without checking `hashWith(data)`.
- The check value is sealed with the same key and format as files.

**Scenario (reproduced):** After `Diary.md` moved from v1 to v2, the server replayed the v1 blob under the real id with a new rev. The client wrote "v1 secret" back to disk. In the same run, a made-up id served the check blob. `unpack` read it as path `tch` with empty data, and the client created `tch`. Deleted notes can be resurrected the same way.

**Fix:**
1. Seal with AAD = `vaultId || id || version` and put a per-path counter inside the plaintext. Reject versions lower than the last one seen for that path in `SyncState`.
2. In `changes()`, verify `await idOf(p) === c.path` before trusting the path.
3. Verify `hashWith(keys, data) === file.hash` on every download.
4. Domain-separate the check value with its own HKDF key or AAD `"check"`. Check that `len <= plain.length - 2` in `unpack`.

## 5. Root key in localStorage, readable by plugins (Medium, traced)

`packages/app/src/cloud.ts:95`, `:106`, `packages/platform/src/index.ts:35-50`, `packages/plugin-api/src/loader.ts:59-61`

`exportKeys` stores the raw root in localStorage on every platform. Plugins run as blob modules in the same realm, so any enabled plugin or any XSS can read the root and the bearer token. The root comes straight from the passphrase, so a stolen root stays valid until the vault is re-encrypted.

**Fix:**
1. Store the key in the OS keychain on desktop (Electron `safeStorage`) and in Keychain/Keystore on mobile.
2. On web, keep a non-extractable `CryptoKey` in IndexedDB instead of raw bytes.
3. Generate a random vault key and wrap it with the passphrase key. A passphrase change then re-wraps only the key.
4. Run plugins in a worker or iframe without access to localStorage.

## 6. Unbounded request buffering (Medium, verified)

`apps/server/src/app.ts:91-94`

Without a `content-length` header (chunked upload), `c.req.arrayBuffer()` buffers everything. A 60 MiB stream was read in full before the 413. A few concurrent multi-GB uploads will exhaust memory.

**Fix:** Add `hono/body-limit` with `maxSize: MAX_FILE` on the PUT route, or reject requests that have no `content-length`. Also cap JSON bodies on the POST and PATCH routes.

## 7. No quotas (Medium, traced)

`apps/server/src/sync.ts:119-123`, `:110`

There are no limits on vaults per user, files per vault, total bytes or tombstone rows. One account can fill the disk with 25 MB files across unlimited vaults. Random-path writes followed by deletes also grow `sync_file` without bound.

**Fix:** Enforce per-user byte and file quotas in the `write` transaction, cap vault count, and compact tombstones older than N days.

## 8. Mass-delete consent is a boolean (Low, traced)

`packages/app/src/cloud.ts:183-186`, `packages/sync/src/index.ts:373-375`

`confirmDeletes` approves whatever the next run computes, not the list the user saw. If the vault folder disappears between the prompt and the click, the confirmed run deletes everything on the server, and other devices move it all to trash. If a run is already in flight, `run()` joins it, and the flag is then reset, so the consent can also be lost. The guard is also ratio-only. If 400 of 1000 files vanish (for example, an unmounted synced subfolder), the deletes go through without a prompt.

**Fix:** Pass the confirmed set and allow only `deletes ⊆ confirmed`. Add an absolute threshold such as more than 50 files.

## 9. Metadata leaks (Low, traced)

`packages/sync/src/crypto.ts:96-98`, `:123-131`

- The version hash is a deterministic HMAC of content. The server learns when two files are identical and when a file reverts to an earlier version.
- Blob size equals 30 + path length + content length, with no padding.
- Ids are stable, so the server sees the rough tree size and edit frequency per file.

**Fix:** Use a random version id (or HMAC over content plus a nonce) as the server-visible hash and keep the content HMAC inside the ciphertext. Pad sizes to buckets.

## 10. Server-chosen KDF parameters (Low, traced)

`packages/sync/src/crypto.ts:83-84`

`unlock` accepts any `iterations` and `kdf`. A server can set 2^31 iterations and hang the client. A wrong check value blocks any real downgrade.

**Fix:** Require `kdf === 'PBKDF2-SHA256'`, `v === 1` and `100_000 <= iterations <= 5_000_000`.

## 11. Restore without a re-check (Low, traced)

`packages/sync/src/index.ts:334-336`

The "deleted here, edited there" branch writes without the `localHash` re-check that the `:310` branch has. A note the user created at that path after the scan is overwritten with no copy kept.

**Fix:** Re-check that the path is still absent before writing. If it now exists, write to a conflict path.

---

## Checked and fine

- Random 96-bit IVs, PBKDF2 at 600k, HKDF key separation by info label.
- Ownership middleware covers every `:vault/*` route. `cleanPath` and the client file systems block escaping the vault.

## Resolution

| # | Fix | Test |
|---|-----|------|
| 1 | A rejected upload (409) is now treated as a conflict: the server copy is downloaded, kept as a conflict file, and ours is pushed on top. Leftover `again` now shows as "still waiting to sync". | `a save during a pull ends as a conflict copy` |
| 2 | Before the engine writes a pulled file, it checks whether the disk already holds a same-name-but-different-case file. If so, the incoming file goes to a conflict copy, and this device leaves that server path alone. | `never merges two notes whose names differ only in case` |
| 3 | Each device remembers which vaults it knows are encrypted. Linking refuses plaintext mode when every server path is a 64-hex id. | traced (e2e covers the normal path) |
| 4 | Files are sealed with AAD tied to their id, and the check value with its own AAD. On receipt, the path must hash to the id, the version hash must match the bytes, and a per-file version counter (persisted per device) only goes up. | `refuses old versions replayed`, `ignores files the server makes up or moves` |
| 5 | Keys are stored in IndexedDB as non-extractable CryptoKeys. Raw bytes fall back to settings only when IndexedDB is missing. Plugins can still *use* keys while they run in the page; that goes away with the plugin sandbox (open). | traced |
| 6 | `hono/body-limit` on sync routes: the file size cap for PUT, 16 KB for everything else. | `caps vaults, bytes and streamed uploads` |
| 7 | Per-account limits on vaults, bytes and files per vault (env: `HATCH_MAX_VAULTS`, `HATCH_MAX_BYTES`, `HATCH_MAX_FILES`). | same |
| 8 | Consent covers the exact paths shown. More than 50 deletions are always held. Confirming waits for any run in flight. | `holds back a large delete even when it is under half` |
| 9 | Open. Equal-content and size leaks stay. Padding and random version ids are planned. | |
| 10 | `unlock` accepts only v2, PBKDF2-SHA256, 100k–5M iterations and a salt of 16 bytes or more. | `rejects weak or absurd encryption settings` |
| 11 | "Deleted here, edited there" and restore no longer overwrite a file that appeared since the scan. | traced |

Also still open: tombstone compaction. Deleting old tombstones safely needs a per-device "last seen" revision first, so it hasn't been done.
