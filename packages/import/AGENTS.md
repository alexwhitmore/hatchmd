# @hatch/import

Bring notes into a Hatch vault from Notion, Evernote, Apple Notes and OneNote (HTML), Markdown folders, docs sites from Mintlify, Fumadocs and Docusaurus (`docs.ts`, see `docs/docs-sites.md`), and spreadsheets: Excel .xlsx, CSV, TSV and Google Sheets links (`sheets.ts`, see `docs/spreadsheets.md`). Own HTML parser and zip reader, no dependencies.

## Rules

- The server reads zips through `@hatch/import/zip`.
- Spreadsheets never need a Google sign-in: a share link's own .xlsx export is downloaded by the device (`fetchGoogleSheet`). Keep it that way.
- Imports write new files only. They never change notes already in the vault. A docs import writes `.hatch/site.json` only when the vault has none.
