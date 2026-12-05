# Chat

Channels of messages for a vault, kept as plain notes, so they sync, back up, search and open in Obsidian like everything else.

- **Use it:** turn on Chat in Settings, Plugins (Hatch lists it in every vault). To change it, copy this folder to `.hatch/plugins/chat` in your vault, and your copy takes its place. Open it from the palette with "Open team chat".
- **Live:** when the vault syncs, new messages and "is typing" show up for everyone as they happen. Without sync, other windows on the same device still update.
- **AI:** Hatch's chat gets `read_channel` and `post_message`. Agents outside Hatch read [AGENTS.md](AGENTS.md) through the MCP `vault_guide` and post with the normal note tools.
- **Your name:** Settings, Plugin options, Chat.

## How it's built

`main.js` is one plain ES module with no build step. It uses the four hooks for building apps on Hatch, once each: a view (`ctx.ui.addView`), a live channel (`ctx.live.channel`), safe appends (`ctx.vaultWrite.append`) and agent tools (`ctx.agent.addTool`). Read it top to bottom, or hand it to an agent with "make me a plugin like this that does X". See `docs/plugins.md` for the whole API.
