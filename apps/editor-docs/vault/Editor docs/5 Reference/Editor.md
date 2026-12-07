---
order: 2
---
# Editor

What [[createEditor]] returns, and what `editorRef` and `el.editor` give you.

```ts
editor.getMarkdown()              // the note, with frontmatter
editor.commands.toggleBold()      // true if it applied
editor.isActive('strong')         // for your own toolbar
```

## Content

| Member | What it does |
| --- | --- |
| `getMarkdown()` | The note as Markdown, frontmatter included |
| `setMarkdown(md, { keepHistory? })` | Replace the note. Undo history resets unless `keepHistory` |
| `insertMarkdown(md)` | Insert Markdown at the caret, as blocks |
| `getFrontmatter()` | The `---` block at the top, with its fences, or null |
| `setFrontmatter(raw)` | Replace it, or remove it with null. Counts as an edit |
| `prepare(md)` | Parse a note ahead of time. A later `setMarkdown` with the same text skips the parse |

## Commands

`editor.commands.<name>()` runs a command and returns whether it applied. Each extension adds its own, typed.

| Command | What it does |
| --- | --- |
| `toggleBold()`, `toggleItalic()`, `toggleCode()`, `toggleStrike()`, `toggleHighlight()` | Marks on the selection |
| `setLink(href)` | Link the selection |
| `setHeading(level)`, `setParagraph()` | Change the block |
| `toggleBulletList()`, `toggleOrderedList()`, `toggleTask()` | Lists |
| `toggleQuote()`, `setCodeBlock(lang?)` | Quotes and code |
| `addRowAfter()`, `addRowBefore()`, `addColumnAfter()`, `addColumnBefore()` | Table rows and columns |
| `deleteRow()`, `deleteColumn()`, `deleteTable()` | Remove from a table |
| `moveRow(dir)`, `moveColumn(dir)`, `sortColumn(dir)`, `setColumnAlign(align)` | Rearrange a table |
| `duplicateRow()`, `duplicateColumn()` | Copy a table row or column |
| `moveBlock(dir)`, `duplicateBlock()`, `deleteBlock()` | The block at the caret. `dir` is `-1` or `1` |
| `foldSection()`, `unfoldSection()`, `foldAll()`, `unfoldAll()` | Fold headings |

## State and focus

| Member | What it does |
| --- | --- |
| `isActive(name, attrs?)` | Whether a mark (`strong`, `em`, `code`, `strike`, `highlight`, `link`) or block (`heading`, `blockquote`, `code_block`) is active at the caret |
| `focus('start' \| 'end')` | Move focus into the editor |
| `destroy()` | Remove it and free its listeners |
| `view` | The ProseMirror `EditorView`, for anything else |
| `schema` | The ProseMirror schema built from the extensions |

## Editing together

`startCollab`, `stopCollab`, `sendable`, `receive`, `collabSnapshot`, `collabVersion` and `setRemoteCursors`. See [[Editing together]].
