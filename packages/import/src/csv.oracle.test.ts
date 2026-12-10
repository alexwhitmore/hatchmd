/*
This oracle owns how Hatch reads and edits CSV files: `parseCsv` (the
whole file as rows), the byte reader the grid uses for big files
(`csvRowStarts` and `rowCells`), and editing a row in place (`editRow` and
`replaceRows`). It owns `src/sheets.ts#parseCsv`, `src/sheets.ts#csvRowStarts`,
`src/csvBytes.ts`.

```ts
parseCsv('a,"b ""q"", c"\r\n1,2') // → [['a', 'b "q", c'], ['1', '2']]
rowCells(bytes, starts[1], ',', 0, Infinity) // → the same cells as parseCsv's row 1
replaceRows(bytes, starts, new Map([[1, editRow(bytes, starts, 1, ',', new Map([[0, 'x']]))]]))
// → row 1 reads with x in its first cell, every other byte as it was
```

A CSV in the vault is someone's spreadsheet, and the grid edits it in
place. What makes it hard: a quoted cell can hold the separator, a doubled
quote and line breaks (CR, LF or both), text after a closing quote still
belongs to the cell, a file can mix line endings and have blank lines, and
the grid reads a million-row file without building strings, so two readers
must agree.

The laws. For every table of cells (quotes, separators, CR and LF, spaces,
letters), writing each row with `csvLine` and reading the text back with
`parseCsv` gives the same table, whatever the line ending (sheets.ts:
"Quotes, doubled quotes and line breaks in quotes work"), except that a
row of nothing but blank cells is skipped. For every text built from those
characters, well formed or not, the byte reader finds the same rows and
cells as `parseCsv`, except that it keeps a row of nothing but blank
cells, which the grid edits in place by number (csvBytes.ts: "Reads the
same as `parseCsv`"). And for
every table and every set of cell edits in one row, `replaceRows` with
`editRow`'s text leaves every other row byte for byte as it was, and the
edited row reads back with the new cells and its other cells as before
(csvBytes.ts: "Every other cell keeps its bytes as written";
"every other row stay byte for byte").

How the oracle knows: the model for the first law is the table itself; for
the second, `parseCsv`, checked against the table by the first; for the
third, the table with the edit made.

Limits: separators other than `,` and `;` are not generated, nor byte order
marks or text that isn't valid UTF-8.
*/

import { differs, oracleProperty, pass } from '@tanstack/oracles'
import fc from 'fast-check'
import { csvLine, editRow, replaceRows, rowCells, rowText } from './csvBytes.ts'
import { csvRowStarts, parseCsv } from './sheets.ts'

const enc = new TextEncoder()
const CHARS = ['a', 'b', 'é', '1', ' ', ',', ';', '"', '\n', '\r', '\t', '🙂']
const cell = fc.string({ unit: fc.constantFrom(...CHARS), maxLength: 5 })
const EOLS = ['\n', '\r\n', '\r'] as const

type Table = { rows: string[][]; eol: number; sep: number }
const table: fc.Arbitrary<Table> = fc.record({ rows: fc.array(fc.array(cell, { minLength: 1, maxLength: 4 }), { minLength: 1, maxLength: 5 }), eol: fc.nat({ max: 2 }), sep: fc.nat({ max: 1 }) })
const sepOf = (t: Table) => (t.sep ? ';' : ',')
const textOf = (t: Table) => t.rows.map((r) => csvLine(r, sepOf(t))).join(EOLS[t.eol])

/** parseCsv skips a row with nothing but blank cells */
const kept = (rows: string[][]) => rows.filter((r) => r.some((c) => c.trim()))

const law = (statement: string, authority: string) => ({
  statement,
  authority,
  limits: "Separators other than , and ; are not generated, nor byte order marks or text that isn't valid UTF-8.",
})

const quoted: Table = {
  rows: [
    ['a', 'b"a",'],
    ['1\r\n1', ''],
  ],
  eol: 1,
  sep: 0,
}

oracleProperty({
  id: 'csv-round-trip',
  law: law("For every table, parseCsv reads csvLine's rows back as the same table, rows of blank cells skipped.", 'sheets.ts parseCsv: "Quotes, doubled quotes and line breaks in quotes work"'),
  owns: ['src/sheets.ts#parseCsv', 'src/csvBytes.ts#csvLine', 'src/csvBytes.ts#csvField'],
  histories: { arbitrary: table, runs: 400, fixedSeeds: [20261210], fixed: [{ name: 'quoted', history: quoted }] },
  model: (t) => kept(t.rows),
  driver: (t, observe) => observe('rows', parseCsv(textOf(t), sepOf(t))),
  check: (_t, seen, want) => differs('rows', 'round trip', seen[0]?.value, want) ?? pass,
  calibrations: [
    {
      name: 'a quote lost',
      law: 'round trip',
      history: { fixed: 'quoted' },
      corrupt: (trace) =>
        trace.map((o) => ({
          ...o,
          value: [
            ['a', 'ba,'],
            ['1\r\n1', ''],
          ],
        })),
    },
  ],
})

/** Any text from the CSV characters, well formed or not */
type Raw = { text: string; sep: number }
const raw: fc.Arbitrary<Raw> = fc.record({ text: fc.string({ unit: fc.constantFrom(...CHARS), maxLength: 40 }), sep: fc.nat({ max: 1 }) })

/** The byte reader's rows: every row csvRowStarts finds, all its cells */
function byteRows(text: string, sep: string): string[][] {
  const data = enc.encode(text)
  const { starts } = csvRowStarts(data, sep)
  const rows: string[][] = []
  for (let r = 0; r + 1 < starts.length; r++) rows.push(rowCells(data, starts[r]!, sep.charCodeAt(0), 0, Infinity))
  return rows
}

oracleProperty({
  id: 'csv-bytes-agree',
  law: law(
    'For every text, the byte reader (csvRowStarts and rowCells) finds the same rows and cells as parseCsv, except that it keeps a row of blank cells, which parseCsv skips.',
    'csvBytes.ts CsvRows: "Reads the same as `parseCsv`"',
  ),
  owns: ['src/sheets.ts#csvRowStarts', 'src/csvBytes.ts#rowCells', 'src/csvBytes.ts#cellEnd', 'src/csvBytes.ts#cellText'],
  histories: { arbitrary: raw, runs: 400, fixedSeeds: [20261210], fixed: [{ name: 'blank cells', history: { text: 'a,b\n ,\n"a\nb",1', sep: 0 } }] },
  model: (r) => parseCsv(r.text, r.sep ? ';' : ','),
  // The grid keeps a row of blank cells (it edits rows in place by number), parseCsv skips it
  driver: (r, observe) => observe('rows', kept(byteRows(r.text, r.sep ? ';' : ','))),
  check: (_r, seen, want) => differs('rows', 'bytes agree', seen[0]?.value, want) ?? pass,
  calibrations: [
    { name: 'a quoted line break split', law: 'bytes agree', history: { fixed: 'blank cells' }, corrupt: (trace) => trace.map((o) => ({ ...o, value: [['a', 'b'], ['"a'], ['b"', '1']] })) },
  ],
})

type Edit = { table: Table; row: number; cells: { col: number; value: string }[] }
const edit: fc.Arbitrary<Edit> = fc.record({ table, row: fc.nat({ max: 4 }), cells: fc.array(fc.record({ col: fc.nat({ max: 4 }), value: cell }), { minLength: 1, maxLength: 3 }) })

interface EditPlan {
  text: string
  sep: string
  /** The row edited, as csvRowStarts numbers the rows of the file */
  row: number
  cells: Map<number, string>
}
function planEdit(e: Edit): EditPlan {
  const text = textOf(e.table)
  const sep = sepOf(e.table)
  const rows = csvRowStarts(enc.encode(text), sep).starts.length - 1
  return { text, sep, row: rows ? e.row % rows : 0, cells: new Map(e.cells.map((c) => [c.col, c.value])) }
}

oracleProperty({
  id: 'csv-edit-in-place',
  law: law(
    "For every table and every edit of some cells in one row, replaceRows with editRow's text leaves every other row byte for byte as it was, and the row reads back with the new cells and its other cells as before.",
    'csvBytes.ts editRow: "Every other cell keeps its bytes as written"; replaceRows: "Line breaks, blank lines and every other row stay byte for byte"',
  ),
  owns: ['src/csvBytes.ts#editRow', 'src/csvBytes.ts#replaceRows', 'src/csvBytes.ts#rowText'],
  histories: { arbitrary: edit, runs: 300, fixedSeeds: [20261210], fixed: [{ name: 'quoted row', history: { table: quoted, row: 1, cells: [{ col: 0, value: 'a"' }] } }] },
  resolve: planEdit,
  model: (p) => {
    const data = enc.encode(p.text)
    const { starts } = csvRowStarts(data, p.sep)
    if (starts.length < 2) return null
    const others = Array.from({ length: starts.length - 1 }, (_, r) => (r === p.row ? null : rowText(data, starts, r)))
    const before = rowCells(data, starts[p.row]!, p.sep.charCodeAt(0), 0, Infinity)
    const after = [...before]
    for (const [c, v] of p.cells) {
      while (after.length <= c) after.push('')
      after[c] = v
    }
    return { others, after }
  },
  driver: (p, observe) => {
    const data = enc.encode(p.text)
    const { starts } = csvRowStarts(data, p.sep)
    if (starts.length < 2) return observe('edit', null)
    try {
      const next = replaceRows(data, starts, new Map([[p.row, editRow(data, starts, p.row, p.sep, p.cells)]]))
      const again = csvRowStarts(next.data, p.sep).starts
      const same = again.length === next.starts.length && again.every((s, i) => s === next.starts[i])
      observe('edit', {
        others: Array.from({ length: next.starts.length - 1 }, (_, r) => (r === p.row ? null : rowText(next.data, next.starts, r))),
        after: rowCells(next.data, next.starts[p.row]!, p.sep.charCodeAt(0), 0, Infinity),
        startsAgree: same,
      })
    } catch (e) {
      observe('edit', { threw: String(e) })
    }
  },
  check: (_p, seen, want) => {
    const got = seen[0]?.value as { others: unknown; after: unknown; startsAgree: boolean } | null
    if (want === null || got === null) return differs('edit', 'edit in place', got, want) ?? pass
    return differs('edit', 'edit in place', { others: got.others, after: got.after, startsAgree: got.startsAgree }, { ...want, startsAgree: true }) ?? pass
  },
  calibrations: [
    {
      name: 'another row changed',
      law: 'edit in place',
      history: { fixed: 'quoted row' },
      corrupt: (trace) => trace.map((o) => (o.value && typeof o.value === 'object' ? { ...o, value: { ...o.value, others: ['changed'] } } : o)),
    },
  ],
})
