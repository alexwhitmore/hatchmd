# @hatch/blocks

Markdown components: fenced blocks like chart, progress, tabs and form, with checking, autocomplete and HTML.

## Rules

- `defs.ts` is the source of truth for every component's fields. The checker, autocomplete, HTML and the AI guide all read it.
- Runs on the server too (publishing): no DOM at import time.
- Custom components stay declarative. They never run code.
