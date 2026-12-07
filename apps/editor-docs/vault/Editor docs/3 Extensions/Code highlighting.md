---
order: 2
---
# Code highlighting

```ts
import { createEditor, codeHighlight } from '@hatchmd/editor'

createEditor({ mount, content, extensions: [codeHighlight()] })
```

`codeHighlight()` colors code blocks with Hatch's own tokenizer, at 3 to 5 KB gzip. Without it, code blocks are plain text in a monospace font.

## Languages

The fence's language picks the colors, and common aliases work (`ts`, `py`, `sh`, `yml`...). Other languages show as plain text.

| Kind | Languages |
| --- | --- |
| Web | JavaScript, TypeScript, JSX, HTML, XML, Vue, Svelte, Astro, CSS, SCSS, GraphQL, HTTP |
| Systems and apps | Rust, Go, Java, Kotlin, C, C++, C#, Swift, Dart, Scala, Ruby, Python |
| Shell and data | Shell, PowerShell, SQL, JSON, YAML, TOML, Markdown, diff |
| Config | Dockerfile, nginx, Bicep |

## Bring your own highlighter

To use another one, such as Shiki or lowlight, pass `highlighter`: a function from the code and the fence's language to pieces of text.

```ts
createEditor({
  mount,
  content,
  extensions: [codeHighlight({ highlighter: (code, lang) => myTokens(code, lang) })],
})
```

- Each piece is `{ text, kind }`. The pieces must add up to the code.
- `kind` is one the stylesheet colors (`comment`, `keyword`, `string`, `number`, `function`, `type`, `property`) or `null` for plain text.
- It runs for each code block as it changes, so keep it synchronous and fast. Typing in a long note redoes only the block being typed in.

## Colors

The colors are the `--h-syntax-*` variables, in light and dark: `--h-syntax-comment`, `--h-syntax-keyword`, `--h-syntax-string`, `--h-syntax-number`, `--h-syntax-function`, `--h-syntax-type` and `--h-syntax-property`. Override them like any other. See [[Styling]].
