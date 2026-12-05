import { csvLine, csvRowStarts, type CsvRows, csvSeparator, editRow, findCsv, matchCsv, replaceRows, reshapeCsv, rowCells, sortCsvBy } from '@hatch/import'
import type { ProposalBook } from './proposals.ts'
import type { Tool } from './tools.ts'

/** A sort and filters on a spreadsheet's rows, by column number (0 is the first) */
export interface SheetView {
  find: string
  sort: { col: number; desc: boolean }[]
  filters: { col: number; value: string }[]
}

/** What the chat may see of the vault's spreadsheets (.csv and .tsv files). The app gives one */
export interface SheetSource {
  /** Every spreadsheet's path */
  sheets(): string[]
  /**
   * A spreadsheet's text as it is now, its byte order mark kept. `exact` is
   * false when it isn't UTF-8: then it can't be changed from here. Null when
   * there is no such file
   */
  readSheet(path: string): Promise<{ text: string; exact: boolean } | null>
  /** Open the spreadsheet in its grid with these rows shown */
  showSheet(path: string, view: SheetView): void
}

/** Rows read_sheet gives at most, the longest text a cell shows there, and about the most it says in all */
const MOST_ROWS = 200
const CELL_CHARS = 200
const MOST_CHARS = 40_000
/** Column names a message lists at most */
const MOST_NAMES = 60
/** The largest file the chat may propose a change to: the person reads the change before it goes in */
const MOST_BYTES = 1_000_000

const enc = new TextEncoder()
// A byte order mark stays: the file's text goes back as it came, apart from the change
const dec = new TextDecoder('utf-8', { ignoreBOM: true })
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const fail = (output: string) => ({ output, isError: true as const })
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const given = (v: unknown) => v !== undefined && v !== null
/** A list a model gave: one item on its own counts as a list of one. Null when it's something else */
const list = (v: unknown): unknown[] | null => (!given(v) ? [] : Array.isArray(v) ? v : typeof v === 'object' ? [v] : null)
/** A cell's text: numbers and true or false as written. Null for anything else */
const cellValue = (v: unknown): string | null => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : null)
/** A row number a model gave, from 1: a whole number or its digits. NaN otherwise */
const rowNumber = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) ? v : typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : NaN)
/** The column names, cut short when there are many */
const names = (head: string[]) => (head.length > MOST_NAMES ? `${head.slice(0, MOST_NAMES).join(', ')} and ${head.length - MOST_NAMES} more` : head.join(', '))

/** A file's rows, read from its text. The header is row 0: the first line with anything in it, as the grid shows it */
function rowsOf(path: string, text: string): CsvRows & { head: string[] } {
  const data = enc.encode(text)
  const sep = csvSeparator(data, /\.tsv$/i.test(path))
  const code = sep.charCodeAt(0)
  const all = csvRowStarts(data, sep).starts
  let skip = 0
  while (skip + 2 < all.length && rowCells(data, all[skip]!, code, 0, Infinity).every((c) => !c.trim())) skip++
  const starts = all.subarray(skip)
  const head = starts.length > 1 ? rowCells(data, starts[0]!, code, 0, Infinity, CELL_CHARS) : []
  return { data, sep, starts, head }
}

const dataRows = (csv: CsvRows) => Math.max(0, csv.starts.length - 2)

/** A column by its heading, whatever its case and spaces, or by its number from 1. -1 when there's none */
function column(head: string[], name: unknown): number {
  if (typeof name !== 'string' || !name.trim()) return -1
  const want = name.trim().toLowerCase()
  const at = head.findIndex((h) => h.trim().toLowerCase() === want)
  if (at >= 0) return at
  const n = Number(want.replace(/^column\s*/, ''))
  return Number.isInteger(n) && n >= 1 && n <= head.length ? n - 1 : -1
}

/** The view a tool call asks for, or what's wrong with it */
function viewOf(head: string[], input: Record<string, unknown>): SheetView | string {
  const sorts = list(input.sort)
  const wheres = list(input.where)
  if (!sorts || !wheres) return 'sort and where are lists of objects, like [{"column": "City", "equals": "Austin"}].'
  const sort: SheetView['sort'] = []
  for (const s of sorts) {
    const col = column(head, obj(s).column)
    if (col < 0) return `There is no column "${str(obj(s).column)}". The columns are ${names(head)}.`
    sort.push({ col, desc: obj(s).desc === true })
  }
  const filters: SheetView['filters'] = []
  for (const w of wheres) {
    const col = column(head, obj(w).column)
    const value = cellValue(obj(w).equals)
    if (col < 0) return `There is no column "${str(obj(w).column)}". The columns are ${names(head)}.`
    if (value === null) return 'Give the value to match in "equals", as text.'
    filters.push({ col, value })
  }
  return { find: str(input.find), sort, filters }
}

/** The rows a view shows, as data row numbers from 0, in its order */
function shown(csv: CsvRows, v: SheetView): Uint32Array {
  let rows: Uint32Array | undefined
  if (v.find.trim()) rows = findCsv(csv, v.find)
  for (const f of v.filters) rows = matchCsv(csv, f.col, f.value, rows)
  if (v.sort.length) return sortCsvBy(csv, v.sort, rows)
  return rows ?? Uint32Array.from({ length: dataRows(csv) }, (_, i) => i)
}

function said(head: string[], v: SheetView): string {
  const parts = [...(v.find.trim() ? [`containing "${v.find.trim()}"`] : []), ...v.filters.map((f) => `${head[f.col]} is "${f.value}"`)]
  const by = v.sort.map((s) => `${head[s.col]}${s.desc ? ' descending' : ''}`)
  return `${parts.length ? ` (${parts.join('; ')})` : ''}${by.length ? `, sorted by ${by.join(', then ')}` : ''}`
}

const VIEW_PARAMS = {
  find: { type: 'string', description: 'Only rows with this text in any cell, whatever its case' },
  where: {
    type: 'array',
    description: 'Only rows whose cell in a column equals a value, whatever its case and spaces',
    items: { type: 'object', properties: { column: { type: 'string', description: 'The column heading' }, equals: { type: 'string' } }, required: ['column', 'equals'] },
  },
  sort: {
    type: 'array',
    description: 'Sort by these columns, the first first. Numbers sort as numbers, empty cells last',
    items: { type: 'object', properties: { column: { type: 'string', description: 'The column heading' }, desc: { type: 'boolean', description: 'Largest first' } }, required: ['column'] },
  },
}

/** The spreadsheet tools: look at a sheet's rows, show rows in its grid, and propose changes the person accepts */
export function sheetTools(sheets: SheetSource, book: ProposalBook): Tool[] {
  /** The file a call names, with its text (and any change still waiting on the person), or the answer when there's not exactly one */
  const pick = async (raw: unknown) => {
    const name = str(raw)
    const all = sheets.sheets()
    const exact = name.trim().replace(/\\/g, '/').replace(/^\/+/, '')
    const bare = (p: string) => p.toLowerCase().replace(/\.(csv|tsv)$/, '')
    // The path as given, then whatever its case or ending, then by file name alone
    const tries = [all.filter((p) => p === exact), all.filter((p) => bare(p) === bare(exact)), all.filter((p) => bare(p.split('/').pop() ?? '') === bare(exact))]
    const hits = tries.find((t) => t.length) ?? []
    if (hits.length > 1) return fail(`More than one spreadsheet is called "${name}": ${hits.join(', ')}. Give the path.`)
    const read = hits[0] ? await sheets.readSheet(hits[0]) : null
    if (!hits[0] || !read) return fail(`No spreadsheet called "${name}". ${all.length ? `The spreadsheets are: ${all.slice(0, 50).join(', ')}` : 'The vault has no .csv or .tsv files.'}`)
    const path = hits[0]
    return { path, before: read.text, exact: read.exact, text: book.overlay(path) ?? read.text }
  }

  return [
    {
      name: 'read_sheet',
      description:
        'Look at a spreadsheet (a .csv or .tsv file): its columns, how many rows it has, and rows from it. Filter and sort here rather than reading every row: files can have a million rows. Rows are numbered from 1 under the heading row, as propose_sheet_edit counts them. Leave out file to list the spreadsheets.',
      parameters: {
        type: 'object',
        properties: {
          file: { type: 'string', description: 'Path or name of the file, like "Sales/Orders.csv"' },
          ...VIEW_PARAMS,
          offset: { type: 'integer', minimum: 0, description: 'Skip this many matching rows. Default 0' },
          limit: { type: 'integer', minimum: 1, maximum: MOST_ROWS, description: 'How many rows. Default 50' },
        },
      },
      async run(input) {
        if (!str(input.file).trim()) {
          const all = sheets.sheets()
          return { output: all.length ? all.join('\n') : 'The vault has no .csv or .tsv files.' }
        }
        const f = await pick(input.file)
        if ('isError' in f) return f
        const csv = rowsOf(f.path, f.text)
        const v = viewOf(csv.head, input)
        if (typeof v === 'string') return fail(v)
        const rows = shown(csv, v)
        const from = Math.max(0, Math.floor(Number(input.offset) || 0))
        const take = Math.max(1, Math.min(MOST_ROWS, Math.floor(Number(input.limit) || 50)))
        const sep = csv.sep.charCodeAt(0)
        const lines = [csvLine(['row', ...csv.head], ',')]
        // Rows stop at the limit, or sooner when they'd say too much in all
        let size = lines[0]!.length
        for (let k = from; k < Math.min(rows.length, from + take) && size < MOST_CHARS; k++) {
          const line = csvLine([String(rows[k]! + 1), ...rowCells(csv.data, csv.starts[rows[k]! + 1]!, sep, 0, csv.head.length, CELL_CHARS)], ',')
          lines.push(line)
          size += line.length + 1
        }
        const last = from + lines.length - 1
        const total = dataRows(csv)
        const narrowed = v.find.trim() || v.filters.length
        const top = `${f.path}: ${total.toLocaleString()} rows. Columns: ${names(csv.head)}`
        const loose = f.exact ? '' : '\n(The file is not UTF-8, so some letters show as stand-ins, and it can only be changed in its grid.)'
        const match = narrowed ? `\n${rows.length.toLocaleString()} rows match${said(csv.head, v)}.` : said(csv.head, v) ? `\nRows${said(csv.head, v)}.` : ''
        const cut = size >= MOST_CHARS && last < Math.min(rows.length, from + take) ? `\n(Stopped there, as the rows are long. Ask for more with offset ${last}.)` : ''
        const range = lines.length > 1 ? `\nRows ${from + 1} to ${last} of these:\n${lines.join('\n')}${cut}` : '\nNo rows here.'
        const pending = book.pending(f.path) ? '\n(This is the file with your proposed change, which the person has not accepted yet.)' : ''
        return { output: top + loose + match + range + pending, events: [{ type: 'used', paths: [f.path] }] }
      },
    },
    {
      name: 'show_sheet',
      description:
        'Open a spreadsheet in its grid for the person with rows filtered and sorted, when they ask to see, find, sort or filter rows. Changes nothing in the file, and the person can change or clear it in the grid.',
      parameters: { type: 'object', properties: { file: { type: 'string', description: 'Path or name of the file' }, ...VIEW_PARAMS }, required: ['file'] },
      async run(input) {
        const f = await pick(input.file)
        if ('isError' in f) return f
        const csv = rowsOf(f.path, f.before)
        const v = viewOf(csv.head, input)
        if (typeof v === 'string') return fail(v)
        const n = shown(csv, v).length
        sheets.showSheet(f.path, v)
        return { output: `Showing ${f.path} to the person: ${n.toLocaleString()} of ${dataRows(csv).toLocaleString()} rows${said(csv.head, v)}.`, events: [{ type: 'used', paths: [f.path] }] }
      },
    },
    {
      name: 'propose_sheet_edit',
      description:
        'Propose a change to a spreadsheet (.csv or .tsv). The person sees it and accepts or rejects it. Nothing is written until they accept. Rows are numbered from 1 under the heading row, as read_sheet shows them, and columns are named by their heading. Give cell changes in `set`, and at most one of add_rows, delete_rows, add_column or delete_columns per call. Every other byte of the file stays as it is.',
      parameters: {
        type: 'object',
        properties: {
          file: { type: 'string', description: 'Path or name of the file' },
          set: {
            type: 'array',
            description: 'Cells to change',
            items: { type: 'object', properties: { row: { type: 'integer', minimum: 1 }, column: { type: 'string' }, value: { type: 'string' } }, required: ['row', 'column', 'value'] },
          },
          add_rows: {
            type: 'object',
            description: 'New rows, at the end or before a row',
            properties: {
              before: { type: 'integer', minimum: 1, description: 'Put them before this row. Leave out for the end' },
              rows: { type: 'array', items: { type: 'array', items: { type: 'string' } }, description: 'Each row: its cells in column order' },
            },
            required: ['rows'],
          },
          delete_rows: { type: 'array', items: { type: 'integer', minimum: 1 }, description: 'Rows to take out' },
          add_column: { type: 'object', properties: { name: { type: 'string' }, before: { type: 'string', description: 'Put it before this column. Leave out for the end' } }, required: ['name'] },
          delete_columns: { type: 'array', items: { type: 'string' }, description: 'Columns to take out, by heading' },
        },
        required: ['file'],
      },
      async run(input) {
        const f = await pick(input.file)
        if ('isError' in f) return f
        if (!f.exact) return fail(`${f.path} is not UTF-8 text, so changing it here would spoil some of its letters. The person can change it in its grid: use show_sheet to show them the rows.`)
        if (f.text.length > MOST_BYTES) return fail(`${f.path} is too big to change from the chat. Use show_sheet to show the person the rows, and they can change them in the grid.`)
        const shapes = ['add_rows', 'delete_rows', 'add_column', 'delete_columns'].filter((k) => given(input[k]))
        if (shapes.length > 1) return fail(`Give one of ${shapes.join(', ')} per call, and the next in another call.`)
        let csv = rowsOf(f.path, f.text)
        const head = csv.head
        if (!head.length) return fail(`${f.path} is empty, with no heading row, so there are no rows or columns to change.`)
        const n = dataRows(csv)
        const bad = (what: string) => fail(`${what} The file has ${n.toLocaleString()} rows and the columns ${names(head)}.`)
        // Cells first, by the rows as they are now
        const sets = list(input.set)
        if (!sets) return fail('set is a list of objects, like [{"row": 2, "column": "Amount", "value": "99"}].')
        const byRow = new Map<number, Map<number, string>>()
        for (const s of sets) {
          const row = rowNumber(obj(s).row)
          const col = column(head, obj(s).column)
          const value = cellValue(obj(s).value)
          if (!(row >= 1 && row <= n)) return bad(`There is no row ${String(obj(s).row)}.`)
          if (col < 0) return bad(`There is no column "${str(obj(s).column)}".`)
          if (value === null) return fail(`Give row ${row}'s new ${head[col]} as text in "value".`)
          if (!byRow.has(row)) byRow.set(row, new Map())
          byRow.get(row)!.set(col, value)
        }
        if (byRow.size) csv = { ...csv, ...replaceRows(csv.data, csv.starts, new Map([...byRow].map(([r, cells]) => [r, editRow(csv.data, csv.starts, r, csv.sep, cells)]))) }
        if (given(input.add_rows)) {
          const add = obj(input.add_rows)
          const rows = (Array.isArray(add.rows) ? add.rows : []).map((r) => (Array.isArray(r) ? r.map(cellValue) : null))
          const ok = rows.length > 0 && rows.every((r): r is string[] => !!r && !r.includes(null))
          if (!ok) return fail('add_rows.rows is a list of rows, each a list of its cells as text, like [["Reno", "Di", "7"]].')
          if (rows.some((r) => r.length > head.length)) return bad('A new row has more cells than the file has columns.')
          const at = given(add.before) ? rowNumber(add.before) - 1 : n
          if (!(at >= 0 && at <= n)) return bad(`There is no row ${String(add.before)} to put them before.`)
          const out = reshapeCsv(csv, { kind: 'insertRows', at, count: rows.length })
          // Each row has all its columns, so an empty one is still a row and not a blank line
          const line = (cells: string[]) => csvLine([...cells, ...Array<string>(head.length - cells.length).fill('')], csv.sep) || '""'
          csv = { ...csv, ...replaceRows(out.data, out.starts, new Map(rows.map((cells, k) => [at + 1 + k, line(cells)]))) }
        } else if (given(input.delete_rows)) {
          const rows = (Array.isArray(input.delete_rows) ? input.delete_rows : [input.delete_rows]).map(rowNumber)
          if (rows.some((r) => !(r >= 1 && r <= n))) return bad('A row to take out is not in the file.')
          csv = { ...csv, ...reshapeCsv(csv, { kind: 'deleteRows', rows: rows.map((r) => r - 1) }) }
        } else if (given(input.add_column)) {
          const add = obj(input.add_column)
          const at = given(add.before) ? column(head, add.before) : head.length
          if (at < 0) return bad(`There is no column "${str(add.before)}".`)
          if (!str(add.name).trim()) return fail('Give the new column a name.')
          csv = { ...csv, ...reshapeCsv(csv, { kind: 'insertColumn', at, name: str(add.name) }) }
        } else if (given(input.delete_columns)) {
          const asked = Array.isArray(input.delete_columns) ? input.delete_columns : [input.delete_columns]
          const cols = asked.map((c) => column(head, c))
          if (cols.includes(-1)) return bad(`There is no column "${str(asked[cols.indexOf(-1)])}".`)
          if (new Set(cols).size >= head.length) return fail('That would take out every column.')
          csv = { ...csv, ...reshapeCsv(csv, { kind: 'deleteColumns', cols }) }
        }
        const after = dec.decode(csv.data)
        const edit = book.propose(f.path, f.before, after)
        if (!edit) return { output: 'That leaves the file as it is, so there is nothing to propose.' }
        return { output: `Proposed. The person will see the change to ${f.path} and accept or reject it. The file itself has not changed yet.`, events: [{ type: 'proposed_edit', edit }] }
      },
    },
  ]
}
