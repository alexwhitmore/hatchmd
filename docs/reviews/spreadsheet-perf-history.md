# Spreadsheet import speed, before and after

Build history for the numbers in [spreadsheets.md](../spreadsheets.md). The user guide gives only current numbers, since nobody used the earlier builds.

Production build in Chromium, December 2026:

| | Before | After |
| --- | --- | --- |
| Import a 1,000,000-row, 77 MB CSV: read | 3.3 s | 0.8 s |
| Same file: write and open | 1.9 s | 0.85 s |
| Import a 100,000-row .xlsx: read | 2.3 s | 1.3 s |
| Grid memory beside the file, 1,000,000 rows | about 100 MB | 4 MB |
| Write 20,000 notes (batch write, `Vault.writeNew`) | 58 s | 0.3 s |

Scrolling 1,000,000 rows in headless Chrome on a Mac, React rows against the painter (`painter.ts`):

| | React rows | Painter |
| --- | --- | --- |
| Fast scroll, 240 frames: script time | 348 ms | 142 ms |
| CPU slowed 6 times: frames over 20 ms, of 180 | 155 | 25 |
