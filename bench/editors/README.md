# Editor bench

Hatch's editor next to Tiptap and Lexical, each set up the way its own docs show, on the same Markdown files in the same browser. The latest numbers are in [RESULTS.md](RESULTS.md), and every raw value is in [results.json](results.json).

## Run it

```bash
pnpm install                 # at the repo root: the corpus comes from its node_modules
cd bench/editors
npm ci
node run.mjs --rounds 5      # about 6 minutes
```

`--no-build` reuses `packages/editor/dist`, and `--build-only` stops after the size step. Tiptap and Lexical are pinned in `package.json` and `package-lock.json`.

## What it measures

- **Size.** Each editor is bundled into one page with esbuild (minified, ES2022, code splitting) and the bench counts what the page loads before it shows the editor: the entry, every chunk it imports up front, and its CSS, gzipped at level 9. Chunks loaded later (KaTeX, Mermaid, the video player) are left out for every editor.
- **Fidelity.** 100 real READMEs (2 to 60 KB, every 4th one by name from the packages this repo installs, so the set is pinned by `pnpm-lock.yaml`). Each file is opened and saved without an edit, then opened again and given a one-word edit in its first plain paragraph. The bench diffs the output with the input by line. A file that comes back unchanged counts as clean.
- **Speed.** One document of about 500 KB, built by joining the corpus. Open time runs from mount until the text shows. The page then settles (1.5 s and an idle callback) before typing, so deferred work after open isn't counted as typing. Per key is the main-thread task time Chrome reports (CDP `TaskDuration`) over 30 typed characters, divided by 30. The heap is `JSHeapUsedSize` after a forced GC.

Every run alternates the editors in each round and reports medians.

## Read the results fairly

- **Tiptap and Lexical ship no CSS.** A real app adds its own, so their CSS rows say "bring your own". Hatch's stylesheet is counted because `@hatchmd/editor/style.css` is what you'd import.
- **They do less on open.** Lexical's default Markdown transformers don't read images or tables, which Hatch's core shows. None of the three colors code in this setup (Hatch's `codeHighlight()` adds 3 to 5 KB gzip, depending on the bundle). That is part of why Lexical opens faster and uses less memory.
- **A one-word edit is counted only when the editor kept the paragraph**, which is why the counts differ by an editor or two.
- **Per-key times move between runs** on a shared machine (Hatch went from 64 to 84 ms between two runs on the same commit, and Lexical from 70 to 84). Compare editors within one run, not across runs.
- Hatch is measured as built from this repo. The other two come from npm.

If you find something unfair in the setup, open an issue or a pull request: the bench is meant to be checked.
