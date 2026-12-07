// The notes the demos open with.

export const PLAYGROUND = `# Launch checklist

Everything here is **Markdown**. Edit any line and watch the source below: only the lines you touch change.

- [x] Write the announcement
- [ ] Record the demo video
- [ ] Ship it

> [!tip] Try the menus
> Select some text for the toolbar, or type \`/\` on an empty line for blocks.

\`\`\`ts
const editor = createEditor({ mount, content, extensions: hatchKit() })
editor.getMarkdown() // the same text, back
\`\`\`

The area of a circle is $A = \\pi r^2$.
`

/** Valid Markdown written the way people really write it: mixed markers, odd spacing, syntax an editor might not know */
export const MESSY = `Release notes
=============

Some *emphasis* and some _emphasis_, __strong__ and **strong**.

* a star bullet
* another one
    * indented four spaces

1) a parenthesis list
2) second item

A [reference link][docs] and an autolink <https://example.com>.

<!-- a comment someone left for later -->

Term
: a definition list, which this editor doesn't know

***

[docs]: https://example.com/docs "The docs"
`
