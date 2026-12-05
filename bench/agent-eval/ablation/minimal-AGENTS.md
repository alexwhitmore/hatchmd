# Working on Hatch

An open source, Obsidian-compatible notes app. One TypeScript codebase for web, desktop (Electron) and mobile (Capacitor), plus an optional server (`apps/server`: Hono, Better Auth, SQLite) for accounts, sync and publishing.

## Commands

- `pnpm typecheck`, `pnpm test`, `pnpm lint`: all must be clean. Lint messages say what to do instead.
- `scripts/check.sh affected`: the browser suites your changes touch.

## Rules

- The vault is the user's. Never rewrite a file the user didn't change, never save over one you couldn't parse. Keep formats Obsidian can open, and keep fields you don't understand.
- Nothing secret goes in the vault.
- Every UI works by keyboard and screen reader, at phone width and in dark mode. Styles use theme tokens (`var(--h-*)`).
- Server input is hostile: size limits, ownership checks, rate limits.
- Writing (docs, UI text, commits): plain language, no semicolons.
