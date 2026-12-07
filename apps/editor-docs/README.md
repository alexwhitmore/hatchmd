# Editor docs

The docs site for `@hatchmd/editor`, at https://hatch-editor-docs.pages.dev. It's a Hatch vault built with Hatch's docs kit, so it's also an example of a docs site with live demos.

- `vault/` is the site: one note per page, numbered folders for the sidebar, `.hatch/site.json` for the settings. Open it in Hatch or Obsidian to edit.
- `src/` holds the live examples. `build.ts` bundles them against the built package (`packages/editor/dist`), the files people install, and puts them in the vault's `demos` folder, which the pages show with `demo` blocks.
- The benchmark table comes from `bench/editors/RESULTS.md` at build time. The words around it on `Benchmark.md` quote some of its numbers: read them again after a new run.

```sh
npx tsx apps/editor-docs/build.ts               # builds to apps/editor-docs/site
npx tsx apps/editor-docs/build.ts --preview     # serves it and rebuilds on change
npx wrangler@4 pages deploy apps/editor-docs/site --project-name hatch-editor-docs --branch main
```

When the editor's API changes, update the page that covers it here as well as `packages/editor/README.md`.
