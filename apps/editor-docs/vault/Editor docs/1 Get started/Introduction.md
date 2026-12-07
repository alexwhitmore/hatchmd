---
order: 1
---
# Introduction

`@hatchmd/editor` is a rich text editor whose content is Markdown. You give it a Markdown string, people write in it like a notes app, and you get a Markdown string back.

```ts
const editor = createEditor({ mount, content: '# Hello\n' })
editor.getMarkdown() // '# Hello\n'
```

## What makes it different

- **Markdown in, the same Markdown out.** Blocks nobody changed come back byte for byte, and in a block someone edits, the lines and markers they didn't touch stay as written. See [[Markdown round trip]].
- **The interface is included.** Toolbar, `/` menu, block handles, table tools and its stylesheet. You can still build your own on top of the commands.
- **Obsidian's syntax.** `[[links]]`, `![[embeds]]`, `> [!note]` callouts, `==highlights==`, math and Mermaid diagrams, next to CommonMark and GitHub Flavored Markdown.
- **No JSON step.** There's no document format to store or migrate. Save the string in a `.md` file or a `text` column.

## When to pick something else

- You store rich text as JSON or HTML, not Markdown. Tiptap and Lexical are built for that.
- You need a headless editor with no interface at all. The editor ships its toolbar and menus, and leaving out the stylesheet leaves them unstyled, not gone.
- You open very large documents and care most about the first paint. Lexical opens a 500 KB document faster. See [[Benchmark]].

## Where to go next

```cards
cols: 2
items:
  - title: Install
    text: Pick React, the HTML tag or plain JavaScript.
    link: "[[Install]]"
  - title: Examples
    text: Live editors with their code.
    link: "[[Playground]]"
  - title: Extensions
    text: What's in the core set and what you add.
    link: "[[Editor docs/3 Extensions/Overview|Extensions]]"
  - title: API reference
    text: Every option, method and attribute.
    link: "[[createEditor]]"
```
