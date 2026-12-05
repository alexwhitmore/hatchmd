# @hatchmd/import

Bring notes into a Hatch vault from Notion, Evernote, Apple Notes and OneNote (HTML), Markdown folders, docs sites from Mintlify, Fumadocs and Docusaurus (`docs.ts`, see `docs/docs-sites.md`), and spreadsheets: Excel .xlsx, CSV, TSV and Google Sheets links (`sheets.ts`, see `docs/spreadsheets.md`). Own HTML parser and zip reader, no dependencies.

```sh
npm install @hatchmd/import
```

## Entry points

- `@hatchmd/import`: `LAYOUT_ROWS`, `SheetError`, `csvField`, `csvLine`, `csvRowStarts`, `csvSeparator`, `detect`, `editRow`, `expand`, `fetchGoogleSheet`, and 29 more
- `@hatchmd/import/zip`: `ZipLimitError`, `isZip`, `readZip`, `writeZip`

Part of [Hatch](https://github.com/alexwhitmore/hatchmd), the notes app your agents share. Types are included. MIT license.
