# @hatch/team

Team: tasks, docs and chat for a team, built only on Hatch's packages. It is a test of Hatch as a platform (see `docs/reviews/review-platform-1.md`), so it uses the packages the way an outside app would.

## Rules

- Everything is a note in the vault, in the formats `Team.md` in the workspace describes (written by `packages/team-model/src/seed.ts`). Never add a store of its own: an agent with only the MCP server must be able to do anything the app does.
- The formats and writes are `@hatch/team-model` (`packages/team-model`), with no React and no DOM. Screens read and write through the hooks in `@hatch/react` (`useBoard`, `useChannel`, `useThread`, `useVaultSearch`), so other apps get the same behavior: a fix goes in the hook, not the screen. Screens are in `src/ui/`, styles in `src/team.css` with theme tokens.
- Controls come from `@hatch/app/ui` and its `controls.css`, never hand-made. Imports from `@hatch/app` stop at `/ui`.
- Writes go through `Team` (`packages/team-model/src/team.ts`), which uses `Vault.write` and `moveWithLinks`. Properties change in place with `setProps`, so fields Team doesn't know survive.
- When Team needs something Hatch lacks, add it to the gap list in `docs/reviews/review-platform-1.md`, or fix it in the package.

## Accounts and sync

- Built with `VITE_HATCH_SERVER` (the account server, e.g. `http://localhost:8787`), Team offers sign-in at the foot of the sidebar and in the first-visit dialog. Without it, Team works on its own as before. The server's `HATCH_ORIGINS` must list Team's address.
- `src/cloud.ts` holds the account and a `createSyncClient` from `@hatch/sync` per workspace: the same loop, merging and held deletes as the notes app. Saves ask for a run a couple of seconds later; pulls read the disk again.
- Signed in, you are your account's name. A synced vault's people (`useMembers`) join `Team.md`'s list through `team.setPeople`, so they can be assigned and mentioned. Agents stay in `Team.md`.
- Starter files are remembered by path and content when a workspace is seeded (`rememberSamples`). Joining a vault that has notes removes only those that are still unchanged, so the samples never go up into the team's vault; anything the person wrote or changed stays and merges. A real folder is never touched. A wrong passphrase is caught before anything is removed.
- Each account has its own sync client and link (keyed by user id), and its own request function, so another person signing in on the same browser never continues the last one's vault or sees their member list. Offline, the last account stays signed in and the check runs again.
- Docs show a History button while synced (not for a read-only vault): the server's versions with who saved each, a diff against now, and restore. A restore first sends the page as it is now (so it's in the history), and refuses if the page changed since the version was opened.

## Check it

- Dev server: `pnpm --filter @hatch/team dev` (port 5180)
- Unit tests: `npx vitest run apps/team packages/team-model packages/react`
- Browser: `scripts/check.sh e2e-team` (on its own), `scripts/check.sh e2e-team-sync` (with the account server)
