# Hatch on Rune (experiment)

A small Hatch desktop built on [Rune](https://github.com/anomalyco/rune), the native GPU-drawn Rust UI library OpenCode's desktop app moved to. It exists to see how far a native Hatch can go, and to compare size, launch time and memory with the Electron app. It is not the desktop app and shares no code with it.

## What it does

- Opens a vault folder (`HATCH_VAULT=/path`, or **Open…**). Run from a checkout without one, it opens a copy of `fixtures/showcase-vault` in the temp folder, so trying it never touches a real vault.
- Lists notes by folder, with search by name or `#tag`. Notes added, removed or changed by other programs show up within a second or two (a background scan, off the UI thread).
- Draws a note as rendered Markdown, one top-level block at a time, with front matter read as YAML and shown as properties.
- Click a block to edit its Markdown in a native text field. Every keystroke saves; only that block's bytes change, and the file keeps its line endings. Saves go to a temp file that is renamed over the note, so a crash never leaves half a note.
- When another program (an agent) changes the open note, it reloads. If you're typing in it at the time, your block is written on top of the new text, found by its old text, so neither side's change is lost.
- A note that isn't UTF-8 text opens read-only and is never written. If a save fails, it's retried every second and the note stays open until it works.

Hatch's Markdown comes from [`markdown/`](markdown), a separate crate any Rune app can use: callouts, `[[wiki links]]` (notes, and other files opened in their own app), `#tags`, task boxes you can tick, hidden `^block-ids`, ```` ```progress ````, ```` ```chart ```` and ```` ```base ```` blocks. Each module's doc comment says which keys it reads; the rest of Hatch's blocks aren't there yet.

What it doesn't do: plugins, sync, MCP, agents' tools, publishing, settings, the command palette, Hatch's other blocks and components. Those are web code today.

```sh
cargo run --release
cargo test --workspace     # byte-exact round trip of every showcase note, merges, saves, Markdown parts
cargo run -- --snap shot.png --scene note --size 1200x780          # headless picture
HATCH_PERF=1 HATCH_PERF_QUIT_MS=2000 target/release/hatch-rune      # launch marks as JSON
```

Rune bugs found along the way are in [RUNE-ISSUES.md](RUNE-ISSUES.md).
