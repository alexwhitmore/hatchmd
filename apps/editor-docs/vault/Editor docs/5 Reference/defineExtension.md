---
order: 5
---
# defineExtension

```ts
function defineExtension<C>(extension: Extension<C>): Extension<C>
```

Returns the extension as it is, keeping its command types, so `editor.commands` knows them. See [[Write your own]] for a guide.

## Extension

| Field | What it does |
| --- | --- |
| `name` | A unique name. Required. `string` |
| `priority` | Higher runs first for keymaps and input rules. Default 100. `number` |
| `nodes` | New node types. `Record<string, NodeSpec>` |
| `marks` | New mark types. `Record<string, MarkSpec>` |
| `inputRules` | Patterns that change text as it's typed. `(ctx) => InputRule[]` |
| `keymap` | Shortcuts, like `'Mod-b'`. `(ctx) => Record<string, Command>` |
| `plugins` | ProseMirror plugins. `(ctx) => Plugin[]` |
| `nodeViews` | Your own drawing for nodes. `(ctx) => Record<string, NodeViewConstructor>` |
| `commands` | Named commands for `editor.commands`. `(ctx) => Record<string, (...args) => Command>` |

`ctx` is `{ schema, options }`: the schema built from every extension, and the editor's options.

## Other exports

| Export | What it is |
| --- | --- |
| `hatchKit()` | `[codeHighlight(), Blocks, RichRender, slashExtension()]` |
| `codeHighlight({ highlighter? })` | See [[Code highlighting]] |
| `Blocks`, `RichRender` | See [[Components, math and diagrams]] |
| `slashExtension(items?)`, `defaultSlashItems()`, `hideSlashItems(ids)` | See [[Slash menu]] |
| `coreExtensions` | The core set, for `replaceCore` |
| `KeyboardBar` | The format bar on top of a phone's keyboard. In the core set, shows only on touch screens |
| `markdownToPM`, `pmToMarkdown` | Markdown to a ProseMirror document and back, without an editor |
| `installEditorStyles()` | Put the stylesheet in the page from JavaScript |
| `countWords(doc)` | Words in a document |
