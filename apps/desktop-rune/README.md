# Hatch on Rune (experiment)

A small Hatch desktop built on [Rune](https://github.com/anomalyco/rune), the native GPU-drawn Rust UI library OpenCode's desktop app moved to. It exists to see how far a native Hatch can go, and to compare size, launch time and memory with the Electron app. It is not the desktop app and shares no code with it.

## What it does

- Opens a vault folder (`HATCH_VAULT=/path`, or **Open…**). Run from a checkout without one, it opens a copy of `fixtures/showcase-vault` in the temp folder, so trying it never touches a real vault.
- Lists notes by folder, with search by name or `#tag`. Notes added, removed or changed by other programs show up within a second or so (a background scan that reads only changed notes, off the UI thread).
- Draws a note as rendered Markdown, one top-level block at a time, with front matter read as YAML and shown as properties.
- Click a block to edit its Markdown in a native text field. Typing is written 300 ms after you pause and when you leave the block. Only that block's bytes change: an untouched block keeps its exact bytes, and typed lines take the block's own line ending. Saves go to a temp file that is renamed over the note, as Hatch's Electron app does, so a crash never leaves half a note.
- The open note is read again every second and before every save, comparing its bytes, not its modified time. If another program (an agent) changed it while you're typing, your block goes back in where its old text is now. If the agent deleted or rewrote that same block, both are kept: theirs in place, what you typed at the end. A block you only clicked on is never written back.
- A note that isn't UTF-8 text, can't be read, or is moved or deleted while open becomes read-only and is never written. If a save fails, it's retried every second, and the note stays open (no switching notes or vaults) until it works.
- Links open notes, and pictures, PDFs, canvases and a few other safe kinds of file inside the vault in their own app. Nothing else is launched.

Hatch's Markdown comes from [`markdown/`](markdown), a separate crate any Rune app can use: callouts, `[[wiki links]]` (notes, and other files opened in their own app), `#tags`, task boxes you can tick, hidden `^block-ids`, ```` ```progress ````, ```` ```chart ```` and ```` ```base ```` blocks. Each module's doc comment says which keys it reads; the rest of Hatch's blocks aren't there yet.

What it doesn't do: plugins, sync, MCP, agents' tools, publishing, settings, the command palette, Hatch's other blocks and components. Those are web code today.

```sh
cargo run --release
cargo test --workspace     # byte-exact round trip, merges with outside writes, failed saves, Markdown parts
cargo run -- --snap shot.png --scene note --size 1200x780          # headless picture
HATCH_PERF=1 HATCH_PERF_QUIT_MS=2000 target/release/hatch-rune      # launch marks as JSON
```

Rune bugs found along the way are in [RUNE-ISSUES.md](RUNE-ISSUES.md).
