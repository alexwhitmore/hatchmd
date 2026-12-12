---
layout: home
title: Hatch Editor
description: A rich text editor whose content is Markdown. You give it Markdown, people write like in a notes app, and you get the same Markdown back.
actions:
  - "[[Install|Get started]]"
  - "[[Markdown round trip|How the round trip works]]"
---

```demo
src: "[[Editor docs/demos/playground.html]]"
height: 680
title: The editor, with the Markdown it returns under it
```

## Your Markdown comes back

Open a file and save it without an edit, and you get the same bytes. Edit one word, and one line changes. Spacing, list markers, `*` or `_`, and syntax the editor doesn't know stay as written, so diffs stay small and Git history stays readable.

## The interface comes with it

A toolbar over selected text, a `/` menu for blocks, handles to drag and duplicate blocks, table tools, tasks, callouts, math, diagrams and colored code. It's the editor in [Hatch](https://hatch-docs.pages.dev/), built on ProseMirror.

## Three ways in

Install it once:

```sh
npm install @hatchmd/editor
```

Then use it as a React component, an HTML tag that works as a form field in any framework, or `createEditor` in plain JavaScript. Content is always a Markdown string.

````tabs
tab: React
```tsx
import { HatchEditor } from '@hatchmd/editor/react'
import '@hatchmd/editor/style.css'

const [markdown, setMarkdown] = useState('# Hello\n')
<HatchEditor value={markdown} onChange={setMarkdown} />
```
tab: HTML tag
```html
<script type="module">
  import '@hatchmd/editor/element'
</script>

<hatch-editor name="body" value="# Hello"></hatch-editor>
```
tab: JavaScript
```ts
import { createEditor, hatchKit } from '@hatchmd/editor'
import '@hatchmd/editor/style.css'

const editor = createEditor({ mount, content: '# Hello\n', extensions: hatchKit() })
editor.getMarkdown() // '# Hello\n'
```
````

## The docs
