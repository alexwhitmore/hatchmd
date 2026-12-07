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

## Buttons and fields around the editor

`style.css` also holds Hatch's own controls, so a toolbar or a form next to the editor can match it without CSS of your own:

```html
<button class="h-btn primary" type="submit">Post</button>
<button class="h-btn">Cancel</button>
<button class="h-btn sm ghost" aria-pressed="true">Bold</button>
<input class="h-input" placeholder="Title" />
```

- `.h-btn` is a raised button with a soft shadow. Add `primary` for the main action, `flat` for a tint, `ghost` for one that shows only when hovered, `danger` for a delete.
- `sm` and `lg` change the size. A `ghost` button with `aria-pressed="true"` shows as on.
- They follow the same variables, so they change with your colors and with dark mode.

## The variables

| Variable | What it changes |
| --- | --- |
| `--h-accent` | The brand color: the caret, checked boxes, buttons, the focus ring |
| `--h-bg`, `--h-text` | Page background and main text |
| `--h-font-text` | Typeface of the note |
| `--h-font-mono` | Code and inline code |
| `--h-editor-size` | Size of note text. Headings and gaps scale with it |
| `--h-gap` | Space between paragraphs |
| `--h-gap-block` | Space around pictures, tables, code and components |
| `--h-radius` | Corners of code blocks, cards and pictures |
| `--h-link`, `--h-highlight`, `--h-code-bg` | Links, ==marked== text, code background |

## Every variable, described and checked

`@hatchmd/theme` lists every variable in `TOKENS`, each with what it does, its kind of value, its default and the words people use for it ("rounder cards" is `--h-radius`).

```ts
import { checkTokens } from '@hatchmd/theme'

checkTokens({ '--h-acent': '#0a7', '--h-radius': 'round' })
// --h-acent: isn’t a Hatch token. Did you mean --h-accent?
// --h-radius: "round" isn’t a length, like 16px or 1rem
```

- `checkTokens()` also flags colors that make text unreadable, and refuses values that could load files.
- Agents get the same through the `design_tokens` tool of Hatch's MCP server.
- `toDesignTokens()` and `fromDesignTokens()` read and write the W3C Design Tokens format, the JSON Figma variables, Tokens Studio and Style Dictionary use.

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
