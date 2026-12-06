# @hatch/about

What Hatch can and can't do, for AI tools. `aboutHatch(question)` answers from `docs/capabilities.md`: no question gives the list of areas (about 3 KB), a question gives the two or three areas that match, with their guides.

## Rules

- `docs/capabilities.md` is the source. Edit it, then run `npx tsx scripts/build-about.ts`, which writes `src/capabilities.gen.ts` and `apps/web/public/capabilities.md`. `about.test.ts` fails while either is out of date.
- Each area has a summary line, a `Words:` line (what people might call it, for search), a `Guides:` line and bullets. A bullet that starts with `**No**` is something Hatch doesn't do. Say no plainly: an honest "no" is worth as much as a "yes".
- When a feature ships or goes away, change its line in the same pull request. The test checks the guide list, the built-in components, the feature switches and the plan prices against the code.

## Check it

- `npx vitest run packages/about`
- `python3 bench/about-eval/run.py` asks cheap models real questions through the MCP server (see its README).
