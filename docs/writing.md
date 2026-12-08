# Writing Hatch's docs

How to write a guide in this folder, for people and agents. The interface rules (sentence case, no em dashes, semicolons, ellipses or marketing words, speak to the reader) are in [design-rules.md](design-rules.md) and apply here too. This page adds what a guide needs on top of them.

## Pick one job per page

Every guide does one of four jobs. A guide that mixes two is where walls of text come from:

- **Get started**: one path to a first result, with no options and no detours. Example: [quickstart.md](quickstart.md).
- **Do a task**: steps for one goal, starting and ending where the reader is. Example: [migrate-docs.md](migrate-docs.md).
- **Look it up**: every option or field, in the same pattern each time, with a short example. Example: [components.md](components.md).
- **Understand it**: why Hatch works the way it does. Example: [architecture.md](architecture.md).

When a page needs another job, write a sentence and a link instead of the section. A "why" paragraph in the middle of steps goes in a guide that explains it.

## Open with the answer

- The first sentence says what the page lets the reader do. Many readers stop there.
- Put the most common case first and the details after it.
- Don't repeat the page's summary in its first paragraph.
- On a page about a feature, say when not to use it. Readers trust a page that names the trade-off.

## Keep paragraphs short, not choppy

- Write 2 to 4 sentences per paragraph. Five is the limit.
- A run of one-sentence paragraphs means the page needs a list or fewer sections.
- A sentence with "or" or a series of three or more things is usually a list.
- Introduce each list with a sentence that ends in a colon.
- Start numbered steps with a verb ("Open", "Run", "Pick"). Keep the items in a list the same shape.

## Show what the reader should see

- After a step that does something, say what appears: the panel that opens, the line the command prints. Readers worry at every step whether it worked.
- Name the likely mistake when there is one ("If the tree is empty, the folder you picked isn't the vault").
- Show the example first, then explain it. Code, a picture or a filled-in block beats a description of one.

## Use one name for each thing

- A thing has one name across all guides, and it is the name the app shows. Check [ui-map.md](ui-map.md) before naming a panel, menu or setting.
- Explain a term the first time a page uses it, even when another page explains it too. Readers arrive from search, not from page one.
- Use the words readers use. Package names are `@hatchmd/*`. Repo paths, function names and internal workspace names (`@hatch/*`) go in the "In the code" section at the end of the guide, never in the body.

## Write headings people can scan

- Headings say what the section lets you do or know ("Share a vault", "What syncs"). Never use "Introduction", "Overview" or a question.
- Put the key word first. The page should still make sense with the headings removed.
- Skip transitions like "Now that you've set up X". The heading does that job.

## Edit as a separate pass

Write the whole draft first, then edit it later as its own pass. Read it slowly, out loud if you can. Two passes find most of the problems. Then cut anything the reader doesn't need to get the job done.

## Where this comes from

Distilled from Steve Losh's "Teach, Don't Tell", [Diátaxis](https://diataxis.fr/), Jacob Kaplan-Moss's "Writing great documentation", the GOV.UK writing guidelines and Google's Technical Writing One. Where they disagree, Hatch keeps contractions like "don't" (GOV.UK avoids negative ones) and allows bold only for the lead word of a list item.
