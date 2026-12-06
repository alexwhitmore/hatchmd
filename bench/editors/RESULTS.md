# Results

2026-12-06. Intel(R) Xeon(R) Processor @ 2.30GHz, Linux 6.18.44-fc-v1252, Chromium 158.0.8127.88, Node v22.23.5. Medians of 5 alternating runs. Versions: @hatchmd/editor local (3162451), @tiptap/core 3.35.1, @tiptap/markdown 3.35.1, lexical 0.54.0, @lexical/markdown 0.54.0.

| | hatch | tiptap | lexical |
|---|---|---|---|
| JS, gzip | 160.3 KB | 160.1 KB | 196.6 KB |
| CSS, gzip | 16.2 KB | none (bring your own) | none (bring your own) |
| Files that come back byte for byte when only opened (of 100) | 100 | 0 | 1 |
| Lines changed by only opening, median per file | 0 | 30 | 22 |
| Files where a one-word edit changes only that line | 93 of 93 | 0 of 93 | 1 of 91 |
| Other lines a one-word edit rewrites, median | 0 | 30 | 22 |
| Open the 504.6 KB document | 847 ms | 2594 ms | 464 ms |
| Main-thread work per key in it | 83.6 ms | 103.7 ms | 83.6 ms |
| JS heap with it open, after GC | 13.8 MB | 14.8 MB | 10.6 MB |
