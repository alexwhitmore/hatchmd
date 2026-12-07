---
order: 3
---
# Components, math and diagrams

Two extensions draw richer blocks in place. Both are in `hatchKit()`.

```ts
import { createEditor, Blocks, RichRender } from '@hatchmd/editor'

createEditor({ mount, content, extensions: [Blocks, RichRender] })
```

## Math and diagrams: RichRender

````md
The area is $A = \pi r^2$.

$$
\int_0^1 x^2 \, dx = \tfrac{1}{3}
$$

```mermaid
graph LR
  Draft --> Review --> Ship
```
````

- `$…$` and `$$…$$` are drawn with KaTeX. Move the caret into one to edit its source.
- ```` ```mermaid ```` blocks are drawn as diagrams, and follow the page's light or dark theme.
- KaTeX and Mermaid load the first time a note has math or a diagram, so notes without them never download either. See [[Styling#Math]] for KaTeX's stylesheet.

## Components: Blocks

Charts, tabs, steps, columns, cards, forms, file trees and more, each written as a fenced code block that still reads fine as plain text:

````md
```steps
step: Install
Run npm install.

step: Write
Open the editor and start typing.
```
````

- With `Blocks` in the editor, the `/` menu lists every component with a ready example.
- Each component's settings are checked as people type, and problems show under it with a suggestion.
- The full list of components and their settings is in [Hatch's components guide](https://hatch-docs.pages.dev/writing/components/).

`Blocks` is about 20 KB gzip. Leave it out if your notes don't need components: `[codeHighlight(), RichRender, slashExtension()]` gives colored code, math, diagrams and the `/` menu without it.
