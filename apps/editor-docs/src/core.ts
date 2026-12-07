// The core set alone: createEditor with no extensions.
import { createEditor } from '@hatchmd/editor'

createEditor({
  mount: document.querySelector<HTMLElement>('#editor')!,
  content: `## The core set

Headings, **bold**, *italic*, \`code\`, ~~strike~~, ==highlight== and [links](https://example.com). Lists, tasks, quotes, tables, pictures and code blocks:

- [ ] Drag a block by its handle
- [ ] Select text for the toolbar

\`\`\`ts
// No colors: codeHighlight() is an extension
const total = items.reduce((sum, item) => sum + item.price, 0)
\`\`\`
`,
})
