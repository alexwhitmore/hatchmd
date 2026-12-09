# Writing Hatch's docs

How to write a guide in this folder so people can skim it and agents can follow it. Most readers now reach the docs through an AI tool, so write for both.

Use sentence case, write to the reader as "you" and keep contractions like "don't". Skip em dashes, semicolons, exclamation marks, trailing ellipses and hype words ([design-rules.md](design-rules.md) has the interface version). For top-level guides in `docs/`, `pnpm lint` flags em dashes, blocks over 500 characters, headings that say nothing and phrases like `see above`.

## Pick one job per page

Every guide does one of four jobs. A guide that mixes two is where walls of text come from:

- **Get started**: one path to a first result, with no options and no detours. Example: [quickstart.md](quickstart.md).
- **Do a task**: steps for one goal, starting and ending where the reader is. Title it by the task: "Move a docs site to Hatch", not "Migration". Example: [migrate-docs.md](migrate-docs.md).
- **Look it up**: every option or field, in the same pattern each time, with a short example. Example: [components.md](components.md).
- **Understand it**: why Hatch works the way it does. Example: [architecture.md](architecture.md).

When a page needs another job, write a sentence and a link instead of the section. A "why" paragraph in the middle of steps goes in a guide that explains it.

## Open with the answer

The top of a page decides whether anyone reads on:

- The first sentence says what the page lets the reader do. Many readers stop there.
- Put the most common case first and the details after it.
- Don't restate the title in the first sentence. Say what the page lets the reader do, then move to the next fact.
- On a page about a feature, say when not to use it. Readers trust a page that names the trade-off.

## Paragraphs and lists

Short paragraphs get read, and a run of tiny ones reads as a list that lost its bullets:

- Put the point of each paragraph in its first sentence. Someone who reads only first sentences and headings should still get the gist.
- Write 2 to 4 sentences per paragraph. Five is the limit.
- A run of one-sentence paragraphs means the page needs a list or fewer sections.
- Turn three or more items into a list when each one needs its own clause or condition. Keep short choices ("a panel, menu or setting") in the sentence.
- Introduce each list with a sentence that ends in a colon.
- Fold detail most readers can skip into a callout: `> [!details]- Title` on the first line, then `> ` before each line of it.
- Start numbered steps with a verb ("Open", "Run", "Pick"). Keep the items in a list the same shape.
- Use bold for the button or menu item a step names (pick **Notes**) and for the short label that opens a list item. Never use it for emphasis.

## Expected results and examples

Readers wonder at every step whether it worked, so tell them:

- After a step that does something, say what appears: the panel that opens, the line the command prints.
- Name the likely mistake when there is one ("If the tree is empty, the folder you picked isn't the vault").
- Show the example first, then explain it. Code, a picture or a filled-in block beats a description of one.

## One name for each thing

Names are how readers and agents connect one page to the next:

- A thing has one name across all guides, and it is the name the app shows. Check [ui-map.md](ui-map.md) before naming a panel, menu or setting.
- Explain a term the first time a page uses it, even when another page explains it too. Readers arrive from search, not from page one.
- Use the words readers use. Package names are `@hatchmd/*`. Repo paths, function names and internal workspace names (`@hatch/*`) go in a last level-2 section headed exactly "In the code", which the docs site leaves out. A level-3 heading or any other spelling gets published.

## Sections that stand alone

Agents fetch a page's Markdown (`llms.txt`, the `.md` copies, `about_hatch`) and often use one section pulled out of the page. A section that only makes sense in place gives them a wrong answer:

- Name the thing again instead of "it" or "this feature", and link a section instead of `see above`.
- Give exact names and values: the setting as it's spelled, the menu path, the default, the limit. "Up to six links" helps an agent more than "a few links".
- Put an example next to each rule. Agents copy examples more reliably than they follow prose.
- Put every fact in text or code, never only in a picture. Agents don't see screenshots.
- Say plainly what Hatch doesn't do. An agent with no "no" to find will guess yes. [capabilities.md](capabilities.md) keeps these as `**No**` lines.

## Headings

A heading is a label people scan for, and agents use it to know what a section holds:

- Name the subject or the task ("Share a vault", "Sync limits"). Never use "Introduction", "Overview" or a question.
- Put the word people scan for near the start.
- Skip transitions like "Now that you've set up X". The heading does that job.

## Before you open a pull request

Read the page once more as someone who has never used Hatch, then check four things:

- `pnpm lint` passes.
- Any user-facing copy (sites, docs, posts, tweets) gets a prose review before it ships.
- Every panel, menu and setting name matches [ui-map.md](ui-map.md).
- A new guide has a line in [README.md](README.md) and a place in `docs/site/nav.json`.

## Sources

Steve Losh's [Teach, Don't Tell](https://stevelosh.com/blog/2013/09/teach-dont-tell/), Daniele Procida's [Diátaxis](https://diataxis.fr/), Jacob Kaplan-Moss's [Writing great documentation](https://jacobian.org/2009/nov/10/what-to-write/), the [GOV.UK writing guidelines](https://www.gov.uk/guidance/content-design/writing-for-gov-uk) and Google's [Technical Writing One](https://developers.google.com/tech-writing/one).

## In the code

`scripts/lint/docs.mjs` checks top-level guides in `docs/`:

- `docs/wall`: a paragraph or list item over 500 characters. Code blocks, front matter, tables, folded callouts, link addresses and the In the code section don't count. Text inside `steps`, `tabs`, `columns` and `preview` blocks does.
- `docs/heading`: a section heading that's a question, or a bare "Overview" or "Introduction".
- `docs/position`: `see above`, `described below` and the like.
- Prose review: `scripts/peer-review.py --prose diff` (or `KIND=prose`, `PROSE_MODEL`, default `gemini-4-carbon-high`) reviews changed Markdown, docs, UI strings and site copy. `scripts/ask.py prose` checks standalone text from stdin or files.
- Tests: `scripts/docs-site/writing.test.ts`.
