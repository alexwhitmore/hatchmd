---
order: 4
---
# React state

`HatchEditor` with `value` and `onChange`, and a count that reads the same state.

```demo
src: "[[Editor docs/demos/react.html]]"
height: 240
title: HatchEditor in React state, with a word count
```

```tsx collapse App.tsx
import { useState } from 'react'
import { HatchEditor } from '@hatchmd/editor/react'
import '@hatchmd/editor/style.css'

export function App() {
  const [markdown, setMarkdown] = useState('# Hello\n\nThis editor lives in React state. Type and the count updates.\n')
  const words = markdown.split(/\s+/).filter((w) => /\w/.test(w)).length
  return (
    <>
      <HatchEditor value={markdown} onChange={setMarkdown} placeholder="Write something" />
      <p>
        {words} {words === 1 ? 'word' : 'words'}, {markdown.length} characters
      </p>
    </>
  )
}
```
