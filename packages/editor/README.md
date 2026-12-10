# @hatchmd/editor

A rich text editor whose content is Markdown. You give it Markdown, people write in it like a notes app, and you get Markdown back. Blocks nobody changed come back byte for byte, and in a block you edit, the lines and markers you didn't touch stay as written.

It comes with its interface: a toolbar over selected text, a `/` menu for inserting blocks, block handles to drag and duplicate, table tools, task lists, callouts, math, diagrams and code highlighting. It's built on ProseMirror.

Docs, live examples and the API reference: https://hatch-docs.pages.dev/editor/

> For agents setting this up: pick one of the three setups below, copy it, and you're done. With React or plain JavaScript, keep the `import '@hatchmd/editor/style.css'` line: the editor's look is that stylesheet. The `<hatch-editor>` tag brings it by itself. Content is always a Markdown **string**. There's no JSON or HTML step.

## Install

```sh
npm install @hatchmd/editor
```

## Setup 1: React (Vite, Next.js, Remix)

```tsx
'use client' // Next.js App Router only
import { useState } from 'react'
import { HatchEditor } from '@hatchmd/editor/react'
import '@hatchmd/editor/style.css'

export function NoteEditor() {
  const [markdown, setMarkdown] = useState('# Hello\n\nStart writing.\n')
  return <HatchEditor value={markdown} onChange={setMarkdown} placeholder="Write something…" />
}
```

- `value` + `onChange` keeps it in your state. Use `defaultValue` instead if you only need to read changes.
- It renders an empty `<div>` on the server and starts in the browser, so server rendering is safe.
- `editorRef` gives you the running `Editor` for commands: `editorRef.current?.commands.toggleBold()`.
- `editable`, `placeholder` and every callback can change at any time. `extensions` is read once, when the editor starts.

## Setup 2: any page, one HTML tag

```html
<script type="module">
  import '@hatchmd/editor/element'
</script>

<form method="post" action="/save">
  <hatch-editor name="body" placeholder="Write something…">
    <script type="text/markdown">
      # Hello

      Start writing.
    </script>
  </hatch-editor>
  <button>Save</button>
</form>
```

- It's a form field: the form posts the Markdown under `name`. A form reset puts back the starting text.
- `el.value` reads or sets the Markdown. It fires `input` on every change and `change` when it loses focus after one, like a `<textarea>`.
- The starting text is the `value` attribute, or a `<script type="text/markdown">` inside the tag (use this when the text has `<` or `&`), or the tag's own text. The common indent is removed.
- Attributes: `name`, `placeholder`, `readonly`, `core` (core blocks only: no components, math, diagrams or `/` menu), `unstyled` (the tag puts the editor's styles in the page unless it has this; link `style.css` or your own instead). Changing `placeholder` or `readonly` keeps the caret and undo. A disabled `<fieldset>` around it makes it read-only.
- Works the same in Vue, Svelte, Angular and Astro. With Vue, tell the compiler it's a custom element (`compilerOptions.isCustomElement: (tag) => tag === 'hatch-editor'`).

## Setup 3: plain JavaScript

```ts
import { createEditor, hatchKit } from '@hatchmd/editor'
import '@hatchmd/editor/style.css'

const editor = createEditor({
  mount: document.querySelector('#editor')!,
  content: '# Hello\n',
  extensions: hatchKit(), // colored code, components, math, diagrams and the / menu. Leave out for the core set
  placeholder: 'Write something…',
  onChange: (ed) => save(ed.getMarkdown()),
})
```

`hatchKit()` is `[codeHighlight(), Blocks, RichRender, slashExtension()]`. Pick the ones you want and the rest stays out of your bundle: `[codeHighlight(), RichRender, slashExtension()]` gives colored code, math, diagrams and the `/` menu without components (about 20 KB gzip less), and the `/` menu lists components only when `Blocks` is in the editor.

`codeHighlight()` colors code blocks with Hatch's own tokenizer (about 25 languages, 3 to 5 KB gzip). To use another one, such as Shiki or lowlight, pass `highlighter`: a function from the code and the fence's language to pieces of text, each with a `kind` the stylesheet colors (`comment`, `keyword`, `string`, `number`, `function`, `type`, `property`) or `null`. The pieces must add up to the code.

```ts
createEditor({ mount, content, extensions: [codeHighlight({ highlighter: (code, lang) => myTokens(code, lang) })] })
```

## Saving

The editor never saves on its own. Recipes:

```ts
// To the browser, as you type
onChange: (ed) => localStorage.setItem('note', ed.getMarkdown())

// To your server, at most once a second
let timer: ReturnType<typeof setTimeout> | undefined
onChange: (ed) => {
  clearTimeout(timer)
  timer = setTimeout(() => fetch('/api/note', { method: 'PUT', body: ed.getMarkdown() }), 1000)
}
```

For a Save button, call `editor.markSaved()` after saving and read `editor.hasUnsavedChanges()` (or `unsaved` in `useEditorStatus`, below).

Store the string as is, for example in a `.md` file or a `text` column. Reading it back and saving it again without edits gives the same bytes.

## Pictures and files

Pasted or dropped files go to `onFiles`. Upload them and return the Markdown link for each. Without `onFiles`, pasted files are ignored.

```ts
onFiles: async (files) =>
  Promise.all(files.map(async (file) => {
    const res = await fetch('/api/upload', { method: 'POST', body: file })
    const { url } = await res.json()
    return { src: url, alt: file.name }
  })),
```

`resolveAsset(src)` turns a stored `src` into a URL to show, for files kept somewhere private.

## The Editor

`createEditor` (and `editorRef` / `el.editor`) gives an `Editor`:

| Member | What it does |
|---|---|
| `getMarkdown()` | The note as Markdown, frontmatter included |
| `setMarkdown(md, { keepHistory? })` | Replace the note. Undo history resets unless `keepHistory` |
| `insertMarkdown(md)` | Insert Markdown at the caret, as blocks |
| `getFrontmatter()` / `setFrontmatter(raw)` | The `---` block at the top, kept as written |
| `commands.*` | `toggleBold`, `toggleItalic`, `toggleCode`, `toggleStrike`, `toggleHighlight`, `setLink(href)`, `setHeading(level)`, `setParagraph`, `toggleBulletList`, `toggleOrderedList`, `toggleTask`, `addRowAfter`, `addColumnAfter`, `deleteRow`, `deleteColumn`, `deleteTable`, `moveBlock(-1 | 1)`, `duplicateBlock`, `deleteBlock`, `foldAll`, `unfoldAll`. Each returns whether it applied |
| `isActive(name, attrs?)` | Whether a mark or block is active at the caret, for your own toolbar |
| `subscribe(fn)` | Call `fn` after any change: text, caret, focus, editable, frontmatter. Returns the function that stops it |
| `hasUnsavedChanges()` / `markSaved()` | Whether the text differs from the last save. Undoing back to it counts as saved. `setMarkdown` counts as a save |
| `focus('start' \| 'end' \| 'below')` | Move focus into the editor. `below` puts the caret on an empty line after the last block, adding one if needed |
| `destroy()` | Remove it and free its listeners |
| `view`, `schema` | The ProseMirror view and schema, for anything else |

`editorStatus(editor)` reads all a toolbar or status bar usually needs in one plain object: `marks` on at the caret, the text `block` and heading `level`, the `list` kind (`bullet`, `ordered`, `task`), `collapsed` and `selectedText`, `words` and `characters`, `empty`, `canUndo`, `canRedo`, `unsaved`, `focused`, `editable`. It's cheap to call on every change (counts are kept per document).

In React, two hooks from `@hatchmd/editor/react` re-render only when what they read changes:

```tsx
import { HatchEditor, useEditorState, useEditorStatus, type Editor } from '@hatchmd/editor/react'

const [editor, setEditor] = useState<Editor | null>(null)
const status = useEditorStatus(editor) // undefined until it starts
const bold = useEditorState(editor, (e) => e.isActive('strong'))

<button aria-pressed={bold} onClick={() => editor?.commands.toggleBold()}>Bold</button>
<span>{status?.words ?? 0} words</span>
<button disabled={!status?.unsaved} onClick={save}>Save</button>
<HatchEditor editorRef={setEditor} defaultValue={note} />
```

`useEditorState(editor, select, isEqual?)` compares shallowly by default. Pass your own `isEqual` for deeper answers.

Options besides `mount` and `content`: `extensions`, `editable`, `placeholder`, `onChange`, `onSelectionChange`, `onFiles`, `resolveAsset`, and the link options below.

## Links between notes

`[[Note name]]` links work when you pass `linkCandidates` (what `[[` suggests), `linkExists` (unknown links show dimmed) and `onOpenLink(target)`.

Typing `@` suggests dates, then the same candidates. Mark a candidate `person: true` and it's listed first after `@` (with a person icon) and after the notes after `[[`. The menus stay inside the scroll area around the editor; for a small editor that scrolls in its own box (a message box), put `data-menus-over` on that box and they open over the page instead.

## Ask AI on selected text

Pass `ai` and the toolbar over selected text gets an Ask AI button. The person picks or types what to change, `rewrite` streams the new text back as Markdown, and it waits under the field until they press Replace or Insert below (one Undo step). Throw an `Error` with a plain sentence to show why it failed. `enabled` is checked each time the toolbar shows.

```ts
ai: {
  async *rewrite({ instruction, text, before, after }, signal) {
    const res = await fetch('/api/rewrite', { method: 'POST', body: JSON.stringify({ instruction, text, before, after }), signal })
    if (!res.ok) throw new Error('Could not reach the AI. Try again.')
    yield await res.text()
  },
},
```

## Markdown it reads and writes

CommonMark and GitHub Flavored Markdown (tables, task lists, strikethrough), plus Obsidian's syntax: `[[links]]`, `![[embeds]]`, `> [!note]` callouts, `==highlights==`, `^block-ids`, `$math$` and `$$math$$`, ```` ```mermaid ```` diagrams and YAML frontmatter. Anything it doesn't know is kept as written.

## On a phone

On a touch screen, a format bar sits on top of the on-screen keyboard while the editor has the focus: heading, bold, italic, bullets, task, indent, the `/` menu, undo, redo, then Hide keyboard on a card of its own, so it stays put while the tools scroll. It never shows with a mouse or a real keyboard. On a touch screen a tap on a link opens it and a long-press picks it to edit. It is the `KeyboardBar` extension in the core set, so `replaceCore` without it leaves it out.

## Styling

Everything is drawn from CSS variables named `--h-*`. Every rule is scoped to the editor's own classes, so nothing else on your page changes, and a reset like Tailwind's preflight doesn't flatten the note. It's light by default. Put `class="dark"` or `data-theme="dark"` on an ancestor for dark, or `data-theme="system"` to follow the system setting. Restyle by overriding variables, or with rules that name `.h-editor`:

```css
.my-editor {
  --h-font-text: Georgia, serif;
  --h-accent: #0a7;
}
```

The ones most people change:

| Variable | What it changes |
| --- | --- |
| `--h-accent` | The brand color: the caret, checked boxes, buttons, the focus ring |
| `--h-bg`, `--h-text` | Page background and main text |
| `--h-font-text` | Typeface of the note |
| `--h-font-mono` | Code and inline code |
| `--h-editor-size` | Size of note text. Headings and gaps scale with it |
| `--h-gap` | Space between paragraphs |
| `--h-gap-block` | Space around pictures, tables, code and components |
| `--h-radius` | Corners of code blocks, cards and pictures |
| `--h-link`, `--h-highlight`, `--h-code-bg` | Links, ==marked== text, code background |

Every variable is listed with what it does, its kind of value and its default in `TOKENS` from `@hatchmd/theme`. `checkTokens()` from the same package checks values before you ship them: a misspelled name gets the nearest real one, a wrong kind of value (`round` for a size) is named, and colors that make text unreadable are flagged. Agents get the same through the `design_tokens` tool of Hatch's MCP server. To move colors between Hatch and Figma, Tokens Studio or Style Dictionary, use `toDesignTokens()` and `fromDesignTokens()`, which read and write the W3C Design Tokens format.

The look is a stylesheet, `@hatchmd/editor/style.css`, so it loads with your CSS (no flash before scripts run) and works under a strict Content Security Policy. Leave it out for a fully unstyled editor. It's also split into `theme.css` (the `--h-*` tokens), `ui.css` (toolbar, menus, tooltips) and `editor.css` (the note). Where you can't import CSS, `installEditorStyles()` puts it in the page from JavaScript, as `<hatch-editor>` does.


Math uses KaTeX's own stylesheet, `katex/dist/katex.min.css`, which the editor imports the first time a note has math. Vite, webpack, Next.js, Parcel and Rspack put it in the page, with its fonts as ordinary files, and an app that already uses KaTeX loads it once. esbuild writes it to a `.css` file instead (give it `--loader:.woff2=file`): link that file, or `katex/dist/katex.min.css`. Until the stylesheet is there, math is drawn as MathML.

## Your own extensions

```ts
import { createEditor, defineExtension, hatchKit } from '@hatchmd/editor'
import { InputRule } from 'prosemirror-inputrules'
import type { Command } from 'prosemirror-state'

const insertDate: Command = (state, dispatch) => {
  dispatch?.(state.tr.insertText(new Date().toISOString().slice(0, 10)))
  return true
}

const Typography = defineExtension({
  name: 'typography',
  inputRules: () => [new InputRule(/->$/, '→'), new InputRule(/\(c\)$/, '©')],
  keymap: () => ({ 'Mod-Shift-d': insertDate }),
  commands: () => ({ insertDate: () => insertDate }),
})

const editor = createEditor({ mount, content, extensions: [...hatchKit(), Typography] })
editor.commands.insertDate() // typed
```

An extension can add nodes, marks, input rules, keymaps, ProseMirror plugins, node views and commands. The built-in blocks use the same API. What an extension writes into the text, like the `→` above, is saved like any other text. A mark or node an extension adds is drawn and edited, but Markdown has no syntax for it, so `getMarkdown()` saves its text without it.

## Editing together

`startCollab`, `sendable`, `receive` and `setRemoteCursors` connect the editor to a server that puts steps in order (ProseMirror's collab protocol). You bring the transport.
