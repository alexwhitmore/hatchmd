# Publishing to npm

Build, verify and publish Hatch's npm packages under the `@hatchmd` scope from this repository. This guide is for Hatch maintainers cutting a release, not for app developers installing `@hatchmd/*` packages. Package names map from `@hatch/*` in the repo to `@hatchmd/*` on npm because someone else owns `@hatch`.

## Build and publish

```sh
npx tsx scripts/build-packages.ts                    # every package into packages/<name>/dist
npx tsx scripts/build-packages.ts --pack /tmp/pkgs   # plus a tarball of each, to try in a fresh app
npx tsx scripts/build-packages.ts --publish --dry-run
NPM_TOKEN=... npx tsx scripts/build-packages.ts --publish
```

`--publish` skips any version npm already has, so a failed run can be started again. `--only vault,markdown` builds just those. Raise `version` in `scripts/publish.json` before each release: every package goes out at the same version, and Hatch's packages depend on each other at that version.

Before each release, move the "Unreleased" entries in [changelog.md](changelog.md) under a heading for the new version (`## 0.2.0 (2026-12-20)`). `--publish` refuses to run without one.

Each package's `api.md` (`npx tsx scripts/api-report.ts`) shows what its public API is, so the changelog can be checked against the diff of those files since the last release.

[stability.md](stability.md) says which changes a patch or a minor may make, and how a public export is deprecated before it goes.

npm needs a token with publish rights to the scope. Either sign in with `npm login`, or put `//registry.npmjs.org/:_authToken=${NPM_TOKEN}` in `~/.npmrc` and set `NPM_TOKEN`.

## What a package looks like

- Plain ESM JavaScript, one file per entry in the package's `exports`, with shared code in chunks. Not minified.
- Type declarations in `types/`, and `exports` points at them. Imports between Hatch's packages name the scoped package.
- Its dependencies stay imports. Hatch's own are pinned to the release version. Heavy libraries an app often has already (Mermaid, KaTeX) are published with the wider range under `compatible` in `scripts/publish.json`, so npm shares the app's copy instead of installing a second one. Widen a range only after the editor renders with that version.
- `bin` entries (`hatch-mcp`, `hatch-site`, `hatch-migrate`) run with plain Node.
- The MIT license and the package's `README.md`, when it has one.
- `docs/llms.txt` and the package's guides, for coding agents ([Docs for agents](#docs-for-agents)).

## Docs for agents

Each package ships `docs/llms.txt`: its name, description and version, the import path of every entry, its guides, then its README.

The guides are copied beside it: `docs/<name>.md` when there is one, plus any listed for the package under `docs` in `scripts/publish.json` (React ships the WebMCP and live editing guides too).

The same text ships as an Agent Skill, `skills/<name>/SKILL.md`, with its links pointed at `docs/`. The `tanstack-intent` keyword lets [TanStack Intent](https://tanstack.com/intent/latest) find it: `npx @tanstack/intent list` in an app shows every installed Hatch package's skill, and `intent load @hatchmd/vault#vault` prints one.

An agent reads them from `node_modules`, so it works from docs for the version installed rather than the website's newest. Links to a shipped guide stay relative. Every other relative link points to the repository, so none leads nowhere. [agents.md](agents.md) tells agents to read it.

`@hatch/editor` keeps its own build (`scripts/build-editor-package.ts`): one bundle with Hatch's packages inside, plus its stylesheets. See `packages/editor/README.md`.

## Left out

The app (`@hatch/app`), the demo vault (`@hatch/starter`), the plugin API and the built-in plugins need the app's Vite build, so they aren't published. The shadcn registry's grid item imports `@hatch/app/grid`, so it only works inside this repo until the grid is split out.

The shadcn registry (`apps/registry`) names the scoped packages too: its build (`apps/registry/src/scope.ts`) rewrites `@hatch/` to the scope in what `/r` serves.

## Checking a build

To check a release before publishing, pack every package and install the tarballs in an empty folder outside the repo with `npm install /tmp/pkgs/*.tgz react @types/node typescript`, then import every entry in Node and type-check a file that imports every entry with `"moduleResolution": "NodeNext"` and `skipLibCheck: false`.
