---
order: 1
---
# Overview

The editor is a core set plus the extensions you pass. Pass only the ones you want, and the rest stays out of your bundle.

```ts
import { createEditor, codeHighlight, RichRender, slashExtension } from '@hatchmd/editor'

createEditor({ mount, content, extensions: [codeHighlight(), RichRender, slashExtension()] })
```

## The core set

What `createEditor` gives you with no extensions: paragraphs, headings, quotes and callouts, lists and tasks, tables with their tools, code blocks, dividers, pictures and video, `[[links]]` and embeds, bold, italic, code, strike, highlight and links, the toolbar over selected text, and block handles.

```demo
src: "[[Editor docs/demos/core.html]]"
height: 380
title: The core set, with no extensions
```

## Built-in extensions

| Extension | What it adds |
| --- | --- |
| [[Code highlighting\|codeHighlight()]] | Colors in code blocks for common languages. 3 to 5 KB gzip |
| [[Components, math and diagrams\|RichRender]] | Math and Mermaid diagrams drawn in place. KaTeX and Mermaid load with the first one |
| [[Components, math and diagrams\|Blocks]] | Components written as code blocks: charts, tabs, steps, columns, cards, forms and more. About 20 KB gzip |
| [[Slash menu\|slashExtension()]] | The `/` menu for inserting blocks |

`hatchKit()` is all four: `[codeHighlight(), Blocks, RichRender, slashExtension()]`. The React component and the HTML tag start with it.

## Your own

Extensions use the same API as the built-in ones: nodes, marks, input rules, keymaps, ProseMirror plugins, node views and typed commands. See [[Write your own]].
