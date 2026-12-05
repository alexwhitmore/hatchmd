import { cellEnd, type CsvRows } from './csvBytes.ts'

/**
 * Changing a CSV's shape from its bytes: rows and columns added or taken out.
 * Every cell that stays keeps its bytes as written (quotes, spaces), and so do
 * line breaks. Rows here count from 0 at the first row under the header.
 */
export type CsvShape =
  /** Empty rows before data row `at` (`at` past the last row adds them at the end) */
  | { kind: 'insertRows'; at: number; count: number }
  | { kind: 'deleteRows'; rows: number[] }
  /** An empty column before column `at`, named `name` in the header */
  | { kind: 'insertColumn'; at: number; name: string }
  | { kind: 'deleteColumns'; cols: number[] }

const LF = 10
const CR = 13
const enc = new TextEncoder()

/** Where row r's own text ends: before its line break and any blank lines after it */
function rowStop(b: Uint8Array, starts: Uint32Array, r: number): number {
  let i = starts[r + 1]!
  while (i > starts[r]! && (b[i - 1] === LF || b[i - 1] === CR)) i--
  return i
}

/** The file's line break, as its header row ends */
function lineBreak(b: Uint8Array, starts: Uint32Array): string {
  const end = rowStop(b, starts, 0)
  return b[end] === CR && b[end + 1] === LF ? '\r\n' : b[end] === CR ? '\r' : '\n'
}

/** Byte ranges of row r's cells, [from, to) each (only the header's are needed) */
function cellRanges(b: Uint8Array, starts: Uint32Array, r: number, sep: number): number[] {
  const stop = rowStop(b, starts, r)
  const out: number[] = []
  let i = starts[r]!
  for (;;) {
    const end = Math.min(cellEnd(b, i, sep), stop)
    out.push(i, end)
    if (end >= stop) break
    i = end + 1
  }
  return out
}

/** A growing buffer of bytes */
class Out {
  buf: Uint8Array
  used = 0
  constructor(size: number) {
    this.buf = new Uint8Array(Math.max(64, size))
  }
  room(n: number) {
    if (this.used + n <= this.buf.length) return
    const more = new Uint8Array(Math.max(this.buf.length * 2, this.used + n))
    more.set(this.buf.subarray(0, this.used))
    this.buf = more
  }
  put(bytes: Uint8Array) {
    this.room(bytes.length)
    this.buf.set(bytes, this.used)
    this.used += bytes.length
  }
  /** Bytes from b, copied by hand when there are few: a view for each would cost more than the copy */
  copy(b: Uint8Array, from: number, to: number) {
    const n = to - from
    if (n <= 0) return
    this.room(n)
    if (n > 64) this.buf.set(b.subarray(from, to), this.used)
    else for (let i = 0; i < n; i++) this.buf[this.used + i] = b[from + i]!
    this.used += n
  }
  byte(c: number) {
    this.room(1)
    this.buf[this.used++] = c
  }
  done() {
    return this.buf.subarray(0, this.used)
  }
}

/**
 * The file's new bytes after a change of shape, and where its rows start now
 * (numbered as `starts` numbers them). Every row keeps its line break.
 */
export function reshapeCsv({ data: b, sep: sepText, starts }: CsvRows, op: CsvShape): { data: Uint8Array; starts: Uint32Array } {
  if (starts.length < 2) return { data: b.slice(), starts: starts.slice() }
  const sep = sepText.charCodeAt(0)
  const n = starts.length - 2
  const eol = enc.encode(lineBreak(b, starts))
  if (op.kind === 'insertRows') {
    const cols = Math.max(1, cellRanges(b, starts, 0, sep).length / 2)
    // An empty row still has its separators: a blank line would be no row at all
    const row = enc.encode(cols > 1 ? sepText.repeat(cols - 1) : '""')
    const at = Math.max(0, Math.min(op.at, n))
    const k = op.count
    const step = row.length + eol.length
    const out = new Uint8Array(b.length + k * step)
    const moved = new Uint32Array(starts.length + k)
    moved.set(starts.subarray(0, at + 1))
    // After a last row with no line break, the new rows start on a line of their own
    const open = at === n && b.length > 0 && b[b.length - 1] !== LF && b[b.length - 1] !== CR
    const o = at < n ? starts[at + 1]! : b.length
    out.set(b.subarray(0, o))
    let w = o
    for (let j = 0; j < k; j++) {
      if (open) {
        out.set(eol, w)
        w += eol.length
      }
      moved[at + 1 + j] = w
      out.set(row, w)
      w += row.length
      if (!open) {
        out.set(eol, w)
        w += eol.length
      }
    }
    out.set(b.subarray(o), w)
    for (let r = at + 1; r < starts.length; r++) moved[r + k] = starts[r]! + k * step
    if (at === n) moved[moved.length - 1] = out.length
    return { data: out, starts: moved }
  }
  if (op.kind === 'deleteRows') {
    const gone = new Uint8Array(n)
    for (const r of op.rows) if (r >= 0 && r < n) gone[r] = 1
    const out = new Uint8Array(b.length)
    const moved = new Uint32Array(starts.length)
    let w = starts[1]!
    out.set(b.subarray(0, w))
    moved[0] = starts[0]!
    let kept = 1
    // Rows that stay are copied a run at a time
    let run = -1
    const flush = (to: number) => {
      if (run < 0) return
      out.set(b.subarray(starts[run + 1], starts[to + 1]), w)
      w += starts[to + 1]! - starts[run + 1]!
      run = -1
    }
    for (let r = 0; r < n; r++) {
      if (gone[r]) {
        flush(r)
        continue
      }
      moved[kept++] = w + (run < 0 ? 0 : starts[r + 1]! - starts[run + 1]!)
      if (run < 0) run = r
    }
    flush(n)
    // As the file was, it ends with a line break or not
    if (b[b.length - 1] !== LF && b[b.length - 1] !== CR) while (w > moved[kept - 1]! && (out[w - 1] === LF || out[w - 1] === CR)) w--
    moved[kept] = w
    return { data: out.subarray(0, w), starts: moved.subarray(0, kept + 1) }
  }
  // Columns: every row, the header too, is written again
  const insert = op.kind === 'insertColumn' ? op : null
  const out = new Out(b.length + (insert ? (n + 1) * (insert.at + 1) + insert.name.length * 2 + 2 : 0))
  const moved = new Uint32Array(starts.length)
  out.copy(b, 0, starts[0]!)
  const drop = op.kind === 'deleteColumns' ? new Uint8Array(Math.max(0, ...op.cols) + 1) : null
  if (op.kind === 'deleteColumns') for (const c of op.cols) if (c >= 0) drop![c] = 1
  const name = insert ? enc.encode(/["\r\n]/.test(insert.name) || insert.name.includes(sepText) ? `"${insert.name.replace(/"/g, '""')}"` : insert.name) : null
  const empty = enc.encode('""')
  for (let r = 0; r <= n; r++) {
    const from = starts[r]!
    const stop = rowStop(b, starts, r)
    moved[r] = out.used
    if (insert) {
      // The bytes before column `at` stay as they are, then the new cell, then the rest
      let i = from
      let c = 0
      while (c < insert.at) {
        const end = Math.min(cellEnd(b, i, sep), stop)
        if (end >= stop) break
        i = end + 1
        c++
      }
      if (c === insert.at) {
        out.copy(b, from, i)
        if (r === 0) out.put(name!)
        out.byte(sep)
        out.copy(b, i, stop)
      } else {
        // A short row: empty cells up to the new one
        out.copy(b, from, stop)
        for (let k = c; k < insert.at; k++) out.byte(sep)
        if (r === 0) out.put(name!)
      }
    } else {
      // Runs of cells that stay are copied whole, with a separator between runs
      let i = from
      let run = -1
      let runEnd = -1
      let first = true
      const flush = () => {
        if (run < 0) return
        if (!first) out.byte(sep)
        first = false
        out.copy(b, run, runEnd)
        run = -1
      }
      for (let c = 0; ; c++) {
        const end = Math.min(cellEnd(b, i, sep), stop)
        if (c < drop!.length && drop![c]) flush()
        else {
          if (run < 0) run = i
          runEnd = end
        }
        if (end >= stop) break
        i = end + 1
      }
      flush()
    }
    // A row with nothing left in it is still a row: a blank line would read as none
    if (out.used === moved[r]) out.put(empty)
    out.copy(b, stop, starts[r + 1]!)
  }
  moved[n + 1] = out.used
  // Anything after the last row (there's nothing, as `csvRowStarts` reads files) stays
  out.put(b.subarray(starts[n + 1]))
  return { data: out.done(), starts: moved }
}
