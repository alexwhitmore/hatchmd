# Export

Turn the open note into a Word document or a PDF.

- Open the note's "…" menu and pick **Export as Word** or **Export as PDF**.
- Or run "Export note as Word" or "Export note as PDF" from the command palette.
- The file is named after the note.
- Properties (frontmatter) are left out.
- The note itself is never changed.

## Word export (.docx)

Exporting to Word creates a `.docx` file from the note's Markdown with this mapping:

- Headings become Word headings, so Word's outline and table of contents work.
- Bold, italic, strikethrough, inline code, highlights and web links are kept.
- Links to other notes become plain text.
- Lists are real Word lists, nested and numbered. A numbered list starts at the number you wrote.
- Tasks show a ☐ or ☑ box.
- Quotes get a line down the side. Callouts are a shaded box with the title in bold.
- Code blocks are monospace on light shading.
- Tables keep their header row and column alignment.
- Images from your vault are put inside the file and scaled to fit the page. A missing image is skipped.
- The look is plain on purpose: Calibri, 11 point, black text. Restyle it in Word.

Components become the plainest thing that says the same:

| Component | In Word |
| --- | --- |
| Chart | A table of its data with a caption |
| Progress bar | Text, like "Chapters written: 7 of 12" |
| Tabs | Each tab's name in bold, then what it holds |
| Button | A link |
| Form | Its title and a list of its fields |
| Table of contents | Left out. Word can make its own |

Math and diagrams are exported as their source text.

## PDF export

PDF export renders the open note as a light page sized to fit A4 and Letter:

- In a browser and on phones, Hatch opens the print dialog. Choose **Save as PDF** as the printer.
- In the desktop app, Hatch asks where to save and writes the PDF directly.
- Headings stay with the text under them. Tables, code blocks and images aren't split across pages when they fit on one.
- Charts, math and diagrams are drawn as they are on a published site. Every tab is shown, one under the other.
- Images from your vault are included. Hatch waits for them to load before printing.
- In the desktop app, a note that takes more than 30 seconds to turn into a PDF (a picture on a server that doesn't answer) opens the print dialog instead.

## In the code

- `packages/app/src/export/docx.ts` maps the Markdown tree to a document with the `docx` library. The library loads only when someone exports.
- `packages/app/src/export/pdf.ts` renders the note with the publish renderer into one HTML page with its own print styles.
- `packages/app/src/export/index.ts` reads images and collections from the vault and saves the result.
- On desktop, `htmlToPdf` in `apps/desktop/main/main.ts` prints the page in a hidden window. It gives up after 30 seconds and rejects, and the app falls back to the print dialog.
- Saving goes through `platform.saveFile` and `platform.savePdf` when the shell has them (desktop). Otherwise it's a browser download and the print dialog.
