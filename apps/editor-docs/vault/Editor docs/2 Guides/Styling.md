---
order: 5
---
# Styling

Everything is drawn from CSS variables named `--h-*`. Restyle by overriding them:

```css
.my-editor {
  --h-font-text: Georgia, serif;
  --h-accent: #0a7;
}
```

- Every rule is scoped to the editor's own classes, so nothing else on your page changes, and a reset like Tailwind's preflight doesn't flatten the note.
- For anything the variables don't cover, write rules that name `.h-editor`.

## Dark mode

It's light by default. On an ancestor, put:

- `class="dark"` or `data-theme="dark"` for dark
- `data-theme="system"` to follow the system setting

Diagrams follow the page's theme too.

## The stylesheet

```ts
import '@hatchmd/editor/style.css'
```

The look is a stylesheet, so it loads with your CSS (no flash before scripts run) and works under a strict Content Security Policy.

| File | What's in it |
| --- | --- |
| `style.css` | All three below, in one file |
| `theme.css` | The `--h-*` tokens, light and dark |
| `ui.css` | Toolbar, menus and tooltips |
| `editor.css` | The note itself |

- Leave them all out for a fully unstyled editor, and write your own.
- Where you can't import CSS, `installEditorStyles()` puts it in the page from JavaScript, as `<hatch-editor>` does.

## Math

Math uses KaTeX's own stylesheet, `katex/dist/katex.min.css`, which the editor imports the first time a note has math. Vite, webpack, Next.js, Parcel and Rspack put it in the page with its fonts as ordinary files, and an app that already uses KaTeX loads it once.

> [!note]- With esbuild
> esbuild writes KaTeX's stylesheet to a `.css` file beside your bundle instead (give it `--loader:.woff2=file`). Link that file, or `katex/dist/katex.min.css`. Until the stylesheet is there, math is drawn as MathML.
