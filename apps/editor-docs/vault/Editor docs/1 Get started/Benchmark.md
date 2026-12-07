---
order: 6
description: The editor next to Tiptap and Lexical on size, Markdown fidelity, open time, typing and memory, including where Lexical wins.
---
# Benchmark

Each editor is set up the way its own docs show, and run on the same Markdown files in the same browser.

<!-- results -->

<!-- machine -->

## What it shows

- **Fidelity is the big gap.** Opening a README and saving it changes a median of 30 lines in Tiptap and 22 in Lexical. Hatch changes none. A one-word edit changes one line in Hatch, and rewrites a median of 22 to 30 other lines in the other two.
- **Size is about the same as Tiptap.** Hatch's JavaScript is a little smaller, and it ships 16 KB of CSS where the others ship none. Lexical is the largest of the three.
- **Lexical opens large documents faster.** On a 500 KB document, Lexical shows text in about two thirds of Hatch's time. Hatch is about four times faster than Tiptap there.
- **Typing is close.** Hatch did the least work per key in this run, but per-key times move between runs, so treat the three as close.
- **Memory is level with Lexical** and below Tiptap.

## Read it fairly

- **Tiptap and Lexical ship no CSS.** A real app adds its own, so their CSS row says none. Hatch's stylesheet is counted because it's what you import.
- **They do less on open.** Lexical's default Markdown transformers don't read images or tables, which Hatch's core shows. None of the three colors code in this setup. That is part of why Lexical opens faster.
- **Per-key times move between runs** on a shared machine by 10 to 20 ms. Compare editors within one run, not across runs.
- A one-word edit is counted only when the editor kept the paragraph, which is why the counts differ by a file or two.
- Hatch is measured as built from the repo. The other two come from npm, at the versions under the table.

> [!details]- How it's measured
> - **Size.** Each editor is bundled into one page with esbuild (minified, ES2022, code splitting). The count is what the page loads before it shows the editor, gzipped at level 9. Chunks loaded later, like KaTeX and Mermaid, are left out for every editor.
> - **Fidelity.** 100 real READMEs, 2 to 60 KB each, from packages the repo installs. Each is opened and saved without an edit, then opened again and given a one-word edit in its first plain paragraph. The output is diffed with the input by line.
> - **Speed.** One document of about 500 KB, joined from the same READMEs. Open time runs from mount until the text shows. Per key is the main-thread task time Chrome reports over 30 typed characters. The heap is measured after a forced garbage collection.
> - Each run alternates the editors in every round and reports medians of 5.


## Run it yourself

The bench is in the repo, with every raw value in `results.json`:

```sh
git clone https://github.com/alexwhitmore/hatchmd
cd hatchmd && pnpm install
cd bench/editors && npm ci
node run.mjs --rounds 5
```

If something in the setup is unfair to Tiptap or Lexical, [open an issue](https://github.com/alexwhitmore/hatchmd/issues). The bench is meant to be checked.
