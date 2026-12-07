# Examples

Complete, small things built on Hatch, written to be read, copied and handed to an agent.

| Folder | What it is |
|---|---|
| `plugins/chat` | Channels of messages kept as notes. A view, a live channel, safe appends and agent tools |
| `plugins/tasks` | A board of notes with a `status` property. A view, safe property changes, live moves and agent tools |
| `fleet` | A vault with a dashboard of the machines on your tailnet and your GitHub runners, from a data source plugin that runs `tailscale` and `ssh`. See its README |
| `finance` | A vault with personal finance: accounts, net worth, spending, a budget and transactions, from your bank's CSV, OFX or Plaid exports. Nothing leaves your computer. See its README |
| `agent-memory` | An AI SDK agent whose memory is a vault, on Vercel (Blob) or Cloudflare (R2 and D1). See `docs/ai-sdk.md` |

Hatch lists these in Settings, Plugins in every vault, so to use one just turn it on. To change one, copy its folder into a vault's `.hatch/plugins/`: a vault's own plugin with the same id takes the place of Hatch's. To build your own, read `docs/plugins.md` or give an agent `.claude/skills/hatch-plugin/SKILL.md` and the example closest to what you want.

`packages/plugin-api/src/examples.test.ts` loads each plugin and drives it through its agent tools, so they keep working as the API changes.
