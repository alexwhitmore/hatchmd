# Hatch on Rune (experiment)

An experimental Hatch desktop app built on [Rune](https://github.com/anomalyco/rune), the native GPU-drawn Rust UI library OpenCode's desktop app moved to. I built it to see how far a native Hatch can go, and to compare size, launch time and memory with the Electron app. It isn't the shipping desktop app and shares no code with it.

## What it does

- Opens a vault folder from `HATCH_VAULT=/path` or **Open**. Without `HATCH_VAULT`, a build from this repo copies `fixtures/showcase-vault` into your temp folder and opens that copy, so trying it never touches a real vault.
- Lists notes by folder, with search by name or `#tag`. Notes other programs add, change or delete show up within a second, from a background scan that only reads changed files again.
- Draws each note as rendered Markdown, one top-level block at a time, with front matter read as YAML and shown as properties.
- Edits one block at a time: click it to get its Markdown in a native text field. Typing is saved 300 ms after you pause and when you leave the block. Untouched blocks keep their exact bytes, and typed lines use the block's own line ending. Saves go to a temp file that's renamed over the note (as Hatch's Electron app does), so a crash never leaves half a note.
- Reads the open note again every second and before every save, comparing bytes rather than modified times. If an agent edits the note while you type, your block goes back where its text has moved to. If the agent deleted or rewrote that same block, both are kept: theirs in place, yours at the end. Clicking a block without typing never writes anything.
- Treats a note as read-only, and never writes it, if it isn't UTF-8 text, can't be read, or is moved or deleted while open. If a save fails, it's tried again every second, and you can't switch notes or vaults until it succeeds.
- Opens linked notes in the app. Linked images, PDFs, canvases, bases, CSV and text files, audio and video inside the vault open in their default app. Other kinds of file are never launched.

Hatch's Markdown lives in [`markdown/`](markdown), a separate crate (`hatch-rune-markdown`, not on crates.io yet) with callouts, `[[wiki links]]`, `#tags`, task boxes you can tick, hidden `^block-ids`, and `progress`, `chart` and `base` blocks. Each module's doc comment lists the keys it reads.

What it doesn't do: plugins, sync, MCP, agent tools, publishing, settings, the command palette, and the rest of Hatch's blocks and components. Those are web code today.

## Numbers

Rune build of this app against the installed Electron Hatch, showcase vault, M1 Mac (macOS 26.4), median of 10 launches:

| | Electron | Rune |
|---|---|---|
| Size | 270 MB app | 33 MB binary (15 MB zipped) |
| Window shown / first frame on screen | 449 ms | 206 ms |
| Memory (physical footprint, all processes) | ~222 MB | 54 MB |

## Run it

From `apps/desktop-rune` (the Rust version is pinned in `rust-toolchain.toml`):

```sh
cargo run --release                     # open the app
cargo test --workspace                  # round trips, saves, outside edits, failed saves, Markdown blocks
cargo run -- --snap shot.png --scene note --size 1200x780    # headless screenshot (scenes: note, editing, search)
HATCH_PERF=1 HATCH_PERF_QUIT_MS=2000 target/release/hatch-rune   # launch timings as JSON (µs since start), then quit
```

Rune bugs found along the way are in [RUNE-ISSUES.md](RUNE-ISSUES.md).
