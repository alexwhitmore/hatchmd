<h1 align="center">Hatch</h1>

<p align="center">The notes app your agents share.</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
  <a href="https://www.npmjs.com/org/hatchmd"><img alt="npm: @hatchmd" src="https://img.shields.io/badge/npm-%40hatchmd-cb3837"></a>
</p>

<p align="center">
  <img src="docs/images/hero.png" alt="Hatch with a note open and the chat adding a line to its budget table" width="900">
</p>

Hatch is a notes app that keeps everything as Markdown files in a folder you own. You write in it like any good editor. Claude Code, Codex, Cursor and your own agents read and write the same folder, and every change an agent makes arrives as a diff you can keep, edit or undo. If you already use Obsidian, point Hatch at your vault and it opens as it is.

It runs on the web, as a desktop app and on phones, from one TypeScript codebase. Sync, live editing, shared vaults and publishing come from an optional server you can run yourself.

## Why Hatch

Most notes apps were designed before agents, and bolt AI on as a chat box. Hatch starts from the other end. Notes are plain files, so any tool can read them. Writes are careful: opening a note never changes it, and editing one paragraph rewrites only that paragraph, so agents and people can work in the same vault without stepping on each other. The vault becomes the memory your agents share, and you can read every word of it.

- An MCP server gives agents search, read and write over a vault.
- The built-in chat proposes edits instead of making them.
- Wikilinks, embeds, callouts, frontmatter, `.canvas` and `.base` files all work the way Obsidian expects.
- Sync is end-to-end encrypted if you want it, with live cursors when two people have the same note open.
- Any folder can be published as a blog, docs site or portfolio, and any note can be presented as slides.

The full feature list is in [docs/everything.md](docs/everything.md).

## Run it

You need Node 22 or newer and pnpm 10 (`corepack enable` sets up pnpm).

```sh
git clone https://github.com/alexwhitmore/hatchmd.git
cd hatchmd
pnpm install
pnpm dev            # web app on http://localhost:5173
pnpm dev:desktop    # desktop app
```

To connect an agent, see [docs/mcp.md](docs/mcp.md). To run the server for accounts, sync and publishing, see [docs/development.md](docs/development.md) and [docs/deploy.md](docs/deploy.md).

## Build on it

The pieces Hatch is made of are published to npm under `@hatchmd`, so you can use them in your own apps:

| Package | What it's for |
|---|---|
| [`@hatchmd/editor`](packages/editor) | A Markdown editor with a toolbar, `/` menu, tables, math and diagrams. Unchanged blocks come back byte for byte |
| [`@hatchmd/react`](packages/react) | Headless React hooks over a vault: boards, chat with typing, search |
| [`@hatchmd/ai-sdk`](packages/ai-sdk) | A vault as long-term memory for agents built on Vercel's AI SDK |
| [`@hatchmd/mcp`](packages/mcp) | The MCP server on its own: `npx hatch-mcp ./my-vault` |
| [`@hatchmd/vault`](packages/vault) | Read, index and safely write an Obsidian-compatible vault on any file system |
| [`@hatchmd/publish`](packages/publish) | Turn a vault into a static site |

There are shadcn components too (`npx shadcn@4.23.1 add @hatchmd/board`), described in [docs/shadcn.md](docs/shadcn.md). Every package is listed in [docs/npm.md](docs/npm.md).

## Contributing

Issues and pull requests are welcome. Start with [CONTRIBUTING.md](.github/CONTRIBUTING.md). The repo is set up for coding agents as well as people: [AGENTS.md](AGENTS.md) is the guide they read first, and each package has its own.

## Repo layout

| Folder | What's in it |
|---|---|
| `apps/` | The web, desktop and mobile apps, the server, and apps built on Hatch's packages (team, wiki) |
| `packages/` | The editor, vault, sync, publishing and the rest, each a standalone package |
| `docs/` | Guides, design rules, plans and reviews |
| `examples/` | Example plugins and agent templates for Vercel and Cloudflare |
| `scripts/` | Checks, browser suites and build tools |
| `bench/` | Benchmarks and the agent eval |
| `fixtures/` | Demo vaults used by the app and the tests |
| `deploy/`, `infra/` | Docker, Caddy and Cloudflare setup |

## License

The app, the site builder and every package are [MIT](LICENSE). The server in `apps/server` is under the [Business Source License 1.1](apps/server/LICENSE): run it for yourself or your company, but don't sell it as a hosted notes service. Each server release becomes Apache 2.0 four years after it comes out.
