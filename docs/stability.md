# Versions and stability

Hatch guarantees stability only for its npm packages (`@hatchmd/*`), vault format, server HTTP API and plugin API. Everything else in the repository is internal and can change in any commit.

## What counts as public API in Hatch

These five surfaces are public:

- **The npm packages** (`@hatchmd/*`): what each package's `exports` field lists, and the types those entries declare. Deep imports into a package's files aren't public.
- **The vault format**: notes as Markdown, and the files under `.hatch/` that Hatch reads (site settings, components, plugins, the move log). Other tools, agents and Obsidian read these files too, so they change most carefully of all.
- **The HTTP API**: the documented OpenAPI routes and their error bodies (`code`, `retryable`, `requestId`).
- **The plugin API**: the public types exported by `@hatchmd/plugin-api`.
- **shadcn items**: copied into your project, so once installed they're yours. A new version of an item only reaches you when you add it again.

## Package versions

Every `@hatchmd/*` package is released at the same version, and Hatch's packages depend on each other at that exact version.

While Hatch is below 1.0:

- A **patch** (0.1.0 to 0.1.1) fixes bugs and never breaks public API.
- A **minor** (0.1.x to 0.2.0) may break public API. Every break is listed under "Breaking" in [changelog.md](changelog.md), with what to change.

From 1.0, breaking changes wait for a major version.

## Deprecation

A public export isn't removed without warning. It's marked `@deprecated` in its JSDoc, naming what to use instead, and keeps working for at least one minor release before it goes. The changelog lists it under "Deprecated" when it's marked and under "Breaking" when it's removed. The only exception is a security fix that can't wait, which the changelog says plainly.

## Experimental exports

An export marked `@experimental` in its JSDoc has no deprecation period and can change or be removed in any release, patches included. Use it to try things, and pin the exact package version if you depend on it.

## Stored formats

A change to anything Hatch stores (notes, `.hatch/` files, the server's database) ships with the code that reads the old form, or with a migration that runs by itself. Hatch never rewrites a note it didn't change.

## Security fixes

While Hatch is below 1.0, security fixes go into the latest release only. Hatch doesn't backport security fixes to older minor versions. Report a vulnerability through GitHub's private vulnerability reporting on the Hatch repository.
