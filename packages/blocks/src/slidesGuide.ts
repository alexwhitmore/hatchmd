/**
 * How to write a note that presents well as slides, for assistants that
 * write notes (the MCP server and the chat). Kept in step with docs/slides.md and the
 * slide styles in @hatch/publish.
 */
export const SLIDES_GUIDE = `# Writing slides in Hatch

A note becomes a deck with \`slides: true\` in its properties (frontmatter). It is still a plain note: it can be presented in Hatch, published as a deck page, and exported to PowerPoint or PDF.

## The format

- A line with only \`---\` starts a new slide. The frontmatter's own \`---\` fences don't count.
- A paragraph starting with \`Note:\` (or \`Notes:\`) and everything after it on that slide are speaker notes. They never show on the slide and are never published.
- Slides with nothing to show are skipped.

\`\`\`markdown
---
slides: true
---
# Trailhead

Plan a hike in five minutes, not fifty

Note: Open with the story about the closed trail.

---

## The problem

- Trail info lives in ten tabs
- Half of it is out of date
- Planning takes most of an evening

![[Trail map.png]]
\`\`\`

## Layouts (picked from what a slide holds, never written)

- Title: a slide that is only a heading and at most a line or two under it. Use \`#\` for the first and last slide, \`##\` for the rest.
- Split: words (paragraphs, a list or a quote) plus exactly one picture. The words go left, the picture right.
- Quote: a slide that is only a \`>\` quote, optionally followed by one line saying who said it.
- Content: everything else, top to bottom.

## Pacing: what fits on one slide

- One idea per slide. Start each slide with a \`##\` heading that states it.
- 3 to 6 bullets, or about 40 to 60 words. Each bullet one line, under about 12 words.
- One chart, table (up to about 6 rows and 4 columns), code block (up to about 12 lines), diagram or picture per slide.
- Text shrinks to fit, but only to about half size. If a slide needs more, split it with another \`---\` rather than squeezing it.
- Move the detail, numbers behind a claim and what to say aloud into \`Note:\` speaker notes.

## Making it look good

- Open with a title slide, close with one (\`# Thank you\`, \`# Questions\`).
- Mix layouts: a quote slide or a big single number every few slides breaks up lists.
- Charts, progress bars, callouts (\`> [!tip] Title\`), tables, code, mermaid diagrams and math all work on slides. Call the components tool for exact chart and progress syntax.
- Pictures: \`![[file.png]]\` for vault images. One per slide, beside a few bullets, gives the split layout.
- Bold the one phrase that matters on a slide, not more.

## Turning a page into slides

1. Keep the page. Create a new note (or ask first before converting the page itself), with \`slides: true\`.
2. Make the page title the title slide, with its one-line point under it.
3. Each section becomes one slide or a few. Its heading becomes the slide heading. Paragraphs become 3 to 5 short bullets. The full sentences go in \`Note:\` lines.
4. Turn numbers into a chart or a table, and a key sentence into a quote slide.
5. End with a short summary slide and a closing title slide.
`
