# Review: Send to AI, round 1

Reviewer: Fable 5.2 (a subagent with fresh context), 2026-12-05, on the Send to AI branch, which then also had a docs tool (`hatch_help`), dropped before merge because another thread built the same thing (`about_hatch`). Nothing high.

## Findings

1. Medium. `open-app` checked only the first `cwd`, let unknown parameters through and opened the raw string. Fixed: `safeAppLink` takes only each link's known parameters, refuses repeats, checks the folder against the open vaults and rebuilds the link from its parsed parts.
2. Medium. A long selection could push out the person's ask and the "don't change the note" line. Fixed: the note is cut first, then the selection. The ask and that line always go.
3. Medium. A cut could split an emoji, and `encodeURIComponent` then threw, so the click did nothing. Fixed: cuts never end on half a surrogate pair, and a failure says so.
4. Medium. Limits counted characters before encoding, so a note in Cyrillic made a link the desktop app refused. Fixed: each assistant has `maxLink`, counted encoded.
5. Medium. On the web the tab and the copy ran after awaits, which browsers block. Fixed: the open note's Markdown comes straight from the editor, so both run in the click, and a blocked tab says so.
6. Low. Front matter stripping could eat a note that starts with a rule. Fixed: only a block of keys, list items and blank lines is taken off.
7. Low. An older desktop shell without `openApp` would list app assistants that can't open. Fixed: they are hidden there.
8. Low. "capabilities" didn't count as a broad question in `hatch_help`. Dropped with the tool.
9. Low. `hatch_help` refused questions over 500 characters. Dropped with the tool.
10. Low. `open-app` has no rate limit. Not done: it opens only four known apps with a prompt that waits for the person, so repeating it does no harm beyond windows.

## Resolution

Findings 1 to 7 fixed, 8 and 9 went with the dropped tool, 10 left on purpose. Tests in `packages/ai/src/sendTo.test.ts` cover 1 to 4 and 6.
