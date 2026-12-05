# @hatch/toc

Tables of contents, in one place: the ids headings get, and which heading you're reading as a page scrolls. Every list of headings uses it: the Outline panel, the marks at the edge of a long note, the contents block in notes and "On this page" on docs sites.

## What's here

- `headingIds()` and `uniqueHeadingId(text, seen)`: hand out the id each heading gets (`headingId` from `@hatch/markdown`, then `-1`, `-2` for repeats). The editor, published sites and links all number repeats this way.
- `activeHeading(tops, line, view)`: which heading is current. Pure, so every rule is a unit test. The rules:
  - the last heading at or above `line` (a little below the top of the view);
  - the first heading while you're above all of them;
  - near the bottom, headings too close to the end to ever reach the line take turns over the last stretch of scrolling (at most half a screen, after the heading before them has had its turn), and the last heading is current once the page can't scroll further.
- `trackHeadings({ scroller, headings, line, onChange })`: wires `activeHeading` to a scroller (an element or `window`), at most once a frame. `pin(i)` keeps a heading you jumped to marked until the page scrolls again after the jump or the heading leaves the screen, since a heading near the end can't scroll to the top. Missing headings and ones hidden in a folded section never take the mark.

## Rules

- No DOM at import time: `activeHeading` and `headingIds` run in Node and on the server.
- A new place that lists headings uses this package, never its own scroll listener or id counter.
- Docs sites run the tracker from `packages/publish/src/tocSite.ts`, built into `TOC_JS` by `npx tsx scripts/build-site-toc.ts`. Run it after changing this package. `packages/publish/src/toc.test.ts` fails while the built script is out of date.

## Check it

- Unit tests: `npx vitest run packages/toc packages/publish/src/toc.test.ts`
