# Backlog

Everything planned but not built yet, so nothing gets lost. Move items to done by deleting them. Newest ideas at the bottom of each list.

## Next up

4. Lint. Tried `@cloudflare/oxlint-config` 0.2.0: about 5,000 errors, mostly style (`curly` 2,118, non-null assertions 654, array type style 596), and it needs a beta type-aware backend (`tsrs`). Not adopted. Picking rules out one at a time: `react/button-has-type` is on (124 buttons fixed). Next: `typescript/no-unsafe-type-assertion` (318), `no-conditional-empty-object-spread` (45). Then work down the current warnings.

## Templates

- Templater's syntax is out of scope.
- One undo step for a template's properties and text. Quote titles that would break YAML. Move the old plugin's folder setting.

## Components

- More blocks: callout cards, columns, embeds (video, maps, Figma), timeline, kanban from tasks.
- Keep the last good preview while a block has an error, instead of only the error.
- Leftovers from `reviews/review-components-1.md`: Mermaid in published tabs, a macOS suggestion shortcut, keyboard access to tab buttons in the editor, incremental diagnostics.
- Behavior hooks for built-in components (events a site's own script listens for), only once settings can't express a repeated request. See [component-hooks.md](component-hooks.md).

## AI chat and custom components

- A chat in the app, signed in with the user's own Claude account. It creates and edits pages using the same tools as the MCP server, so `components` and `check_component` give it the syntax for little cost.
- Charts from a connected data source: the chat picks the source and writes a `chart` block with `collection` (or a future `source`) instead of copying numbers in.
- Custom components: more behaviors than scrolling (a toggle, tabs) if people ask for them, kept declarative so components never run code. See "Your own components" in `components.md`.

## Editor

- A fixed toolbar, like Confluence or Word, as a setting that's off by default. The toolbar over selected text covers the same actions.
- Emphasis right next to other emphasis (`*a***b**`), and Markdown's own characters typed inside emphasis (`~~` inside a strike), can read back differently after the block is edited. Found by `packages/markdown/src/fuzz.test.ts`, which skips those inputs in its stable-save check until this is fixed.
- Colored highlights. Markdown has one highlight (`==text==`), so extra colors would write HTML into notes. Only worth it if Obsidian compatibility for those notes doesn't matter.

## Blocks from Notion

- Leftovers from `reviews/review-embeds-1.md`: players on shared-address sites, embeds made before their target exists.
- More embed providers (X posts need their script, so they stay links for now).
- Block embeds (`![[Note#^id]]`) edited in place.
- A block picker grid on phones.

## Collections

- Calendar, timeline, feed and map views.
- `![[Books.base]]` on published sites, and block embeds (`![[Note#^id]]`).
- Property types from `.obsidian/types.json`.
- Run views off the main thread (a 10,000-note board takes one task of about 70 ms after a card changes, held by perf-budget).
- Edit nested property values (read them with `@hatch/yaml`).
- Confirm smaller behaviours against Obsidian (see `docs/reviews/review-bases-1.md`).

## Live editing

- Share a vault with other accounts (per-room authority on snapshots).
- Quitting mid-session can leave a conflict copy.
- Keep undo history across joining and leaving.
- Show who changed what.

## Hosting and mail

- Mail through SES, with bounce and complaint suppression and a DKIM, SPF and DMARC check.
- Published sites on Cloudflare (R2 and Cloudflare for SaaS for custom domains), with simple per-site counts.
- Build the Docker images on a real host and run the deploy guide end to end.
- Apple and Windows code signing for desktop builds.
- Try the Capacitor builds on real phones.

## Paused

- New site types.

## Template gallery

1. Done: 14 built-in templates, collections and pages. Grow it toward 25 as real use shows what's missing.
2. Community packs through a GitHub registry, like community plugins, reviewed on pull request.
3. Paid templates only once people are making them.
