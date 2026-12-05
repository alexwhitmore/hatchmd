import {
  type CsvRows,
  csvRowStarts,
  type CsvShape,
  findCsv,
  foldedText,
  importSheets,
  type ImportResult,
  matchCsv,
  replaceRows,
  reshapeCsv,
  sheetImport,
  type SheetLayout,
  sheetRows,
  sortCsvBy,
} from '@hatch/import'

/** Messages between the page and the spreadsheet worker (see sheetWorker.ts) */
export type SheetRequest =
  | { kind: 'part'; ref: number; total: number; at: number; bytes: Uint8Array }
  | { kind: 'read'; files: { path: string; ref: number }[]; name?: string }
  | { kind: 'layout'; layout: SheetLayout }
  | { kind: 'place'; folder: string }
  | { kind: 'rows'; ref: number; sep: string; skip: number }
  | { kind: 'view'; sort: GridSort[]; find: string; filters: GridFilter[] }
  /** Rows changed on the page: each row (as `starts` numbers them, 0 the header) and its new text */
  | { kind: 'edit'; rows: [number, string][] }
  /** Rows or columns added or taken out: the answer has the new bytes and row starts */
  | { kind: 'reshape'; op: CsvShape }
/** rows: the longest sheet's (what decides the layouts that fit); sheets and total: the sheets with rows, and their rows together */
export type SheetInfo = { name: string; layout: SheetLayout; rows: number; sheets: number; total: number; notes: number; attachments: number; warnings: string[] }
export type SheetAnswer = { info?: SheetInfo; files?: [string, Uint8Array][]; starts?: Uint32Array; rows?: Uint32Array | null; data?: Uint8Array }

export interface GridSort {
  col: number
  desc: boolean
}

/** Only rows whose cell in `col` is `value` (whatever its case) */
export interface GridFilter {
  col: number
  value: string
}

/** What the grid shows: sorted by these columns in turn, with rows that have `find` somewhere and match every filter */
export interface GridView {
  sort: GridSort[]
  find: string
  filters: GridFilter[]
}

/** The work itself, the same in the worker and, where there's no worker, on the page */
export function sheetSession() {
  let result: ImportResult | null = null
  let csv: CsvRows | null = null
  // The last answers, so a new filter keeps the sort, and typing on only looks in what matched so far
  let sorted: { key: string; rows: Uint32Array } | null = null
  let found: { find: string; rows: Uint32Array } | null = null
  let matched: { key: string; rows: Uint32Array } | null = null
  /** The file as lower-case text to search (see foldedText): undefined until made, null for a file that can't have it */
  let folded: string | null | undefined
  const fold = () => {
    if (folded === undefined && csv) folded = foldedText(csv.data)
    return folded
  }
  /** Files arriving in parts (see SheetReader.send), by their number */
  const parts = new Map<number, Uint8Array>()
  const take = (ref: number) => {
    const data = parts.get(ref)
    parts.delete(ref)
    if (!data) throw new Error('File not sent')
    return data
  }
  const info = (r: ImportResult): SheetInfo => ({
    name: r.sheets!.name,
    layout: r.sheets!.layout,
    rows: sheetRows(r.sheets!.sheets),
    sheets: r.sheets!.sheets.filter((s) => sheetRows([s]) > 0).length,
    total: r.sheets!.sheets.reduce((n, s) => n + sheetRows([s]), 0),
    notes: r.notes,
    attachments: r.attachments,
    warnings: r.warnings,
  })
  /** The rows to show, in order, or null for all of them as they are */
  const view = (sort: GridSort[], find: string, filters: GridFilter[]): Uint32Array | null => {
    if (!csv) throw new Error('Nothing read yet')
    const want = find.trim().toLowerCase()
    if (!want) found = null
    else if (found?.find !== want) found = { find: want, rows: findCsv(csv, want, found && want.includes(found.find) ? found.rows : undefined, fold()) }
    let rows = found?.rows ?? null
    if (filters.length) {
      const key = `${want}\n${JSON.stringify(filters)}`
      if (matched?.key !== key) {
        let m = rows ?? undefined
        for (const f of filters) m = matchCsv(csv, f.col, f.value, m)
        matched = { key, rows: m! }
      }
      rows = matched.rows
    } else matched = null
    if (!sort.length) return rows ? rows.slice() : null
    const key = JSON.stringify(sort)
    if (sorted?.key !== key) sorted = { key, rows: sortCsvBy(csv, sort) }
    if (!rows) return sorted.rows.slice()
    const keep = new Uint8Array(csv.starts.length)
    for (const r of rows) keep[r] = 1
    return sorted.rows.filter((r) => keep[r] === 1)
  }

  return async (req: SheetRequest): Promise<SheetAnswer> => {
    if (req.kind === 'part') {
      // A file sent whole (on the page) is kept as it is; parts are put together in place
      if (req.at === 0 && req.bytes.length === req.total) parts.set(req.ref, req.bytes)
      else {
        let data = parts.get(req.ref)
        if (!data) parts.set(req.ref, (data = new Uint8Array(req.total)))
        data.set(req.bytes, req.at)
      }
      return {}
    }
    if (req.kind === 'rows') {
      const data = take(req.ref)
      const { starts } = csvRowStarts(data, req.sep)
      // Kept to sort and filter with, so the page gets a copy
      csv = { data, sep: req.sep, starts: starts.slice(req.skip) }
      folded = undefined
      // Made once the rows are on their way, so the first filter doesn't wait for it
      const mine = csv
      setTimeout(() => csv === mine && fold())
      return { starts }
    }
    if (req.kind === 'view') return { rows: view(req.sort, req.find, req.filters) }
    if (req.kind === 'edit') {
      if (!csv) throw new Error('Nothing read yet')
      csv = { ...csv, ...replaceRows(csv.data, csv.starts, new Map(req.rows)) }
      // The next sort or filter reads the new values
      sorted = null
      found = null
      matched = null
      folded = undefined
      return {}
    }
    if (req.kind === 'reshape') {
      if (!csv) throw new Error('Nothing read yet')
      const res = reshapeCsv(csv, req.op)
      csv = { ...csv, ...res }
      sorted = null
      found = null
      matched = null
      folded = undefined
      // Copies go to the page, which keeps its own
      return { data: res.data.slice(), starts: res.starts.slice() }
    }
    if (req.kind === 'read') {
      result = await importSheets(
        req.files.map((f) => ({ path: f.path, data: take(f.ref) })),
        req.name,
      )
      return { info: info(result) }
    }
    if (!result?.sheets) throw new Error('Nothing read yet')
    if (req.kind === 'layout') {
      result = sheetImport({ ...result.sheets, layout: req.layout })
      return { info: info(result) }
    }
    return { files: [...(result.place ? await result.place(req.folder) : result.files)] }
  }
}
