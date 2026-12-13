# Hatch docs

Everything written about Hatch lives in this folder. Start with the section that fits what you're doing. For a quick "can Hatch do X?", read [capabilities.md](capabilities.md), or ask any AI connected to Hatch: it answers from the same page.

The guides are also published as a docs site, built with Hatch from this folder: `npx tsx scripts/build-docs-site.ts` (sidebar order and site settings in [site/nav.json](site/nav.json)). A new guide goes in `site/nav.json` too, or the unit tests fail. Code pointers in a guide go in a last section called `## In the code`: GitHub shows it, the site leaves it out. App screenshots come from `python3 scripts/docs-shots.py`, in light and dark.

## Get started

| Guide | What it covers |
|---|---|
| [introduction.md](introduction.md) | What Hatch is and how its parts fit together |
| [quickstart.md](quickstart.md) | Run Hatch, write a note, connect an agent and publish a page |
| [agents.md](agents.md) | Set up Hatch with an agent: the page to hand Claude Code, Codex or Cursor |
| [obsidian.md](obsidian.md) | Coming from Obsidian: what carries over, what's different, what Hatch adds |

## Using Hatch

| Guide | What it covers |
|---|---|
| [ai.md](ai.md) | The chat: providers, local agents, proposed edits |
| [mcp.md](mcp.md) | Connect Claude Code, Cursor or any MCP client to a vault |
| [routines.md](routines.md) | Chores that run on a schedule with no model, and `hatch-runner` to run them with the laptop closed |
| [ai-sdk.md](ai-sdk.md) | A vault as memory for agents built on Vercel's AI SDK, with Vercel and Cloudflare templates |
| [sessions.md](sessions.md) | Agent sessions on the desktop app |
| [capture.md](capture.md) | Quick capture from any app to the vault's Inbox (desktop) |
| [tree.md](tree.md) | The file tree, moving things, tag colors |
| [navigation.md](navigation.md) | Addresses, links that survive renames, the Sites button |
| [bases.md](bases.md) | Collections (Obsidian Bases) |
| [components.md](components.md) | Charts, tabs, forms and other blocks in notes |
| [comments.md](comments.md) | Comments on text in a note |
| [history.md](history.md) | Version history |
| [attention.md](attention.md) | The attention map: where your and your agents' work went |
| [live.md](live.md) | Editing a note together on two devices |
| [slides.md](slides.md) | Presenting a note as slides |
| [spreadsheets.md](spreadsheets.md) | Importing Excel, CSV and Google Sheets |
| [export.md](export.md) | Word and PDF export |
| [features.md](features.md) | Turning whole areas of Hatch on or off |
| [themes.md](themes.md) | Making a theme |
| [react.md](react.md) | Headless React hooks for building your own app on a vault: boards, chat with typing, search |
| [webmcp.md](webmcp.md) | Tools for the AI built into the browser (WebMCP): the app's, the shadcn components', your own, alongside UI SDK, and the benchmark |
| [shadcn.md](shadcn.md) | Hatch's board, chat, search, editor and grid as shadcn components (`npx shadcn@4.24.1 add @hatchmd/board`) |
| [npm.md](npm.md) | Publishing the packages to npm under `@hatchmd`: the build, the version, what's left out |
| [stability.md](stability.md) | Versions and stability: what's public, what a patch or a minor may change, deprecation |
| [changelog.md](changelog.md) | Changes to the packages, the vault format, the HTTP API and the plugin API, release by release |
| [plugins.md](plugins.md) | Writing a plugin, and building apps on Hatch (views, live channels, agent tools). Examples in `examples/plugins` |
| [plugin-api.md](plugin-api.md) | Plugin API reference: every part of `ctx`, made from the TSDoc by `scripts/build-plugin-reference.ts` |

## Publishing

| Guide | What it covers |
|---|---|
| [site-templates.md](site-templates.md) | Site templates and style |
| [docs-sites.md](docs-sites.md) | Docs sites |
| [migrate-docs.md](migrate-docs.md) | Moving an existing docs site to Hatch |
| [site-announcements.md](site-announcements.md) | Banners and popups on sites |
| [view-counts.md](view-counts.md) | How many times each post was read, on Hatch's server or Cloudflare Pages |
| [forms.md](forms.md) | Forms on published sites |
| [careers.md](careers.md) | The careers kit |

## Building Hatch

| Guide | What it covers |
|---|---|
| [../AGENTS.md](../AGENTS.md) | Start here: commands, where code lives, rules |
| [development.md](development.md) | Running it, server settings, packages, checks |
| [oracles.md](oracles.md) | Oracle tests (laws checked over generated inputs), the gap check, and what's next |
| [mutation.md](mutation.md) | Mutation testing: would the tests notice a bug, and the ratchet that keeps the answer from sliding |
| [architecture.md](architecture.md) | How the pieces fit together |
| [writing.md](writing.md) | How to write a guide people can skim and agents can follow |
| [design-rules.md](design-rules.md) | Binding rules for every interface change |
| [ui-map.md](ui-map.md) | The name of every part of the app, and its code |
| [url-state.md](url-state.md) | Typed state in the address |
| [sidebar-cards.md](sidebar-cards.md) | Guides and announcements above the account row |
| [desktop-size.md](desktop-size.md) | Desktop app size and speed budgets |
| [deploy.md](deploy.md) | Running the server: Docker, Coolify, backups, Cloudflare, settings |
| [security.md](security.md) | How Hatch is secured |
| [decisions/](decisions/README.md) | Why Hatch is built the way it is (SQLite, Electron, the shadcn CLI, no Effect rewrite), and when to revisit |
| [errors.md](errors.md) | Crash reports |
| [tracing.md](tracing.md) | Performance traces |
| [reviews/review-platform-1.md](reviews/review-platform-1.md) | Building another app on Hatch's packages: Team (`apps/team`), compared with Orbit, and what the platform lacks |

## Reviews, plans and design

- [reviews/](reviews/): past reviews and audits, each with a Resolution section.
- [plans/](plans/): plans, and [plans/backlog.md](plans/backlog.md) for work left for later.
- [design/](design/): design audits with before and after screenshots.
- [images/](images/): pictures used by the README and guides.

## What Hatch does

The full feature list is in [everything.md](everything.md).
