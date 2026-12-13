# Spreadsheets

Bring an Excel workbook, a CSV or a Google Sheet into the vault, so it lives next to your notes. Open Import notes from the + menu at the top of the sidebar (or Ctrl+K, Cmd+K on a Mac, then "Import"), then pick or drop the file, or paste the sheet's link. On a phone, Choose files opens Files.

## Import layouts

Pick how Hatch saves each imported sheet:

- **Collection** (the default up to 1,000 rows): each row becomes a note, named by the first column, with the other columns as its properties. A `.base` file shows them as a table you can sort, filter and edit, like any collection. Every file is plain Markdown that Obsidian opens too. Offered up to 5,000 rows, since every note is read each time the vault opens.
- **One note**: each sheet becomes one note that reads like the sheet. Offered up to 1,000 rows, where the editor stays quick. A plain sheet is one Markdown table. A sheet laid out like a page (a training plan, a budget, a schedule) keeps its shape (`sheetDoc.ts`):
  - A row with one cell is text: a heading when it's short, a paragraph otherwise, with `●` and `•` lines as a list.
  - A table starts at a row with several cells. Its header is as deep as the merged cells that start on that row, and a column named twice takes the name above it (`Set 1 Load`, `Set 2 Load`).
  - A first column that names groups of rows (Push, Pull, Legs) splits the table into one per group, under its name as a heading. A one-cell row between groups (a rest day) stays between them.
  - A line break inside a cell becomes a space, since a Markdown table cell holds one line.

  The dialog starts on One note for a sheet laid out like a page, and on Collection for a plain one.
- **CSV file** (the default past 1,000 rows): each sheet stays one `.csv` file, which opens in a grid. Fast at any size. A CSV or TSV too long for a collection comes in as the file it was, byte for byte, without its cells being read.

The dialog only offers the layouts that stay fast for the sheet's size. A workbook with several tabs makes one collection, table note or CSV file per tab. Hidden and empty tabs are left out.

## The grid

A `.csv` or `.tsv` file opens in a grid you can edit. Changes are saved back to the file.

- **Edit**: type in a cell, or copy, cut, paste and clear a selection. Right-click a row number or a column heading to add or delete rows and columns, or rename a column. Undo and redo work. Editing starts once the whole file is read.

- **Sort**: press a column's name. Up, then down, then the file's own order. Numbers come first, then text (case and accents don't count), then empty cells, which stay last going down too. Dates sort by date when they're written like `2026-12-03`.
- **Filter**: type in Filter rows to keep the rows with that text in any cell. Row numbers stay the file's own.

## Fast with massive sheets

- Files are read in a worker, off the page's thread, so the app never freezes while a workbook is read. They're handed over 4 MB at a time, since copying 75 MB in one go would hold the page for a frame or more.
- A CSV past 5,000 rows only fits the CSV layout, so on import its rows are counted, not read (`csvRowStarts`, about 0.1 s for a million rows), and the file is kept as it was.
- The grid keeps the file's own bytes plus where each row starts (4 bytes a row), and reads a row's cells only while it's on screen. A million rows use about 4 MB beside the file, instead of a string per cell.
- The first 256 KB is read on the page, so the first rows show straight away while the worker finds where the rest start. Column widths and the row-number column are set from those first rows, so nothing moves when the rest arrives.
- Only the rows and columns on screen are drawn. As you scroll, the grid reuses the same visible cells and swaps only their text.
- Sorting is a radix sort on the file's bytes, and filtering is one pass over them, both in the worker (which keeps a copy of the open file to do it). Typing on only looks in the rows that matched so far.
- Browsers stop drawing an element past about 17.9 million pixels (Firefox) or 33.5 million (Chromium, Safari). Past 125,000 rows the grid scrolls in a box of a fixed height (`tallScroll.ts`): the scrollbar covers more ground, and the wheel still moves one pixel for each pixel.
- Excel cells are read with plain string checks for the usual shapes (` t="s"`, `<v>…</v>`, one `<t>` run), and regular expressions only for the rest.
- A big file is written to the vault 4 MB at a time too, for the same reason.
- A collection's notes are written in one batch (`Vault.writeNew`): one index update and one event instead of one per note.

Measured on a production build in Chromium (December 2026), with no frame over 33 ms in any step:

| | Time |
| --- | --- |
| Import a 1,000,000-row, 77 MB CSV | 0.8 s to read, 0.85 s to write and open |
| Open it again from the vault | first rows in 0.2 s, every row in 0.65 s |
| Import a 2,000,000-row, 150 MB CSV | 1.3 s to read, 1.35 s to write and open |
| Import a 100,000-row .xlsx | 1.3 s to read |
| Sort 1,000,000 rows by a column | 0.1 to 0.4 s |
| Filter 1,000,000 rows | 0.01 to 0.3 s |
| Write 20,000 notes from a collection | 0.3 s |

A million rows use about 4 MB of memory beside the file. A fast scroll through them takes about 142 ms of script time over 240 frames. With the CPU slowed 6 times, 25 of 180 frames go over 20 ms, and a 400-column file still drops about half its frames. 1,500,000 rows sort and reach the last row in Firefox and WebKit too.

## Supported spreadsheet data and limits

When you import a spreadsheet, Hatch keeps these values and applies these limits:

- Numbers, TRUE and FALSE (as checkboxes), dates (`2026-12-03`), date and time (`2026-12-03T09:30`) and times of day. Elapsed times (`[h]:mm`) stay numbers.
- A date shown without a year (format `m-d` or `d-mmm`) comes in as the sheet shows it. Excel turns typed text like `1-2` or `6-8` into dates like that, so a rep range stays `6-8`.
- Formula results, as the spreadsheet last saved them.
- A column holding numbers and text both becomes text, so the property has one type across notes.
- Text that only looks like a number in a CSV (`00123`) stays text.
- A `Tags` column becomes note tags, split on commas.
- Column names become property names, without the characters YAML or collections can't read (`Due: date` becomes `Due date`).
- At most 1,000,000 rows and 500 columns per Excel sheet, or per CSV brought in as notes or a table. Anything past that is left out, and the dialog says so. A CSV kept as a CSV file has no limit.

Not read: formatting, colors, charts, comments, merged cells. Old `.xls`, `.ods` and Numbers files: save them as `.xlsx` first.

## Google Sheets without signing in

Hatch never signs in to Google. A link to a sheet shared as "Anyone with the link" (or published to the web) is downloaded straight from Google by your device, as `.xlsx`. Nothing goes through a Hatch server.

A private sheet can't be read that way. Either share it with the link, or choose File, Download, Microsoft Excel and drop the file in. Reading private sheets would need Hatch to ask for Google access to your Drive, which we left out on purpose.

It's a one-time copy: changes in Google later don't flow in. Import again to get a fresh copy.

## In the code

- `packages/import/src/sheets.ts`: the .xlsx reader (on the zip reader), CSV and TSV, Google links, and turning sheets into files.
- `packages/app/src/sheets/`: the worker (`sheetWorker.ts`), what it does (`protocol.ts`), the page's side (`reader.ts`) and the grid's file reading (`grid.ts`).
- `packages/app/src/components/Import.tsx`: the dialog (the layout choice and the link field). `components/CsvGrid.tsx`: the grid for .csv and .tsv files, with `sheets/painter.ts` (rows on screen) and `sheets/tallScroll.ts` (scrolling). Cells, sorting and filtering from bytes: `packages/import/src/csvBytes.ts` and `csvView.ts`.
- Samples: `fixtures/sample-sheets/Trail store.xlsx` (three tabs: products, 2,000 orders, a team list) for trying the import. The showcase vault (`HATCH_STARTER=showcase`) comes with `Trail store/Products.base`, `Data/Orders.csv` and a 250,000-row `Data/Trail sensor log.csv`, made when the vault is created (`sensorLog` in `packages/starter`).
- Tests: `packages/import/src/sheets.test.ts` with workbooks saved by openpyxl and LibreOffice in `packages/import/fixtures/`, `packages/app/src/sheets/grid.test.ts`, and `scripts/e2e-import.py` (a 100,000-row CSV through the grid).

