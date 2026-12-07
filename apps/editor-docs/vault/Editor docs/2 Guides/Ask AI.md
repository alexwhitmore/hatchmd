---
order: 4
---
# Ask AI

Pass `ai` and the toolbar over selected text gets an Ask AI button. The person picks or types what to change, your `rewrite` streams the new text back as Markdown, and it waits under the field until they press Replace or Insert below.

```ts
createEditor({
  mount,
  content,
  ai: {
    async *rewrite({ instruction, text, before, after }, signal) {
      const res = await fetch('/api/rewrite', {
        method: 'POST',
        body: JSON.stringify({ instruction, text, before, after }),
        signal,
      })
      if (!res.ok) throw new Error('Could not reach the AI. Try again.')
      yield await res.text()
    },
  },
})
```

- `text` is the selection as Markdown, and `before` and `after` are the text around it, for context.
- Yield pieces as they stream in. Each one shows as it arrives.
- `signal` aborts when the person closes the panel. Pass it to `fetch`.
- Throw an `Error` with a plain sentence to show why it failed.
- `enabled()` is checked each time the toolbar shows. Return false to hide the button, for example while signed out.
- Replace or Insert below is one undo step.

The editor never calls a model itself. Your server holds the key and picks the provider.
