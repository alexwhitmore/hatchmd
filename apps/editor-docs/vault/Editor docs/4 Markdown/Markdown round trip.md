---
order: 1
---
# Markdown round trip

Open a note and save it without an edit, and you get the same bytes back. Edit one word, and one line changes.

```demo
src: "[[Editor docs/demos/roundtrip.html]]"
height: 680
title: Valid but messy Markdown, opened and returned
```

The note above mixes `*` and `_`, setext headings, four-space indents, `1)` lists, a reference link, an HTML comment and a definition list, which the editor doesn't know. It comes back as written. Change a word and only that line is marked.

## The guarantee

1. **Untouched blocks keep their bytes.** A block nobody edited is written back from the original text, not regenerated.
2. **Edited blocks keep what you didn't touch.** In a list where one item changed, the other items, their markers and their indents stay as they were. In a paragraph, the lines you didn't edit stay as written.
3. **Unknown syntax is kept.** Anything the editor doesn't read shows as its source text and is saved unchanged.
4. **The rest of the file is kept too:** frontmatter as written, line endings (LF or CRLF), and whether the file ends with a newline.

## Why it matters

- **Diffs stay small.** A one-word edit is a one-line diff, so review, blame and merge conflicts work the way they do for code.
- **Files stay yours.** Formatting done by hand, by another editor or by a formatter survives being opened.
- **Agents and people share files.** An agent can write a note, a person can fix a typo in it, and neither rewrites the other's work.

## What it writes for new text

New text uses one style, so a note written in the editor looks consistent:

| You type | It writes |
| --- | --- |
| A bullet | `- ` |
| A numbered item | `1. ` |
| Bold, italic | `**bold**`, `*italic*` |
| A heading | `# Heading` |
| A code block | ```` ``` ```` fences |
| A `*` or `[` meant as text | `\*`, `\[` |

## Tested

- Every note in Hatch's demo vault goes through the editor and must come back byte for byte.
- A fuzz test generates Markdown and checks that reading and writing it gives the same bytes, and that editing one paragraph leaves every other block as it was.
- The [[Benchmark]] opens 100 real READMEs: all 100 come back unchanged, and a one-word edit changes only its own line in all 93 that have a plain paragraph to edit.
