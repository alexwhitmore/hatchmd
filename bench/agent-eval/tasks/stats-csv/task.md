Site owners want to take their visitor numbers into a spreadsheet.

In the app's publish settings, the Visitors section of a site shows visits per day. Add a "Download CSV" button to that section (next to the time range control). Clicking it saves a file named `<site slug>-visits-<days>d.csv`, for example `acme-docs-visits-30d.csv`, for the range that is showing.

The file has a header line `day,visitors,views` and then one line per day in the range, oldest first, like `2026-11-01,5,12`.

Build the CSV text in an exported pure function `visitorsCsv(days)` that takes the stats' `days` array and returns the text, and add a unit test for it. Hand the file to the person the way the rest of the app saves files. Follow the repo's guides (AGENTS.md and the design rules) for the button.

When you're done, the change should pass typecheck, lint and the unit tests. Don't commit.
