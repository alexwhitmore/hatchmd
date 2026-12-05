# @hatch/sync

File-level vault sync with conflict-safe writes. Talks to the Hatch server, works over any @hatch/vault FileSystem.

## Rules

- End-to-end encrypted sync over any `@hatch/vault` FileSystem. Every change here gets a peer review.
- Writes are conflict-safe: never overwrite a file that changed on both sides, keep a copy instead.
