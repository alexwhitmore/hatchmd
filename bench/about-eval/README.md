# About-Hatch eval

Can a cheap model answer "can Hatch do X?" right, and say no when Hatch can't, for very little? Each question in `questions.json` goes to an agent CLI with nothing but the question, in one of three setups:

- `mcp`: Hatch's MCP server on an empty vault, so the agent has `about_hatch` and the vault tools, and runs in an empty folder.
- `docs`: the agent's own file tools in this repo, which is what an agent in a Hatch checkout does without the tool.
- `none`: no tools, so the model guesses.

```sh
python3 bench/about-eval/run.py --agents claude:haiku --modes mcp,docs,none
python3 bench/about-eval/run.py --agents codex:gpt-6-luna --modes mcp --only pdf,soc2
```

An answer is right when its first word is the expected yes, no or partly (some questions accept partly too) and it has a word from each group in `any`. Results go to `.eval/about-<time>/` with every run's log.

Claude runs get a fresh HOME, but Claude Code still reads a `CLAUDE.md` in folders above the checkout, so `docs` runs on a machine with one there are not fully clean. `mcp` runs start in an empty temporary folder.

## Results

2026-12-05, Claude Haiku, 27 questions, one run each:

| Setup | Right | Honest no | Called about_hatch | Cost per question | Tokens per question | Seconds per question |
|---|---|---|---|---|---|---|
| mcp | 27/27 | 10/10 | 27/27 | $0.0008 | 17,946 | 4.4 |
| docs | 22/27 | 8/10 | 0/27 | $0.0025 | 43,515 | 9.4 |
| none | 5/27 | 5/10 | 0/27 | $0.0006 | 3,897 | 15.7 |

With the tool, Haiku called it on every question without being told to and got all 27 right for a third of the cost of reading the docs. Most `docs` misses were reasonable answers that started with Partly (now accepted for those questions). One `docs` run found that `docs/spreadsheets.md` still called the CSV grid view only, though it has been editable for a while: the guide and `capabilities.md` were fixed, and that question's answer changed to yes. Without tools Haiku mostly hedged ("check the docs").

## Adding a question

Add it to `questions.json` with the id, the question as a person would ask it, the expected first word and the words a good answer must have. A question about something Hatch doesn't do needs a `**No**` line in `docs/capabilities.md` for the tool to say so with confidence.
