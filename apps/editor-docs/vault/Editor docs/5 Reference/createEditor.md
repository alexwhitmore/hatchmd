---
order: 1
---
# createEditor

```ts
function createEditor(config: CreateEditorConfig): Editor
```

Mounts an editor in `config.mount` and returns the running [[Editor]].

```ts
import { createEditor, hatchKit } from '@hatchmd/editor'

const editor = createEditor({ mount: el, content: '# Hello\n', extensions: hatchKit() })
```

## Options

| Option | What it does |
| --- | --- |
| `mount` | Where the editor goes. Required. `HTMLElement` |
| `content` | The starting Markdown. `string` |
| `extensions` | Added after the core set. See [[Editor docs/3 Extensions/Overview\|Extensions]]. `Extension[]` |
| `replaceCore` | Use only `extensions`, with no core set. Rarely needed. `boolean` |
| `editable` | False for a read-only view. Default true. `boolean` |
| `placeholder` | Shown while the note is empty. `string` |
| `onChange` | After each change to the document. `(editor) => void` |
| `onSelectionChange` | When the caret or selection moves. `(editor) => void` |

## Files and pictures

| Option | What it does |
| --- | --- |
| `onFiles` | Pasted or dropped files. Return a link for each. See [[Pictures and files]]. `(files) => Promise<({ src, alt } \| null)[]>` |
| `resolveAsset` | A stored `src` to a URL to show. `(src, kind) => string \| null \| Promise` |
| `imageSizes` | Sizes pictures had last time, so they don't jump in. `{ get, set }` |
| `videoKey` | Where a video's position is remembered, or null to start at the beginning. `(src, kind) => string \| null` |

## Links

| Option | What it does |
| --- | --- |
| `linkCandidates` | What `[[` and `@` suggest. See [[Links between notes]]. `() => LinkCandidate[]` |
| `linkExists` | Unknown links show dimmed. `(target) => boolean` |
| `linkHeadings` | A note's headings, for `[[Note#heading]]`. `(target) => { level, text }[] \| null` |
| `onOpenLink` | A `[[link]]` was opened. `(target, { newPane, peek }) => void` |
| `onOpenHeading` | A `#heading` link was followed. Without it, the editor scrolls itself. `(id) => void` |
| `onCreateNote` | A note that doesn't exist yet was picked from the suggestions. `(name) => void` |
| `newLinkNoun` | What the menu calls a new note. Default `"note"`. `string` |
| `noteIcon` | A note's own icon, for a link drawn as a page. `(target) => string \| null` |
| `inlineTitle` | The note's name, shown as its title while it has no heading first. `() => string \| null` |

## Menus and toolbar

| Option | What it does |
| --- | --- |
| `ai` | Adds Ask AI to the selection toolbar. See [[Ask AI]]. `{ rewrite, enabled? }` |
| `onComment` | Adds Comment to the selection toolbar. `(selection) => void` |
| `onCommentClick` | A highlighted comment range was clicked. `(id) => void` |
| `sendTo` | Adds Send to AI to the selection toolbar. `{ open(at), enabled? }` |
| `onNewPage` | Lists Page in the `/` menu. See [[Slash menu]]. `() => void` |
| `onInsertTemplate` | Lists Template in the `/` menu. `() => void` |
| `onCopyBlockLink` | Adds Copy synced block to a block's menu. `(id) => void` |

## Drawing your own blocks

| Option | What it does |
| --- | --- |
| `embedBlock` | Draw a fenced block yourself, like ```` ```base ````. `(lang) => EmbedRenderer \| null` |
| `embedFile` | Draw an `![[embed]]` yourself. `(target) => EmbedRenderer \| null` |
| `renderMarkdown` | Markdown to safe HTML, for content inside components like tabs. `(md, asset) => string` |
| `tablePins` | Where each table's pinned columns are remembered. `{ get, set }` |

An `EmbedRenderer` is `(el, src, api) => { update(src), destroy() }`. `api.setSource(text)` replaces the block's text, for changes made in your drawn view.
