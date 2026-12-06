import type { MarkdownDocument } from './ast.ts'
import { canonicalize, serializeBlock } from './serialize.ts'

/** Stretches the two texts share: `a[aStart, aStart + len)` equals `b[bStart, bStart + len)` */
interface Same {
  aStart: number
  bStart: number
  len: number
}

/** Past this many differences a block is written in the canonical style instead */
const MAX_EDITS = 1500

/**
 * The stretches two strings share, from Myers' diff on characters, with the
 * common start and end taken off first. Null when they differ in too many places.
 */
function sameStretches(a: string, b: string): Same[] | null {
  let pre = 0
  const short = Math.min(a.length, b.length)
  while (pre < short && a.charCodeAt(pre) === b.charCodeAt(pre)) pre++
  let suf = 0
  while (suf < short - pre && a.charCodeAt(a.length - 1 - suf) === b.charCodeAt(b.length - 1 - suf)) suf++
  const out: Same[] = []
  if (pre) out.push({ aStart: 0, bStart: 0, len: pre })
  const mid = myers(a.slice(pre, a.length - suf), b.slice(pre, b.length - suf))
  if (!mid) return null
  for (const s of mid) out.push({ aStart: s.aStart + pre, bStart: s.bStart + pre, len: s.len })
  if (suf) out.push({ aStart: a.length - suf, bStart: b.length - suf, len: suf })
  return out
}

function myers(a: string, b: string): Same[] | null {
  const n = a.length
  const m = b.length
  if (!n || !m) return []
  const max = Math.min(n + m, MAX_EDITS)
  const off = max + 1
  const v = new Int32Array(2 * max + 3)
  const trace: Int32Array[] = []
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice(off - d - 1, off + d + 2))
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1]! < v[off + k + 1]!) ? v[off + k + 1]! : v[off + k - 1]! + 1
      let y = x - k
      while (x < n && y < m && a.charCodeAt(x) === b.charCodeAt(y)) {
        x++
        y++
      }
      v[off + k] = x
      if (x >= n && y >= m) return backtrack(trace, a, b, d)
    }
  }
  return null
}

/** Walks the saved rows back from the end, collecting the diagonal runs */
function backtrack(trace: Int32Array[], a: string, b: string, last: number): Same[] {
  const out: Same[] = []
  let x = a.length
  let y = b.length
  for (let d = last; d >= 0; d--) {
    // Row d was saved before step d ran, so it holds the furthest reach after step d - 1
    const row = trace[d]!
    const at = (k: number) => row[k + d + 1]!
    const k = x - y
    let prevK: number
    if (d === 0) prevK = 0
    else prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1
    const prevX = d === 0 ? 0 : at(prevK)
    const prevY = prevX - prevK
    // The diagonal run that followed the step into (prevX, prevY)
    const startX = d === 0 ? 0 : prevK === k + 1 ? prevX : prevX + 1
    const startY = startX - k
    if (x > startX) out.push({ aStart: startX, bStart: startY, len: x - startX })
    x = prevX
    y = prevY
  }
  return out.reverse()
}

/** Where position `p` of `a` falls in `b`, when it touches a shared stretch */
function mapPos(same: Same[], p: number): number | null {
  for (const s of same) if (p >= s.aStart && p <= s.aStart + s.len) return s.bStart + (p - s.aStart)
  return null
}

/** Emphasis markers, whose meaning hangs on the characters beside them */
const DELIMS = /[*_~=]/

/** Characters that can open or close something in Markdown */
const MARKUP = /[*_`[\]~=!<>|\\$#]/

/** How many cells GFM reads in a table row: one leading and one trailing pipe are optional */
function cells(row: string): number {
  const inner = row
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
  return inner.split(/(?<!\\)\|/).length
}

/** The cells in a table's delimiter row (its second line), or -1 */
function columns(md: string): number {
  const row = md.split('\n', 2)[1]
  if (!row || !/^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(row)) return -1
  return row
    .replace(/^\s*\|/, '')
    .replace(/\|\s*$/, '')
    .split('|').length
}

const reviseCache = new Map<string, Same[] | null>()

/**
 * A changed block written as close to how it was written before as it can be.
 *
 * `src` is the block as it was in the file, `fresh` the changed block in Hatch's
 * own style. The change from the old block (in that style) to `fresh` is made on
 * `src` itself, so the lines and the `_` or `*` a person didn't touch stay as
 * they were. If the change can't be placed, or the result would read back as
 * anything other than `fresh`, `fresh` is returned.
 */
export function reviseSource(src: string, fresh: string): string {
  const lf = src.includes('\r') ? src.replace(/\r\n?/g, '\n') : src
  const before = canonicalize(lf)
  if (before === fresh) return lf
  let styleMap = reviseCache.get(lf)
  if (styleMap === undefined) {
    styleMap = sameStretches(before, lf)
    if (reviseCache.size > 500) reviseCache.clear()
    reviseCache.set(lf, styleMap)
  }
  if (!styleMap) return fresh
  // A table that gained or lost a column is written anew: its delimiter row must match the header
  if (columns(fresh) !== columns(lf)) return fresh
  const styled = before !== lf
  const edits = sameStretches(before, fresh)
  if (!edits) return fresh
  // The places `before` and `fresh` differ, as replacements of before[from, to) by fresh[at, end)
  let out = ''
  let srcAt = 0
  let a = 0
  let f = 0
  const gaps = [...edits, { aStart: before.length, bStart: fresh.length, len: 0 }]
  for (const s of gaps) {
    if (s.aStart > a || s.bStart > f) {
      const from = mapPos(styleMap, a)
      const to = mapPos(styleMap, s.aStart)
      if (from === null || to === null || from < srcAt || to < from) return fresh
      // Hatch's reader is more forgiving than CommonMark's about which _ or * pair up, so
      // the result is only trusted where that can't matter: once the source's style differs
      // from Hatch's, markup or a line break may not be typed or removed, and nothing but
      // letters and digits may be typed or removed right beside an emphasis marker
      const typed = fresh.slice(f, s.bStart) + lf.slice(from, to)
      if (styled && typed.includes('\n')) return fresh
      if (styled && MARKUP.test(typed)) return fresh
      if (/[^\p{L}\p{N}]/u.test(typed) && (DELIMS.test(lf[from - 1] ?? '') || DELIMS.test(lf[to] ?? ''))) return fresh
      out += lf.slice(srcAt, from) + fresh.slice(f, s.bStart)
      srcAt = to
    }
    a = s.aStart + s.len
    f = s.bStart + s.len
  }
  out += lf.slice(srcAt)
  // GFM reads a table only when its header has as many cells as the delimiter row
  const cols = columns(out)
  if (cols !== -1 && cells(out.split('\n', 1)[0]!) !== cols) return fresh
  return canonicalize(out) === fresh ? out : fresh
}

/**
 * Serialize a document. Blocks whose content still matches their original
 * source are emitted verbatim, so untouched notes round-trip byte for byte.
 * A changed block keeps the parts of its source the change didn't touch.
 */
export function serializeDocument(doc: MarkdownDocument): string {
  let out = doc.frontmatter ?? ''
  for (const sb of doc.blocks) {
    const fresh = serializeBlock(sb.block)
    const text = !sb.src ? fresh : canonicalize(sb.src) === fresh ? sb.src : reviseSource(sb.src, fresh)
    out += sb.gap + text
  }
  return out + doc.trailing
}
