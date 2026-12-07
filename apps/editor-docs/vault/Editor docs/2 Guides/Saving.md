---
order: 1
---
# Saving

The editor never saves on its own. Read the Markdown in `onChange` and store it where you like.

```ts
// To the browser, as you type
onChange: (ed) => localStorage.setItem('note', ed.getMarkdown())
```

```ts
// To your server, at most once a second
let timer: ReturnType<typeof setTimeout> | undefined
onChange: (ed) => {
  clearTimeout(timer)
  timer = setTimeout(() => fetch('/api/note', { method: 'PUT', body: ed.getMarkdown() }), 1000)
}
```

## What to store

Store the string as it is, for example in a `.md` file or a `text` column. Reading it back and saving it again without edits gives the same bytes, so a save that changed nothing changes nothing in your database or your Git history.

- Frontmatter (the `---` block at the top) is part of the string. `getFrontmatter()` and `setFrontmatter(raw)` read and replace it on its own, kept as written.
- Line endings are kept: a file with Windows line endings comes back with them.
- `getMarkdown()` is cheap enough to call on every change. For very long notes, debounce it like the second example.

## Loading another note

```ts
editor.setMarkdown(nextNote)                         // undo starts fresh
editor.setMarkdown(nextNote, { keepHistory: true })  // undo can go back past it
```

`editor.prepare(md)` parses a note ahead of time, when someone is about to open it (on hover, say). A later `setMarkdown` with the same text skips the parse.
