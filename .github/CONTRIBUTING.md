# Contributing to Hatch

Thanks for taking a look. Bug reports, fixes, docs and new plugins are all welcome.

## Before you start

- **Bugs:** open an issue with the steps to reproduce it, what you expected, and what happened. A vault that shows the problem (with nothing private in it) helps most.
- **Features:** open an issue or a discussion first, so we can agree on the shape before you spend time on it. Hatch tries to stay small, so some good ideas fit better as a plugin. See [docs/plugins.md](../docs/plugins.md).
- **Security problems:** don't open an issue. See [SECURITY.md](SECURITY.md).

## Set up

You need Node 22 or newer and pnpm 10 (`corepack enable` gets you the right one).

```sh
git clone https://github.com/alexwhitmore/hatchmd.git
cd hatchmd
pnpm install
pnpm dev          # web app on http://localhost:5173
```

[docs/development.md](../docs/development.md) covers the desktop app, the optional server and what each package does. [docs/ui-map.md](../docs/ui-map.md) names every part of the app and where its code lives.

## Making a change

1. Branch from `main`.
2. Keep each pull request to one change. Small ones get merged faster.
3. Run the checks:
   ```sh
   pnpm typecheck
   pnpm lint
   pnpm test
   scripts/check.sh affected   # the browser suites your change touches
   ```
   Lint messages say what to do instead, and `pnpm fmt` formats the code.
4. Open the pull request and say what changed and how you checked it. Screenshots help for anything visible.

## What we care about

- **The vault belongs to the person using it.** Never rewrite a file they didn't change, and keep anything Obsidian can open working there.
- **Everything works by keyboard and screen reader, at phone width and in dark mode.** Styles use the theme tokens (`var(--h-*)`). The design rules are in [docs/design-rules.md](../docs/design-rules.md).
- **The server treats input as hostile:** size limits, ownership checks and rate limits.
- **Few dependencies.** Ask before adding one.
- **Plain writing** in docs, UI text and commit messages.

## Working with AI agents

Hatch is built for agents, and the repo is too. [AGENTS.md](../AGENTS.md) is the guide Claude Code, Codex, Cursor and others read before they change anything, and each package has its own `AGENTS.md`. You're welcome to use them. You're still responsible for the change: read the diff and run the checks before you open the pull request.

## License

By contributing you agree that your work is released under the repository's licenses: MIT, except `apps/server`, which is under the Business Source License 1.1. See [LICENSE](../LICENSE).
