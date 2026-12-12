# Simplify review 1: what we could do with less

December 2026. A pass over `packages/` and `apps/` (about 208,000 lines of TypeScript and CSS) asking eight questions: what we hand-roll that the browser or a dependency already does, what JavaScript could be CSS, where state, effects, refs or memoization aren't needed, where we compute or re-render too much, what is more complex than it needs to be, where we fight React or Vite, where feedback could be faster, and what we could delete outright. Before suggesting a fix, each finding asks whether we need the thing at all.

Measured on main 6457528 with `scripts/perf-budget.py`, `knip` and a Vite build that records every module's size in the startup chunk.

## What came back clean

- **Unused code.** `knip` finds no unused files, exports or dependencies. It already runs in lint.
- **Effects and memoization.** A syntax-tree scan of every `useEffect`, `useLayoutEffect` and `useMemo` found no effect that only copies props into state, and five `useMemo` calls that keep a context value stable (needed). The one effect that only sets something (`packages/editor/src/react.ts`, forwarding the editor to a ref) is how React wants that done.
- **Hand-rolled browser features.** No debounce library, no deep clone of plain data (the `JSON.parse(JSON.stringify())` calls in the plugin sandbox are there to strip functions before `postMessage`, which `structuredClone` would throw on), no polyfills, no JS hover states. `matchMedia` is used for things CSS can't do (picking scroll behavior, the phone menu, the dark mode of a canvas we draw).
- **Dead CSS.** Of every class in the app and editor styles, four aren't named anywhere in code, and three of those are built from parts at runtime. Not worth a change.
- **Big home-grown parts.** The editor, Markdown, YAML, highlighter, sanitizer and sync were judged in review-code-3 and still stand.

## Findings, by impact

1. **Code most sessions never use was on the startup path.** The startup chunk held the Slides panel's screen and the slide builder behind it (`slidesPanel.tsx`, `SlideThumbs.tsx`, `publish/src/slides.ts`, about 26 kB before compression) though few notes are decks, and the plugin sandbox (`plugin-api/src/sandbox.ts`, 20 kB) though most vaults have no community plugins. Fixed: the Slides panel's screen loads like the History panel's, and the sandbox loads only when a vault has plugins.
2. **The stylesheet every page waits on was over its own budget** (40.6 kB gzip against 39.5). It carried the theme studio's styles (Settings and publishing only, some of them parked in `21-fixes-review-4.css`), the kit page's (`?kit` only) and presenting's. Fixed: they load with their code through `styles/views/`, like the canvas and CSV grid. Two rules that other screens rely on (`.h-plugin-frame`, `.h-panel-empty > p`) moved out first, to the files that own those classes.
3. **The same small helper, copied.** Four HTML escapes and four YAML map checks in `@hatch/blocks`, two of the escapes skipping single quotes, four copies of a shell quote in `@hatch/sessions`, two of the Mac check `@hatch/ui-dom` already exports. Fixed: one of each.
4. **A cascade rule that never applied.** The History panel set its empty message's paragraphs to an 8px gap, but a later layer always set 4px. Removed, since 4px is what people see.

## Left as is

- `27-bases.css` (6.5 kB gzip) is still at startup: collections embedded in notes, the peek window and table pins share classes with it, so splitting it needs the frame rules teased out first.
- The chart label container queries in `27-bases.css` repeat the buckets `bucketCss` in `@hatch/blocks` generates for components. A test keeps them in step. Generating them at runtime would trade 100 lines of CSS for a style element written by JavaScript.

## Resolution

| | Before | After |
|---|---|---|
| Startup JS (gzip) | 447.1 kB | 437.3 kB |
| Startup CSS (gzip) | 40.6 kB (over budget) | 38.9 kB |
| Startup JS budget | 450 kB | 442 kB |

Opening times (`first visit: note text`, the 2,000-block note, typing) moved within run-to-run noise on a cloud machine. All the fixes above shipped. The two items under Left as is are open.
