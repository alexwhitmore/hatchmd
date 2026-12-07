import { F, inFolder } from './shared.ts'

// Zettelkasten: quick notes become lasting, linked notes in your own words
export const ZETTELKASTEN: Record<string, string> = {
  'Start here.md': `# Start here

A Zettelkasten is a web of small notes, each one idea in your own words, linked to the notes it builds on.

${F}steps
step: Catch it
Jot a passing thought in **Fleeting**. Speed matters more than wording.

step: Read with a pen
For a book, talk or article, write a **Literature** note: what it says, in your words, and where it's from.

step: Make it last
Turn the ideas worth keeping into **Notes**: one idea each, a clear title that states it, and links to related notes.

step: Link and map
When a topic gets crowded, write a map note in **Maps** that walks through it.
${F}

Everything starts from [[Index]].

> [!tip] Titles that say something
> "Spacing beats cramming" is easier to link to than "Memory".

## Lasting notes

![[Lasting notes.base]]
`,
  'Index.md': `# Index

The way into everything. Each line is a map of one topic.

- [[Learning]]: how memory works, and how to study with it
- [[Writing well]]: notes about writing clearly
`,
  'Maps/Learning.md': `---
type: map
---
# Learning

Start with why memory fades, then what slows the fading.

1. [[Forgetting is fast at first]]
2. [[Spacing beats cramming]]
3. [[Recall beats rereading]]

Open questions: does any of this hold for skills, not just facts?
`,
  'Maps/Writing well.md': `---
type: map
---
# Writing well

1. [[Write the title as a claim]]
2. [[Recall beats rereading]], which works for drafts too: close the source and write what you remember
`,
  'Notes/Forgetting is fast at first.md': `---
id: "202612011015"
tags: [memory]
---
# Forgetting is fast at first

Most of what we learn slips away in the first day or two. After that, what's left fades slowly.

So the first review matters most. See [[Spacing beats cramming]].

Source: [[Notes on a talk about memory]]
`,
  'Notes/Spacing beats cramming.md': `---
id: "202612011040"
tags: [memory]
---
# Spacing beats cramming

The same hour of study, split into short sessions days apart, is remembered far longer than one long session.

Each review lands just as the memory starts to fade, which is why [[Forgetting is fast at first]] matters. Pairs well with [[Recall beats rereading]].
`,
  'Notes/Recall beats rereading.md': `---
id: "202612021120"
tags: [memory]
---
# Recall beats rereading

Closing the book and writing down what you remember does more than reading the page again. Rereading feels productive because it's familiar, not because it sticks.

Each act of recall is also a review, so it works best spaced out: see [[Spacing beats cramming]].
`,
  'Notes/Write the title as a claim.md': `---
id: "202612030900"
tags: [writing]
---
# Write the title as a claim

A note titled with a full statement can be linked mid sentence and still read well. It also forces you to decide what you think. [[Spacing beats cramming]] is an example: the title alone carries the idea.
`,
  'Literature/Notes on a talk about memory.md': `---
source: A talk on how memory works
kind: talk
read: 2026-11-30
---
# Notes on a talk about memory

- Memory fades quickly, then levels off.
- Reviews spread over days beat one long session.
- Testing yourself is a review, and a better one than rereading.

Ideas I kept: [[Forgetting is fast at first]], [[Spacing beats cramming]].
`,
  'Fleeting/Does this work for skills.md': `---
captured: 2026-12-04
---
# Does this work for skills?

Thought on the walk home: is spaced practice the same for guitar as for facts? Look into it.
`,
  'Lasting notes.base': `${inFolder('Notes')}formulas:
  links_out: file.links.length
  links_in: file.backlinks.length
properties:
  note.tags:
    displayName: Tags
  formula.links_out:
    displayName: Links out
  formula.links_in:
    displayName: Links in
views:
  - type: table
    name: All notes
    template: "{{template:Lasting note.md}}"
    order:
      - file.name
      - tags
      - formula.links_out
      - formula.links_in
    sort:
      - property: id
        direction: DESC
  - type: table
    name: Needs links
    template: "{{template:Lasting note.md}}"
    filters:
      and:
        - file.backlinks.length < 2
    order:
      - file.name
      - formula.links_in
`,
  '@templates/Lasting note.md': `---
id: "{{date:YYYYMMDDHHmm}}"
tags: []
---
# {{title}}

One idea, in your own words.

Related:
-

Source:
`,
  '@templates/Literature note.md': `---
source: ""
kind: book
read: {{date}}
---
# {{title}}

## What it says

-

## Ideas worth keeping

-
`,
}
