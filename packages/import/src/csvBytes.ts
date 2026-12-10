/**
 * Cells straight from a CSV's bytes, for rows found with `csvRowStarts`. A cell
 * becomes a string only when someone looks at it. Reads the same as `parseCsv`,
 * except that a row of nothing but blank cells is kept (the grid edits rows in
 * place by number), where `parseCsv` skips it.
 */
export interface CsvRows {
  data: Uint8Array
  sep: string
  /** Row r is data[starts[r]..starts[r + 1]). Row 0 is the header */
  starts: Uint32Array
}

const LF = 10
const CR = 13
const QUOTE = 34

const dec = new TextDecoder()

/** The byte after a quoted part that opens at i */
function afterQuotes(b: Uint8Array, i: number): number {
  const n = b.length
  for (i++; i < n; i++) {
    if (b[i] !== QUOTE) continue
    if (b[i + 1] !== QUOTE) return i + 1
    i++
  }
  return n
}

/** Where the cell that starts at i ends: its separator, its line break or the end of the file */
export function cellEnd(b: Uint8Array, i: number, sep: number): number {
  const n = b.length
  if (b[i] === QUOTE) i = afterQuotes(b, i)
  while (i < n) {
    const c = b[i]!
    if (c === sep || c === LF || c === CR) return i
    i++
  }
  return n
}

/** The text of the cell between two bytes. At most `max` bytes of it, for drawing */
export function cellText(b: Uint8Array, from: number, to: number, max = Infinity): string {
  const cut = to - from > max
  const raw = dec.decode(b.subarray(from, cut ? from + max : to))
  // A letter cut in half at the end is left out
  const s = cut ? `${raw.replace(/�+$/, '')}…` : raw
  if (b[from] !== QUOTE) return s
  let out = ''
  let at = 1
  for (;;) {
    const q = s.indexOf('"', at)
    if (q < 0) return out + s.slice(at)
    out += s.slice(at, q)
    if (s[q + 1] !== '"') return out + s.slice(q + 1)
    out += '"'
    at = q + 2
  }
}

/** The cells of the row at `at`, columns `first` up to `last`. A short row gives empty cells, unless `last` is Infinity */
export function rowCells(b: Uint8Array, at: number, sep: number, first: number, last: number, max = Infinity): string[] {
  const out: string[] = []
  let i = at
  for (let c = 0; c < last; c++) {
    const end = cellEnd(b, i, sep)
    if (c >= first) out.push(cellText(b, i, end, max))
    if (end >= b.length || b[end] !== sep) {
      while (last < Infinity && ++c < last) if (c >= first) out.push('')
      break
    }
    i = end + 1
  }
  return out
}

// ---------------------------------------------------------------------------
// Editing in place: a changed row is written back as one line, and every other
// byte of the file stays as it was

/** One cell as CSV, quoted only where it has to be */
export const csvField = (t: string, sep: string) => (t.includes('"') || t.includes(sep) || t.includes('\n') || t.includes('\r') ? `"${t.replace(/"/g, '""')}"` : t)

/** A row's cells as one CSV line */
export const csvLine = (cells: string[], sep: string) => cells.map((t) => csvField(t, sep)).join(sep)

/**
 * Row r's text with some cells changed (`cells` maps a column to its new
 * value). Every other cell keeps its bytes as written, quotes and spaces too.
 * A short row gets empty cells up to the one that changed.
 */
export function editRow(b: Uint8Array, starts: Uint32Array, r: number, sep: string, cells: Map<number, string>): string {
  const stop = rowStop(b, starts, r)
  const code = sep.charCodeAt(0)
  const raw: string[] = []
  let i = starts[r]!
  for (;;) {
    const end = Math.min(cellEnd(b, i, code), stop)
    raw.push(dec.decode(b.subarray(i, end)))
    if (end >= stop) break
    i = end + 1
  }
  for (const [c, v] of cells) {
    while (raw.length <= c) raw.push('')
    raw[c] = csvField(v, sep)
  }
  // A row with nothing left in it is still a row: a blank line would read as none
  return raw.join(sep) || '""'
}

/** Where row r's own text ends: before its line break, and any blank lines after it */
function rowStop(b: Uint8Array, starts: Uint32Array, r: number): number {
  let i = starts[r + 1]!
  while (i > starts[r]! && (b[i - 1] === LF || b[i - 1] === CR)) i--
  return i
}

/** Row r's text without its line break: what Undo puts back */
export const rowText = (b: Uint8Array, starts: Uint32Array, r: number) => dec.decode(b.subarray(starts[r], rowStop(b, starts, r)))

const enc = new TextEncoder()

/**
 * The file with some rows' text replaced, in one pass: `edits` maps a row (as
 * `starts` numbers them) to its new text. Line breaks, blank lines and every
 * other row stay byte for byte. Returns the new bytes and row starts.
 */
export function replaceRows(b: Uint8Array, starts: Uint32Array, edits: Map<number, string>): { data: Uint8Array; starts: Uint32Array } {
  const rows = [...edits.keys()].sort((x, y) => x - y)
  const bytes = rows.map((r) => enc.encode(edits.get(r)))
  const stops = rows.map((r) => rowStop(b, starts, r))
  let size = b.length
  rows.forEach((r, k) => (size += bytes[k]!.length - (stops[k]! - starts[r]!)))
  const out = new Uint8Array(size)
  const moved = new Uint32Array(starts)
  let from = 0
  let to = 0
  let delta = 0
  rows.forEach((r, k) => {
    const a = starts[r]!
    out.set(b.subarray(from, a), to)
    to += a - from
    out.set(bytes[k]!, to)
    to += bytes[k]!.length
    from = stops[k]!
    // Rows up to the next edit move by what this one added or took away
    delta += bytes[k]!.length - (stops[k]! - a)
    const next = rows[k + 1] ?? starts.length - 1
    for (let i = r + 1; i <= next; i++) moved[i] = starts[i]! + delta
  })
  out.set(b.subarray(from), to)
  return { data: out, starts: moved }
}
