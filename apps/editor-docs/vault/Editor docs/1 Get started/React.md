---
order: 3
---
# React

```tsx
'use client' // Next.js App Router only
import { useState } from 'react'
import { HatchEditor } from '@hatchmd/editor/react'
import '@hatchmd/editor/style.css'

export function NoteEditor() {
  const [markdown, setMarkdown] = useState('# Hello\n\nStart writing.\n')
  return (
    <HatchEditor
      value={markdown}
      onChange={setMarkdown}
      placeholder="Write something"
    />
  )
}
```

The same component, with a word count that reads the same state:

```demo
src: "[[Editor docs/demos/react.html]]"
height: 240
title: HatchEditor in React state, with a word count
```

## Controlled or not

- `value` and `onChange` keep the Markdown in your state. When `value` changes to something other than what the editor holds, the editor takes it, and undo still works.
- `defaultValue` starts it once and leaves it alone. Read changes with `onChange`.
- `onChange` gets the Markdown and the running editor: `(markdown, editor) => …`.

## Commands from your own buttons

`editorRef` gives you the running `Editor` once it starts:

```tsx
const editor = useRef<Editor | null>(null)

<button onClick={() => editor.current?.commands.toggleBold()}>Bold</button>
<HatchEditor editorRef={editor} defaultValue={note} />
```

See [[Editor]] for every method and command.

## What changes after it starts

- `editable`, `placeholder` and every callback can change at any time. Callbacks always use the latest one you passed.
- `extensions` is read once, when the editor starts. It defaults to `hatchKit()`. Pass `[]` for the core set.

## Server rendering

It renders an empty `<div>` on the server and starts in the browser, so server rendering is safe. In the Next.js App Router, the file needs `'use client'`.

Every prop is listed in [[HatchEditor props]].
