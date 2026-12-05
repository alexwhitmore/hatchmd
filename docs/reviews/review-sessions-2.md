# Agent sessions review 2

Scope: following added rules, the optional check by the person's own Claude Code, and Settings, Privacy. Reviewer: a Fable 5.2 subagent, one round, read-only, against `origin/main...HEAD`.

## High

**1. The headless run blocked tools by name, and still loaded the person's setup**
`apps/desktop/main/claudeCheck.ts`. A list of tools to refuse misses tools the CLI adds later, and the person's MCP servers, hooks and skills still started. The quotes come from transcripts, so a quote could steer a run that had tools.

**2. Several checks could run at once, and the page waited for them**
`library.ts`. Every look started its own `claude -p`, and the window's call waited up to 3 minutes for the answer.

## Medium

**3. A reworded rule lost its follow-up.** Quotes were matched against the person's wording only.

**4. The check was saved as a Claude Code session**, which Hatch would then read back. The dialog also said "on your subscription", though Claude Code may use an API key.

**5. The crash report choice lived in two places** (the window's local settings and main's `hatch.json`), and turning it off waited for the next start.

**6. Switches didn't update after the system dialog** for the check and for how often Hatch looks.

## Low

**7.** A rule added in one repo hid the suggestion in every repo. The repo sent with a rule had no length limit.
**8.** On a timeout the process got SIGTERM only, and the sign-in error was guessed from stdout too.
**9.** No tests for the run's flags and start message, concurrent looks, reworded follow-ups or repo scope.
**10.** A docs sentence sat under the wrong bullet. The check switch was hand-made, with no description for screen readers. The check error wasn't announced. A rule Claude Code reworded didn't show Hatch's wording.

## Resolution

All in the two "fixes from peer review" commits.

1. Fixed. The run uses allow-nothing flags: `--tools ""`, `--strict-mcp-config`, `--setting-sources ""`, `--disable-slash-commands`, `--no-session-persistence`, one turn, its own system prompt, in an empty temporary folder. Hatch reads the start message and throws unless tools and MCP servers are both empty. Checked against Claude Code 2.1: the start message lists no tools, no MCP servers and no skills. Unit tests cover the flags and the start message.
2. Fixed. One look at a time (a second ask gets the same promise) and one check at a time. The look returns at once with `checking: true`, the check runs after it and tells the window when done. A checked suggestion keeps its answer at later looks and isn't sent again. Turning the check on checks what's shown.
3. Fixed. `TrackedRule.from` keeps Hatch's wording, and quotes match either one.
4. Fixed with `--no-session-persistence`. The copy says "with your Claude Code sign-in".
5. Fixed. On desktop main keeps the only copy. The preload asks for it once (`sendSync`, trusted sender only) and keeps it current when the switch changes. Reporters take `enabled`, asked before each report, so off stops reports at once in the window and in main.
6. Fixed. Both handlers call `changed()`.
7. Fixed. A rule hides a suggestion only in its repo, or everywhere when it has none. A repo over 1,000 characters is refused, not dropped.
8. Fixed. SIGKILL 5 s after SIGTERM, and stderr only for the sign-in message.
9. Fixed. `claudeCheck.test.ts` (desktop main tests now run with the unit tests), concurrency and reworded follow-ups in `library.test.ts`, the switch in `errors.test.ts`, and the browser suite checks the status line, Hatch's wording and the description.
10. Fixed. `SwitchRow` takes a class and links its description with `aria-describedby`, the status and error sit in `role="status"`, and a reworded rule shows "Hatch suggested: …".

Not changed: follow-ups are recomputed at each look, not on every read, the same as suggestions, so the page doesn't change under the person between looks.
