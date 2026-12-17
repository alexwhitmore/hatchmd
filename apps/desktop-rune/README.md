# Hatch on Rune (experiment)

A small Hatch desktop built on [Rune](https://github.com/anomalyco/rune), the native GPU-drawn Rust UI library OpenCode's desktop app moved to. It exists to compare size, launch time and memory with the Electron app. It is not the desktop app and shares no code with it.

What it does:

- Opens a vault folder (`HATCH_VAULT=/path`, or **Open…**). Without one it opens a copy of `fixtures/showcase-vault` in the temp folder, so trying it never touches a real vault.
- Lists notes by folder, with search.
- Draws a note as rendered Markdown, one top-level block at a time, with front matter as properties.
- Click a block to edit its Markdown in a native text field. Edits save as you type, and only the edited block's bytes change on disk.
- Reloads the open note when another program (an agent) changes it.

What it doesn't do: Hatch's own blocks (callouts, wiki links, charts, bases, components), plugins, sync, MCP, agents, publishing. Those are web code today.

```sh
cargo run --release
cargo test                                           # the block split gives back every file byte for byte
cargo run -- --snap shot.png --scene note --size 1200x780   # headless picture
HATCH_PERF=1 HATCH_PERF_QUIT_MS=2000 target/release/hatch-rune   # launch marks as JSON
```
