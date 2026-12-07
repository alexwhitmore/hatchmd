---
order: 4
---
# HatchEditor props

```tsx
import { HatchEditor } from '@hatchmd/editor/react'
```

See [[React]] for a guide.

| Prop | What it does |
| --- | --- |
| `value` | The Markdown from your state. A different value replaces the note, and undo still works. `string` |
| `defaultValue` | The starting Markdown. Later changes are ignored. `string` |
| `onChange` | After every change. `(markdown, editor) => void` |
| `onSelectionChange` | When the caret or selection moves. `(editor) => void` |
| `editable` | False for read-only. Can change at any time. `boolean` |
| `placeholder` | Shown while empty. Can change at any time. `string` |
| `extensions` | Read once, when it starts. Default `hatchKit()`. `Extension[]` |
| `editorRef` | The running [[Editor]], for commands. `Ref<Editor \| null>` |
| `className`, `style` | On the element the editor mounts in |

Every option of [[createEditor]] besides `mount`, `content`, `extensions` and `replaceCore` works as a prop too, such as `onFiles`, `linkCandidates` and `ai`. Callbacks always use the latest one you passed.
