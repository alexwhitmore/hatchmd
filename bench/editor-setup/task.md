This is a small Vite + React app. Add a rich text editor to the page using {LIBRARY}.

It should:
- start with the note in src/note.md (import it with Vite's `?raw`), unless a saved version exists
- save the note to localStorage under the key `note` as Markdown (not HTML) whenever it changes, and load it from there on the next visit
- support the usual formatting shortcuts, like Ctrl/Cmd+B for bold
- show the note's task list, table and code block properly

Keep it simple. Make sure `npx vite build` passes. Don't ask questions, just do it.
