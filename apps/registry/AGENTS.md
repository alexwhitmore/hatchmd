# @hatch/registry

Hatch's shadcn registry: the components people get with `npx shadcn@4.23.1 add @hatchmd/<item>`. The guide is `docs/shadcn.md`.

Read the root `AGENTS.md` first. This adds what's specific to this package.

## Rules

- These files are copied into other people's projects. Write them the way a shadcn component is written: Tailwind classes with shadcn's tokens (`bg-card`, `text-muted-foreground`, `border-input`, `ring-ring`), no Hatch CSS classes of their own, no imports from this repo except `@hatch/*` packages.
- Data and actions come from `@hatch/react` hooks, never from parsing notes here.
- Every package a file imports (besides React) is in its item's `dependencies`, every file it imports from `./` ships in the same item, and every file has a `target` under `components/hatch/`. The unit test checks these, and that the built items pass shadcn's own schema.
- Documented installs always run the pinned CLI (`shadcn@<version in package.json>`) with the `@hatchmd/` namespace: a bare name installs from shadcn's own registry. The unit test checks the docs.
- After any change, `pnpm --filter @hatch/registry build` rewrites `apps/web/public/r`. Commit both.

## Check it

- Unit test: `npx vitest run apps/registry`
- Install test (needs npm): `npx tsx scripts/registry-install.ts --offline-shadcn`. Installs every item into a new app with the shadcn CLI and type-checks it against the published packages.
- Browser suite: `scripts/check.sh e2e-shadcn` (the demo app in `apps/shadcn-demo`)
