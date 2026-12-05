# @hatch/wiki-model

A team wiki kept as plain notes, and `Wiki`, which reads it from the vault's index and writes it through the vault. The Wiki app uses it, and anything else can (a server, a script, an agent tool).

## The layout

- A collection is a folder at the top of the vault. Its overview page is the note with its name next to it (`Engineering.md` for `Engineering/`), and holds `icon`, `color`, `sort` and `pinned`.
- A page's sub-pages live in a folder with its name next to it, as everywhere in Hatch.
- A page's state is in its properties: `status: draft`, `archived: YYYY-MM-DD`, `order` (its place among its siblings), `icon`, `createdBy`, `created`, `fullWidth`.
- `Templates/` holds templates. `.trash/<id>/` holds a trashed page for 30 days with its sub-pages and an `item.json` (where it was, who trashed it, when). Stars are per person in `.hatch/wiki/stars/`.
- The formats are written down in `Wiki.md` (`seed.ts`), which is what agents read. Change both together.

## Rules

- No React and no DOM.
- Writes go through `Notes` from `@hatch/team-model`: one at a time per note, read fresh before writing, properties changed in place with `setProps`.

## Check it

- Unit tests: `npx vitest run packages/wiki-model`
