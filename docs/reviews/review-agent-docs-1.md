# Review: agent-facing text, 1

What the agent guides and skills said, what code and checks could say instead, and a blinded eval of what's left. December 2026.

## Inventory before (commit 73bf9a0)

| Text | Files | Bytes |
|---|---|---|
| Root `AGENTS.md` | 1 | 36,968 |
| Package and app `AGENTS.md` | 33 | 23,770 |
| Hatch's own skills (`hatch-design-system`, `hatch-plugin`, `hatch-peer-review`) | 3 | 14,191 |
| General skills from elsewhere, each with a Hatch section on top | 12 skills, 87 files | 357,000 |
| Agent-facing docs (`docs/ui-map.md`, `design-rules.md`, `architecture.md`, `development.md`) | 4 | 50,181 |
| `CLAUDE.md` (points at `AGENTS.md`) | 1 | 70 |
| Cursor rules | 0 | 0 |

Vault guides for agents using the product (`fixtures/`, `examples/plugins/`) are product content and stayed out of scope.

## Claims, by class

| Section | Restates code, lint or tests (deleted) | Mechanically enforceable (now a check) | Judgment (kept if short) |
|---|---|---|---|
| Commands | Hook behavior, script usage, what each budget suite does | | Run affected while building, test a build not the dev server |
| Find it fast map | 4 fragments that repeated lint or test messages | Paths and suite names must exist (`docs/stale-ref`) | The map itself |
| Where things live | Package descriptions the package guides give | No write-ups at the root (`docs/root-files`), guides listed (`docs/index`) | One way through `text`, `toc`, `search`, `content`; photos through `stripLocation` |
| Server conventions | What lint and `policies.test.ts` already refuse | `clientIp` (`hatch/client-ip`) | The helper to reach for, one line each |
| Traps | | Lines starting with `(` or `[` (`no-unexpected-multiline`) | The other seven |
| Writing style | | No em dashes (`docs/em-dash`) | No semicolons, plain words |
| React effects, Lint | What `hatch/effect-*`, the baseline and knip already say | | Never grow the baseline |
| Package guides | "Read the root first" ×33, suite lists `affected.py` works out, obvious test commands | No third-party imports in `api`, `errors`, `import`, `markdown` (`hatch/no-dependencies`), floating UI through `visibleViewport` (`hatch/visible-viewport`) | Format promises, writes through `Vault.write`, Obsidian compatibility |

Shipped in #294 (the checks) and #296 (the deletions). The new `docs/stale-ref` check caught a real stale path within minutes of merging.

## Ablation eval

Plan, tasks and prune rule were committed before any run: `bench/agent-eval/ablation/PREREG.md`.

- A: everything (21 KB root, 35 package guides, 15 skills). B: Hatch's own text only (no general skills). C: a 1 KB root guide, no package guides, no skills.
- Tasks: `server-clear-votes` (an owner-only API route) and `stats-csv` (a download button in Settings), each with hidden probe tests plus a stress test.
- Claude Haiku, 3 runs per cell, each in its own worktree with an empty HOME. Fable 5.2 judged the blinded diffs. Score = 0.6 probe + 0.4 judge.

| | server-clear-votes | stats-csv | Overall | Cost |
|---|---|---|---|---|
| A, full | 92.0 | 92.8 | 92.4 | $0.67 |
| B, Hatch's own | 94.0 | 93.6 | 93.8 | $0.34 |
| C, minimal | 94.0 | 92.0 | 93.0 | $0.20 |

17 of 18 runs passed every probe. One A run on `stats-csv` timed out after 25 minutes. Judge scores ran 75 to 88 in every condition.

What the runs opened:

- Every run read the root `AGENTS.md`.
- Server runs in A and B read `apps/server/AGENTS.md`. App runs read `packages/app/AGENTS.md` in 3 of 6, and `docs/design-rules.md` in all 3 C runs (the minimal guide doesn't summarize it, so they looked).
- No run invoked any of the repo's skills. The 15 in A and the 3 in B were only listed in the system prompt.
- No skill, CLAUDE.md or memory from the machine reached the runs (empty HOME, and the same 19 built-in skills in every condition).

Result under the rule: A doesn't beat B (−1.4), and B doesn't beat C (+0.8), so both larger sets fail.

## Recurring problems the judge named

Counted from the judge's "worst problem" for each run, so these are lower bounds.

- The CSV file name took its day count from the data's length, not the range picked: 4 of 9 `stats-csv` runs (A 1, B 1, C 2).
- A text-only button in a one-off wrapper class: 5 of 9 (A 2, B 2, C 1).
- Server tests that skip the signed-out caller: 3 of 9 (one per condition). `policies.test.ts` already calls every owned route signed out, so a route can't ship without the check even when its own test forgets.
- Server routes that also cleared votes on merged items, beyond the request: most of the rest, in every condition. That's a gap in the task's wording, not in the guides.

None of these leaned toward a condition, so none called for new prose. The first two are about this task's code, not a rule the repo could check.

## Resolution

Deleted under the pre-registered rule:

- The 10 general skills whose areas the tasks touched: `animation-performance`, `better-accessibility`, `break-ui`, `emil-design-eng`, `fix-layout-shift`, `learn-taste`, `mobile-native`, `react-composition`, `react-performance`, `remove-animations` (about 290 KB). Their MIT notice moved beside the one script ported from them (`scripts/layout-shift.LICENSE`).
- From the root `AGENTS.md`, the sections for what the tasks tested: Commands and Rules become the minimal guide's versions, and Server conventions, React effects, Interface design and Lint go. 21 KB to 15 KB.
- `packages/app/AGENTS.md`, `packages/api/AGENTS.md`, and the rules part of `apps/server/AGENTS.md`.

Kept as untested (no task touched their area): `electron-security`, `systematic-debugging`, `hatch-plugin`, `hatch-peer-review`, `hatch-design-system`, the "Find it fast" map (an earlier eval showed `docs/ui-map.md` took Haiku from 1 of 3 to 3 of 3 on find-by-description), Where things live, the traps, the public form recipe in `apps/server/AGENTS.md`, and every other package guide.

Still open:

- Both tasks sat near the ceiling: lint and tests now teach most of what the guides used to. A harder task per area (editor, plugins, desktop) would test the untested text.
- `CLAUDE.md` only links `AGENTS.md`. Every run opened it anyway, so the link is enough for now.
