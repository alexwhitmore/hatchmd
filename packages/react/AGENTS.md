# @hatch/react

Headless React hooks over a vault: `useBoard`, `useChannel`, `useThread`, `useVaultSearch`, `useVaultVersion`, `useVaultValue` and `useGrow`, under one `HatchProvider`. The guide for people using it is `docs/react.md`.

## Rules

- No markup and no styles: hooks return data and actions. Team (`apps/team`) draws Hatch's look on top of them, and other apps draw their own.
- Reads and writes go through `Team` from `@hatch/team-model`. A hook never parses or writes a note itself, so the formats stay in one place.
- Hooks read with `useSyncExternalStore` over values the model caches (`team.tasks()`, `team.projects()`), so a component draws again only when its part of the vault changed. A read that makes a new array each call would loop: cache it in the model or derive it with `useMemo`.
- Live hints (`live.ts`) are hints, never data: the notes are the truth, a hint only makes the others read the disk again sooner or shows something for a few seconds. Everything that arrives goes through `decodeHint`, which drops anything that isn't one of the known shapes.
- Every write on this device already sends a "changed" hint (the provider listens to the vault). Don't send another from a hook.

## Check it

- Unit tests: `npx vitest run packages/react packages/team-model`
