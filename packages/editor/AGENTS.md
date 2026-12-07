# @hatch/editor

Hatch's editor kit: a typed extension API over ProseMirror with lossless Markdown I/O.

## Rules

- ProseMirror kit. Markdown in and out goes through `@hatch/markdown`, so untouched blocks keep their bytes.
- Controls built here come from `@hatch/ui-dom`.
- Styles in `editor.css` use theme tokens.
- It also ships as a package other apps install (`README.md` is its guide, for people and agents). `scripts/build-editor-package.ts` builds it into `dist/`: one bundle with Hatch's own packages inside, the stylesheet carried in the bundle (`styles.ts`), types, `README.md` and `llms.txt`. The `<hatch-editor>` tag is `src/element.ts`, the React component `src/react.ts`, and `hatchKit()` (`src/kit.ts`) is everything beyond the core set.
- Keep the package standalone: no imports from `@hatch/app`, `@hatch/vault` or anything that needs the app. Its `ui.css` is built from the app's `01-buttons.css`, `08-menus.css`, `28-live.css` and `plugins.css`, so new editor controls must be styled there or in `editor.css`.
- Change a public API, and update `README.md` with it, and the page that covers it in the docs site (`apps/editor-docs/vault`, see its README).
