---
order: 4
---
# The HTML tag

```html
<script type="module">
  import '@hatchmd/editor/element' // in a page your bundler builds (Vite, Astro, Next.js...)
</script>

<form method="post" action="/save">
  <hatch-editor name="body" placeholder="Write something">
    <script type="text/markdown">
      # Hello

      Start writing.
    </script>
  </hatch-editor>
  <button>Save</button>
</form>
```

The same tag below, with Post and Reset buttons. Post shows what the form would send.

```demo
src: "[[Editor docs/demos/form.html]]"
height: 300
title: The editor as a form field
```

## It's a form field

- The form posts the Markdown under `name`, like a `<textarea>`.
- A form reset puts back the starting text. A disabled `<fieldset>` around it makes it read-only.
- `el.value` reads or sets the Markdown. It fires `input` on every change, and `change` when it loses focus after one.
- `el.editor` is the running [[Editor]], for commands.

## The starting text

The first one found wins:

1. The `value` attribute.
2. A `<script type="text/markdown">` inside the tag. Use this when the text has `<` or `&`.
3. The tag's own text.

For the last two, the common indent is removed, so you can indent the Markdown with your HTML.

## Attributes

| Attribute | What it does |
| --- | --- |
| `name` | The field name the form posts the Markdown under |
| `placeholder` | Shown while the note is empty |
| `readonly` | Reading only. Changing it keeps the caret and undo |
| `core` | The core set only: no components, math, diagrams or `/` menu |
| `unstyled` | Doesn't put the editor's styles in the page. Link `style.css` or your own |

## In other frameworks

It works the same in Vue, Svelte, Angular and Astro. With Vue, tell the compiler it's a custom element:

```ts
// vite.config.ts
vue({ template: { compilerOptions: { isCustomElement: (tag) => tag === 'hatch-editor' } } })
```
