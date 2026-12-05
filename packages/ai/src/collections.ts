/** What the chat is told about collections: the .base format, and how they sit next to a note's pages */
export const COLLECTIONS_GUIDE = `# Collections

A collection shows a set of notes as a table, board, calendar, cards, list or chart. Each note is a row. Its columns are the note's properties (the YAML front matter at its top) and file facts like file.name.

## Where a collection lives

- Its own file, ending in .base: it shows in the sidebar like a note. Make one with propose_note and a path ending in .base.
- Inside a note, as a fenced code block with the language base. It draws in place. Add one with propose_edit.

Both hold the same YAML.

## Pages and collections

A note's pages live in the folder named after it, next to it: the pages of "Projects/Garden.md" are the notes in "Projects/Garden/". To show a note's pages as a collection, put "Projects/Garden/Garden beds.base" (or a base block in Garden.md) with the filter file.inFolder("Projects/Garden"). Always add file.ext == "md" so the collection never lists itself.

## The YAML

\`\`\`yaml
filters:                 # which notes are rows. and / or / not, each a list
  and:
    - file.inFolder("Projects/Garden")
    - file.ext == "md"
formulas:                # optional: computed columns, used as formula.<name>
  days_left: if(due, (date(due) - today()).days, "")
properties:              # optional: column names people see
  note.due:
    displayName: Due
  formula.days_left:
    displayName: Days left
views:                   # at least one. The first is shown first
  - type: board          # table, board, calendar, cards, list or chart
    name: By status
    groupBy:             # board: the property its columns come from
      property: status
      direction: ASC
    order:               # the columns (or the fields on each card), in order
      - file.name
      - due
  - type: table
    name: All
    order:
      - file.name
      - status
      - due
      - formula.days_left
    sort:
      - property: due
        direction: ASC
    summaries:           # optional: a footer per column
      due: Earliest
  - type: calendar
    name: Calendar
    date: due            # calendar: the date property that places a note on a day
\`\`\`

More view settings:
- cards: image (a property holding a picture, like cover).
- chart: chart (bar, hbar or line), x (the property along the bottom), y (a number property, or leave out to count notes), aggregate (count, sum, average, min or max).
- any view: limit (a number), filters (more filters for this view only), template (the path of a note that New starts from, like "Templates/Book.md").
- summaries: Count, Filled, Empty, Unique, Sum, Average, Median, Stddev, Min, Max, Range, Earliest, Latest, Checked, Unchecked.

## Filters and formulas

Expressions read like code: status == "todo", rating >= 4, status != "done" && file.hasTag("book"), due < today() + "1w".
- Properties by name (status), or note.status. A formula as formula.<name>.
- File facts: file.name, file.basename, file.path, file.folder, file.ext, file.size, file.ctime, file.mtime, file.tags, file.links, file.backlinks.
- File checks: file.inFolder("Folder") (includes its subfolders), file.hasTag("tag"), file.hasProperty("name"), file.hasLink("Note").
- Functions: if(cond, a, b), today(), now(), date("2026-12-01"), number(x), string(x), list(x), max(a, b), min(a, b). Dates subtract to a duration with .days. Text has .contains("x"), lists have .contains(x).

## Making one for the person

1. Find or decide the folder of notes it shows. If the notes do not exist yet, propose each with propose_note, every one with the same properties in its front matter (like status: todo, due: 2026-12-10), so the views have something to group, sort and place.
2. Propose the collection: a .base file next to the notes, or a base block in the note they belong to.
3. Board columns come from the values notes have. Give the notes the values the person wants as columns.
4. Say in a sentence what you proposed. Hatch checks the YAML, and refuses a collection it could not read, with the reason.
`
