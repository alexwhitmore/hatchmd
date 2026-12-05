import { cellEnd, cellText, type CsvRows, rowCells } from './csvBytes.ts'

/**
 * Sorting and filtering a CSV from its bytes (see csvBytes.ts), so a million
 * rows never become strings. Sorting is a radix sort on numbers, or on text
 * eight letters at a time. Filtering searches the whole file in one pass.
 * Rows here count from 0 at the first row under the header.
 */

const QUOTE = 34
const enc = new TextEncoder()
const dec = new TextDecoder()
/** Below this many, comparing beats counting */
const SMALL = 512

const FOLD = new Uint8Array(256)
for (let i = 0; i < 256; i++) FOLD[i] = i >= 65 && i <= 90 ? i + 32 : i

const POW10 = Array.from({ length: 16 }, (_, i) => 10 ** i)

/** A cell's bytes as a number (1,234.50, $5, -3%), or NaN */
function cellNumber(b: Uint8Array, from: number, to: number): number {
  let i = from
  let neg = false
  if (b[i] === 45) {
    neg = true
    i++
  }
  if (b[i] === 36) i++
  let n = 0
  let digits = 0
  let point = -1
  for (; i < to; i++) {
    const c = b[i]!
    if (c >= 48 && c <= 57) {
      n = n * 10 + (c - 48)
      digits++
    } else if (c === 46 && point < 0) point = digits
    else if (c === 44 && digits && point < 0) continue
    else if (c === 37 && i === to - 1 && digits) continue
    else {
      // € and £ take more than a byte, and 1e5 is rare: the slow way
      if (c < 128 && c !== 101 && c !== 69) return NaN
      const s = dec.decode(b.subarray(from, to)).replace(/[$€£,%]/g, '')
      return /^-?\d*\.?\d+(e[+-]?\d+)?$/i.test(s) ? Number(s) : NaN
    }
  }
  if (!digits) return NaN
  if (digits > 15) n = Number(dec.decode(b.subarray(from, to)).replace(/[$,%]/g, ''))
  else {
    if (point >= 0) n /= POW10[digits - point]!
    if (neg) n = -n
  }
  return digits > 15 && Number.isNaN(n) ? NaN : n
}

/** Put `rows` in the order of their 64-bit keys (hi then lo), keeping equal ones as they were */
function radix(rows: Uint32Array, hi: Uint32Array, lo: Uint32Array): void {
  const n = rows.length
  if (n < 2) return
  let from = new Uint32Array(n)
  for (let i = 0; i < n; i++) from[i] = i
  if (n < SMALL) from.sort((x, y) => hi[x]! - hi[y]! || lo[x]! - lo[y]! || x - y)
  else {
    let to = new Uint32Array(n)
    const count = new Uint32Array(65_537)
    for (let pass = 0; pass < 4; pass++) {
      const key = pass < 2 ? lo : hi
      const shift = pass & 1 ? 16 : 0
      count.fill(0)
      for (let i = 0; i < n; i++) count[((key[i]! >>> shift) & 0xffff) + 1]!++
      // Every key has the same 16 bits here, so there's nothing to do
      if (count[((key[0]! >>> shift) & 0xffff) + 1] === n) continue
      for (let i = 0; i < 65_536; i++) count[i + 1]! += count[i]!
      for (let i = 0; i < n; i++) {
        const k = from[i]!
        to[count[(key[k]! >>> shift) & 0xffff]!++] = k
      }
      const t = from
      from = to
      to = t
    }
  }
  const was = [rows.slice(), hi.slice(), lo.slice()] as const
  for (let i = 0; i < n; i++) {
    const k = from[i]!
    rows[i] = was[0][k]!
    hi[i] = was[1][k]!
    lo[i] = was[2][k]!
  }
}

/** Each row's text in the column: where it starts and how long it is, in the file or (past its end) in a side buffer of folded text */
class Texts {
  private side = new Uint8Array(1024)
  private used = 0
  constructor(
    private b: Uint8Array,
    private from: Uint32Array,
    private len: Uint32Array,
  ) {}

  add(row: number, text: string) {
    const t = enc.encode(text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim())
    if (this.used + t.length > this.side.length) {
      const more = new Uint8Array(Math.max(this.side.length * 2, this.used + t.length))
      more.set(this.side)
      this.side = more
    }
    this.side.set(t, this.used)
    this.from[row] = this.b.length + this.used
    this.len[row] = t.length
    this.used += t.length
  }

  /** Four folded bytes as one number, 0 past the end */
  four(row: number, depth: number): number {
    const len = this.len[row]!
    let at = this.from[row]! + depth
    let buf = this.b
    if (this.from[row]! >= buf.length) {
      at -= buf.length
      buf = this.side
    }
    if (depth + 4 <= len) return ((FOLD[buf[at]!]! << 24) | (FOLD[buf[at + 1]!]! << 16) | (FOLD[buf[at + 2]!]! << 8) | FOLD[buf[at + 3]!]!) >>> 0
    let v = 0
    for (let k = 0; k < 4; k++) v = v * 256 + (depth + k < len ? FOLD[buf[at + k]!]! : 0)
    return v
  }

  longer(row: number, depth: number) {
    return this.len[row]! > depth
  }
}

function sortText(rows: Uint32Array, texts: Texts, desc: boolean): void {
  // Runs that are equal so far, and how many bytes were compared. A list, so long equal text can't overflow the stack
  const todo: { from: number; to: number; depth: number }[] = [{ from: 0, to: rows.length, depth: 0 }]
  for (let run = todo.pop(); run; run = todo.pop()) {
    const part = rows.subarray(run.from, run.to)
    const n = part.length
    const hi = new Uint32Array(n)
    const lo = new Uint32Array(n)
    for (let i = 0; i < n; i++) {
      hi[i] = texts.four(part[i]!, run.depth)
      lo[i] = texts.four(part[i]!, run.depth + 4)
    }
    if (desc)
      for (let i = 0; i < n; i++) {
        hi[i] = ~hi[i]!
        lo[i] = ~lo[i]!
      }
    radix(part, hi, lo)
    for (let i = 0; i < n;) {
      let j = i + 1
      let more = texts.longer(part[i]!, run.depth + 8)
      while (j < n && hi[j] === hi[i] && lo[j] === lo[i]) {
        more ||= texts.longer(part[j]!, run.depth + 8)
        j++
      }
      if (more && j - i > 1) todo.push({ from: run.from + i, to: run.from + j, depth: run.depth + 8 })
      i = j
    }
  }
}

/**
 * Rows in the order of one column: numbers, then text, then empty cells, as
 * spreadsheets do. Descending keeps empty cells last. Given `order` (some or
 * all rows), sorts those, and rows that tie keep their place in it
 */
export function sortCsv({ data: b, sep: sepText, starts }: CsvRows, col: number, desc: boolean, order?: Uint32Array): Uint32Array {
  const sep = sepText.charCodeAt(0)
  const n = Math.max(0, starts.length - 2)
  const m = order ? order.length : n
  const from = new Uint32Array(n)
  const len = new Uint32Array(n)
  const texts = new Texts(b, from, len)
  const value = new Float64Array(n)
  const nums = new Uint32Array(m)
  const words = new Uint32Array(m)
  const blank = new Uint32Array(m)
  let numCount = 0
  let wordCount = 0
  let blankCount = 0
  for (let k = 0; k < m; k++) {
    const r = order ? order[k]! : k
    let i = starts[r + 1]!
    let end = cellEnd(b, i, sep)
    let c = 0
    while (c < col && end < b.length && b[end] === sep) {
      i = end + 1
      end = cellEnd(b, i, sep)
      c++
    }
    if (c < col) i = end
    let special = false
    if (b[i] === QUOTE && end - i >= 2) {
      // Plain quoted text is read in place. Doubled quotes, or text after them, go through the reader
      special = b.indexOf(QUOTE, i + 1) !== end - 1
      if (!special) {
        i++
        end--
      }
    } else if (b[i] === QUOTE && end > i) special = true
    while (!special && i < end && b[i]! <= 32) i++
    while (!special && end > i && b[end - 1]! <= 32) end--
    if (i >= end) {
      blank[blankCount++] = r
      continue
    }
    const num = special ? NaN : cellNumber(b, i, end)
    if (!Number.isNaN(num)) {
      value[r] = num === 0 ? 0 : num
      nums[numCount++] = r
      continue
    }
    for (let k = i; !special && k < end; k++) special = b[k]! >= 128
    if (special) texts.add(r, cellText(b, i, end))
    else {
      from[r] = i
      len[r] = end - i
    }
    if (special && !len[r]) blank[blankCount++] = r
    else words[wordCount++] = r
  }

  const numRows = nums.subarray(0, numCount)
  const hi = new Uint32Array(numCount)
  const lo = new Uint32Array(numCount)
  const f = new Float64Array(1)
  // Read as two halves, whichever way this machine orders them
  const bits = new DataView(f.buffer)
  for (let i = 0; i < numCount; i++) {
    bits.setFloat64(0, value[numRows[i]!]!)
    let h = bits.getUint32(0)
    let l = bits.getUint32(4)
    // A float's bits sort as whole numbers once negatives are turned over
    if (h >>> 31) {
      h = ~h
      l = ~l
    } else h |= 0x80000000
    hi[i] = desc ? ~h : h
    lo[i] = desc ? ~l : l
  }
  radix(numRows, hi, lo)
  const wordRows = words.subarray(0, wordCount)
  sortText(wordRows, texts, desc)
  const out = new Uint32Array(m)
  out.set(desc ? wordRows : numRows, 0)
  out.set(desc ? numRows : wordRows, desc ? wordCount : numCount)
  out.set(blank.subarray(0, blankCount), numCount + wordCount)
  return out
}

/**
 * The file as lower-case text, for `findCsv` to search with the engine's own
 * string search (far faster than a loop over bytes). Only for a file of plain
 * ASCII, where a letter's place in the text is its place in the bytes; null
 * for any other.
 */
export function foldedText(b: Uint8Array): string | null {
  const text = dec.decode(b)
  return text.length === b.length ? text.toLowerCase() : null
}

/**
 * Rows with `needle` in any cell, whatever its case, in file order. Only looks
 * in `within` when it's given. With `folded` (see foldedText), plain text is
 * found with the engine's string search, and `within` isn't needed
 */
export function findCsv({ data: b, sep: sepText, starts }: CsvRows, needle: string, within?: Uint32Array, folded?: string | null): Uint32Array {
  const want = needle.trim().toLowerCase()
  const sep = sepText.charCodeAt(0)
  const n = Math.max(0, starts.length - 2)
  const list = within ?? Uint32Array.from({ length: n }, (_, i) => i)
  if (!want) return list
  // The longest part that reads the same in the file as in a cell. With all of it plain, a hit is a hit
  const special = new RegExp(`[^\\x20-\\x7e]|["${sep === 9 ? '\\t' : String.fromCharCode(sep)}]`, 'g')
  const piece = want.split(special).reduce((a, p) => (p.length > a.length ? p : a), '')
  const plain = piece.length === want.length
  const pat = enc.encode(piece)
  const m = pat.length
  // How far each byte lets the search skip
  const skip = new Uint8Array(256).fill(Math.min(255, m))
  for (let k = Math.max(0, m - 255); k < m - 1; k++) {
    const c = pat[k]!
    skip[c] = Math.min(255, m - 1 - k)
    if (c >= 97 && c <= 122) skip[c - 32] = skip[c]!
  }
  const tail = m ? pat[m - 1]! : 0
  /** Where the piece is next, from i, before `to`, or -1 */
  const hit = (i: number, to: number) => {
    for (let e = i + m - 1; e < to;) {
      const c = b[e]!
      if (FOLD[c] === tail) {
        let k = 1
        while (k < m && FOLD[b[e - k]!] === pat[m - 1 - k]) k++
        if (k === m) return e - m + 1
      }
      e += skip[c]!
    }
    return -1
  }
  const endOf = (row: number) => starts[row + 2]!
  // Past plain letters, a row of nothing else can't match, and most that could are ruled out as one string
  const foreign = /[^\x00-\x7f]/.test(want)
  const quoted = want.includes('"')
  const matches = (row: number) => {
    if (plain) return true
    const at = starts[row + 1]!
    const to = endOf(row)
    if (foreign) {
      let k = at
      while (k < to && b[k]! < 128) k++
      if (k === to) return false
    }
    // Quote marks are doubled in the file, and a separator or quote can be in the needle
    if (!quoted && !dec.decode(b.subarray(at, to)).toLowerCase().includes(want)) return false
    return rowCells(b, at, sep, 0, Infinity).some((t) => t.toLowerCase().includes(want))
  }
  const out = new Uint32Array(list.length)
  let found = 0
  if (plain && m && folded && folded.length === b.length) {
    // One string search per matching row, and a pass with no match at all takes a few milliseconds
    const all = new Uint32Array(n)
    let row = 0
    for (let at = n ? folded.indexOf(want, starts[1]) : -1; at >= 0;) {
      while (row < n && endOf(row) <= at) row++
      if (row >= n) break
      all[found++] = row
      const next = endOf(row)
      at = next < b.length ? folded.indexOf(want, next) : -1
    }
    return all.slice(0, found)
  }
  if (!m || within) {
    for (const row of list) if ((!m || hit(starts[row + 1]!, endOf(row)) >= 0) && matches(row)) out[found++] = row
    return out.slice(0, found)
  }
  let row = 0
  for (let at = n ? hit(starts[1]!, b.length) : -1; at >= 0;) {
    while (row < n && endOf(row) <= at) row++
    if (row >= n) break
    if (matches(row)) out[found++] = row
    const next = endOf(row)
    at = next < b.length ? hit(next, b.length) : -1
  }
  return out.slice(0, found)
}

/** Rows in the order of several columns: the first decides, the next breaks its ties, and so on */
export function sortCsvBy(csv: CsvRows, keys: { col: number; desc: boolean }[], order?: Uint32Array): Uint32Array {
  let out = order
  // Each sort keeps ties in the order the one before left them, so the last key goes first
  for (let k = keys.length - 1; k >= 0; k--) out = sortCsv(csv, keys[k]!.col, keys[k]!.desc, out)
  return out ?? Uint32Array.from({ length: Math.max(0, csv.starts.length - 2) }, (_, i) => i)
}

/** Rows whose cell in `col` is `value`, whatever its case or the spaces around it, in file order. Only looks in `within` when given */
export function matchCsv({ data: b, sep: sepText, starts }: CsvRows, col: number, value: string, within?: Uint32Array): Uint32Array {
  const sep = sepText.charCodeAt(0)
  const n = Math.max(0, starts.length - 2)
  const want = value.trim().toLowerCase()
  const m = within ? within.length : n
  const out = new Uint32Array(m)
  let found = 0
  for (let k = 0; k < m; k++) {
    const r = within ? within[k]! : k
    let i = starts[r + 1]!
    let end = cellEnd(b, i, sep)
    let c = 0
    while (c < col && end < b.length && b[end] === sep) {
      i = end + 1
      end = cellEnd(b, i, sep)
      c++
    }
    const text = c < col ? '' : cellText(b, i, end)
    if (text.trim().toLowerCase() === want) out[found++] = r
  }
  return out.slice(0, found)
}
