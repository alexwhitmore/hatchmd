import { stringifyFrontmatter, type Frontmatter } from '@hatch/markdown'
import { sanitizeName } from '@hatch/vault'
import { stringifyYaml, type YamlMap } from '@hatch/yaml'
import { looksLikeDocument, sheetMarkdown } from './sheetDoc.ts'
import { readZip } from './zip.ts'

/**
 * Spreadsheets: Excel workbooks (.xlsx), CSV and TSV files, and Google Sheets
 * (downloaded as .xlsx from a share link). Each sheet becomes a collection,
 * one note per row with the columns as properties, or one note with a table.
 * Own .xlsx reader on top of the zip reader, no dependencies.
 */

/** A cell as Hatch keeps it: dates and times are ISO text (2026-12-03, 2026-12-03T09:30) */
export type Cell = string | number | boolean | null

export interface Sheet {
  name: string
  rows: Cell[][]
  /** Rows or columns past the limits were left out */
  cut?: boolean
  /**
   * A CSV or TSV too long for anything but the CSV layout: kept as the
   * file's own bytes, with only its header read into `rows`. It comes in
   * as it was, unparsed, which is what keeps a million rows quick.
   */
  raw?: { data: Uint8Array; ext: 'csv' | 'tsv'; rows: number }
  /** Where each of `rows` sits in the sheet (0-based), when blank rows were skipped. Without it, rows follow each other */
  at?: number[]
  /** Merged cells, in sheet rows and columns (0-based, inclusive) */
  merges?: Merge[]
}

/** A merged range of cells: its value is in the top left cell */
export interface Merge {
  r0: number
  c0: number
  r1: number
  c1: number
}

/**
 * How sheets come in. A collection is a note per row, a table is one note
 * with a Markdown table, a CSV file is the data as it was, shown in a grid
 * that stays fast at a million rows.
 */
export type SheetLayout = 'collection' | 'table' | 'csv'

export const SHEET_EXT = new Set(['xlsx', 'xlsm', 'csv', 'tsv'])
/** Spreadsheet files Hatch can't read, with what to do instead */
export const OTHER_SHEET_EXT = new Set(['xls', 'ods', 'numbers'])

/** Each sheet's XML is capped once unzipped, so a crafted file can't fill memory */
const MAX_PART = 512 * 1024 * 1024
/** Rows read from one sheet. Past this they are left out, with a warning */
const MAX_ROWS = 1_000_000
const MAX_COLS = 500
/** The most rows each layout takes: a note per row gets heavy past 5,000 (every note is read when the vault opens), an editor table past 1,000 */
export const LAYOUT_ROWS: Record<SheetLayout, number> = { collection: 5_000, table: 1_000, csv: MAX_ROWS }

const dec = new TextDecoder()
const enc = new TextEncoder()

// ---------------------------------------------------------------------------
// CSV and TSV

/**
 * Rows of a CSV (or TSV with `sep` "\t"). Quotes, doubled quotes and line
 * breaks in quotes work. Fields are sliced, not built a character at a time,
 * so a 50 MB file reads in well under a second.
 */
export function parseCsv(text: string, sep = ','): string[][] {
  const rows: string[][] = []
  const n = text.length
  const S = sep.charCodeAt(0)
  let row: string[] = []
  let i = 0
  while (i < n) {
    let cell: string
    if (text.charCodeAt(i) === 34) {
      // Quoted: up to the quote that isn't doubled
      let out = ''
      let from = i + 1
      for (;;) {
        const q = text.indexOf('"', from)
        if (q < 0) {
          out += text.slice(from)
          i = n
          break
        }
        out += text.slice(from, q)
        if (text.charCodeAt(q + 1) === 34) {
          out += '"'
          from = q + 2
        } else {
          i = q + 1
          break
        }
      }
      // Anything between the closing quote and the separator is kept, as spreadsheets do
      let j = i
      while (j < n) {
        const c = text.charCodeAt(j)
        if (c === S || c === 10 || c === 13) break
        j++
      }
      cell = out + text.slice(i, j)
      i = j
    } else {
      let j = i
      while (j < n) {
        const c = text.charCodeAt(j)
        if (c === S || c === 10 || c === 13) break
        j++
      }
      cell = text.slice(i, j)
      i = j
    }
    row.push(cell)
    const c = text.charCodeAt(i)
    if (c === S) {
      i++
      // A separator at the very end still means one more, empty, cell
      if (i === n) row.push('')
    } else if (c === 10 || c === 13 || i >= n) {
      if (c === 13 && text.charCodeAt(i + 1) === 10) i++
      i++
      if (row.length > 1 || row[0]!.trim()) rows.push(row)
      row = []
    }
  }
  if (row.length && (row.length > 1 || row[0]!.trim())) rows.push(row)
  return rows.filter((r) => r.some((c) => c.trim()))
}

const PLAIN_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/

/** A CSV cell as a value: plain numbers and TRUE/FALSE are read as such, the rest stays text ("00123" too) */
export function csvCell(s: string): Cell {
  const t = s.trim()
  if (!t) return null
  if (PLAIN_NUMBER.test(t) && t.replace(/^-|\.\d*$/g, '').length <= 15) return Number(t)
  if (/^(true|false)$/i.test(t)) return t.toLowerCase() === 'true'
  return s
}

const BOM = (d: Uint8Array) => (d[0] === 0xef && d[1] === 0xbb && d[2] === 0xbf ? 3 : 0)

/** A CSV's separator: a tab for TSV, else a semicolon when the first line has more of them than commas (as Excel saves in some countries) */
export function csvSeparator(data: Uint8Array, tab = false): string {
  if (tab) return '\t'
  const at = BOM(data)
  const line = dec.decode(data.subarray(at, at + 4096)).split(/\r?\n/)[0] ?? ''
  return (parseCsv(line, ';')[0]?.length ?? 0) > (parseCsv(line, ',')[0]?.length ?? 0) ? ';' : ','
}

/**
 * Where each row of a CSV starts, in bytes, without reading its cells: row r
 * is data[starts[r]..starts[r + 1]). Reads up to `until` bytes (finishing
 * the row it's in). Quotes are followed the way parseCsv does, so a line
 * break inside a quoted cell stays in its row, and blank lines are skipped.
 * About 0.1 s for a million rows.
 */
export function csvRowStarts(data: Uint8Array, sep: string, until = data.length): { starts: Uint32Array; end: number } {
  const S = sep.charCodeAt(0)
  const n = data.length
  let out = new Uint32Array(Math.max(16, Math.min(1 << 20, (until >> 5) + 16)))
  let rows = 0
  const push = (at: number) => {
    if (rows === out.length) {
      const grown = new Uint32Array(out.length * 2)
      grown.set(out)
      out = grown
    }
    out[rows++] = at
  }
  let i = BOM(data)
  let start = i
  let fieldStart = true
  let quoted = false
  while (i < n) {
    const b = data[i]!
    if (quoted) {
      if (b === 34) {
        if (data[i + 1] === 34) i++
        else quoted = false
      }
      i++
      continue
    }
    if (b === 10 || b === 13) {
      if (i > start) push(start)
      if (b === 13 && data[i + 1] === 10) i++
      i++
      start = i
      fieldStart = true
      if (i >= until) break
      continue
    }
    if (b === 34 && fieldStart) quoted = true
    fieldStart = b === S
    i++
  }
  if (i >= n && n > start) {
    push(start)
    i = n
  }
  push(i)
  return { starts: out.slice(0, rows), end: i }
}

/** A CSV or TSV file as one sheet */
export function readCsv(text: string, name: string, tab = false): Sheet {
  const clean = text.replace(/^\uFEFF/, '')
  const sep = csvSeparator(enc.encode(clean.slice(0, 4096)), tab)
  let rows = parseCsv(clean, sep)
  let cut = false
  if (rows.length > MAX_ROWS + 1) {
    rows = rows.slice(0, MAX_ROWS + 1)
    cut = true
  }
  if (rows.some((r) => r.length > MAX_COLS)) {
    rows = rows.map((r) => r.slice(0, MAX_COLS))
    cut = true
  }
  return { name, rows: rows.map((r) => r.map(csvCell)), ...(cut ? { cut } : {}) }
}

/**
 * A CSV or TSV file as it arrives. One too long for a collection only fits
 * the CSV layout, so its rows are counted, not read, and the file comes in
 * as it was.
 */
export function readCsvFile(data: Uint8Array, name: string, ext: 'csv' | 'tsv'): Sheet {
  const sep = csvSeparator(data, ext === 'tsv')
  const { starts } = csvRowStarts(data, sep)
  // The header is the first line with anything in it
  const line = (r: number) => parseCsv(dec.decode(data.subarray(starts[r], starts[r + 1])), sep)[0] ?? []
  let top = 0
  while (top + 2 < starts.length && line(top).every((c) => !c.trim())) top++
  const rows = Math.max(0, starts.length - 2 - top)
  if (rows <= LAYOUT_ROWS.collection) return readCsv(dec.decode(data), name, ext === 'tsv')
  const head = line(top)
  return { name, rows: [head.map(csvCell)], raw: { data, ext, rows } }
}

// ---------------------------------------------------------------------------
// Excel .xlsx (Office Open XML), as Excel, Google Sheets, Numbers and LibreOffice write it

const ENTITY: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }
const decodeXml = (s: string) =>
  // Most cells have neither an entity nor an escaped control character
  s.indexOf('&') < 0 && s.indexOf('_x') < 0
    ? s
    : s
        .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
          e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENTITY[e] ?? m),
        )
        // Excel writes control characters as _x000D_
        .replace(/_x([0-9a-f]{4})_/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16)))

const ATTR = new Map<string, RegExp>()
const attr = (tag: string, name: string) => {
  let re = ATTR.get(name)
  if (!re) ATTR.set(name, (re = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`)))
  const m = re.exec(tag)
  return m ? decodeXml(m[2] ?? m[3] ?? '') : null
}

/**
 * One attribute of a cell (r, t or s): the quick way for the usual ` t="s"`,
 * the full reader for anything else. A sheet has millions of cells.
 */
const cellAttr = (attrs: string, name: string) => {
  const at = attrs.indexOf(` ${name}="`)
  if (at >= 0) {
    const from = at + name.length + 3
    const value = attrs.slice(from, attrs.indexOf('"', from))
    return value.indexOf('&') < 0 ? value : decodeXml(value)
  }
  return attrs.indexOf(`${name}`) < 0 ? null : attr(`<c${attrs}>`, name)
}

/** The text of a shared or inline string: its <t> runs, without phonetic guides (<rPh>) */
const runText = (xml: string) => {
  // Nearly always a single plain run, read without a regular expression
  if (xml.startsWith('<t>') && xml.endsWith('</t>') && xml.indexOf('<', 3) === xml.length - 4) return decodeXml(xml.slice(3, -4))
  return runs(xml)
}
const runs = (xml: string) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*?\/>|<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decodeXml(m[1] ?? '')).join('')

/** Built-in number formats that show a date or time */
const DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 47, 50, 57])

/** Whether a custom number format shows a date or time: d, m, y, h or s outside quotes, brackets and escapes */
export function isDateFormat(code: string): boolean {
  // Elapsed time ([h]:mm) is a length of time, so it stays a number
  if (/\[(?:h+|m+|s+)\]/i.test(code)) return false
  const bare = code
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '')
    .replace(/[_*]./g, '') // padding and fill: _) and *-
    .replace(/\[[^\]]*\]/g, '') // colors and locales
  // Only the first section matters for positive numbers
  const first = bare.split(';')[0] ?? ''
  return /[dmyhs]/i.test(first) && !/^general$/i.test(first.trim())
}

const pad = (n: number) => String(n).padStart(2, '0')

/**
 * A date whose format has no year (m-d, d-mmm) as the sheet shows it. Excel
 * turns typed text like 1-2 or 6-8 into dates of this year, and what the
 * person sees is the text they typed, not a date.
 */
export function shownDate(serial: number, code: string, date1904 = false): string | null {
  const first = code.split(';')[0] ?? ''
  const bare = first
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '')
    .replace(/\[[^\]]*\]/g, '')
  if (/[yhs]/i.test(bare) || !/[md]/i.test(bare)) return null
  const iso = excelDate(Math.floor(serial), date1904)
  const [, mo, da] = /^\d+-(\d\d)-(\d\d)$/.exec(iso) ?? []
  if (!mo || !da) return null
  const month = Number(mo)
  const day = Number(da)
  const weekday = new Date(`${iso}T00:00:00Z`).getUTCDay()
  let out = ''
  for (const m of first.replace(/\[[^\]]*\]/g, '').matchAll(/"([^"]*)"|\\(.)|(m{1,5}|d{1,4})|([^"\\md]+|.)/gi)) {
    if (m[1] !== undefined) out += m[1]
    else if (m[2] !== undefined) out += m[2]
    else if (m[3]) {
      const t = m[3].toLowerCase()
      if (t === 'm') out += month
      else if (t === 'mm') out += pad(month)
      else if (t === 'mmm') out += MONTHS[month - 1]!.slice(0, 3)
      else if (t === 'mmmmm') out += MONTHS[month - 1]![0]
      else if (t.startsWith('m')) out += MONTHS[month - 1]
      else if (t === 'd') out += day
      else if (t === 'dd') out += pad(day)
      else if (t === 'ddd') out += DAYS[weekday]!.slice(0, 3)
      else out += DAYS[weekday]
    } else out += (m[4] ?? '').replace(/[_*]./g, '')
  }
  return out.trim() || null
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** An Excel serial date as ISO text: a date, a date and time, or a time of day */
export function excelDate(serial: number, date1904 = false): string {
  const days = serial + (date1904 ? 1462 : 0)
  // Excel counts a 29 February 1900 that never was, so serials before it are a day off
  const ms = Math.round((days - 25569 + (days < 61 && !date1904 ? 1 : 0)) * 86400) * 1000
  const d = new Date(ms)
  const date = `${String(d.getUTCFullYear()).padStart(4, '0')}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
  const secs = Math.round((serial - Math.floor(serial)) * 86400) % 86400
  if (!secs) return date
  const time = `${pad(Math.floor(secs / 3600))}:${pad(Math.floor(secs / 60) % 60)}${secs % 60 ? `:${pad(secs % 60)}` : ''}`
  return Math.floor(serial) === 0 ? time : `${date}T${time}`
}

/** Numbers without float noise: 0.30000000000000004 is 0.3, as Excel shows it */
const tidy = (n: number) => (Number.isFinite(n) ? Number(n.toPrecision(15)) : null)

/** Column letters to a 0-based index: A is 0, AA is 26 */
function colIndex(ref: string): number {
  let n = 0
  for (const ch of ref) {
    const c = ch.charCodeAt(0)
    if (c < 65 || c > 90) break
    n = n * 26 + (c - 64)
  }
  return n - 1
}

function resolvePart(base: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1)
  const parts = base.split('/').slice(0, -1)
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop()
    else if (seg && seg !== '.') parts.push(seg)
  }
  return parts.join('/')
}

export class SheetError extends Error {}

/** The visible sheets of an .xlsx workbook, in tab order */
export async function readXlsx(data: Uint8Array): Promise<Sheet[]> {
  let entries
  try {
    entries = readZip(data)
  } catch {
    throw new SheetError('This file is not an Excel workbook. Save it as .xlsx and try again.')
  }
  const byName = new Map(entries.map((e) => [e.name.replace(/^\//, ''), e]))
  const text = async (path: string) => {
    const e = byName.get(path) ?? [...byName.entries()].find(([k]) => k.toLowerCase() === path.toLowerCase())?.[1]
    return e ? dec.decode(await e.read(MAX_PART)) : null
  }
  const workbook = await text('xl/workbook.xml')
  if (!workbook)
    throw new SheetError(byName.has('content.xml') ? 'This is an OpenDocument spreadsheet. Save it as .xlsx and try again.' : 'This file is not an Excel workbook. Save it as .xlsx and try again.')
  const date1904 = /<workbookPr\b[^>]*\bdate1904\s*=\s*"(1|true)"/.test(workbook)

  // Sheet ids to their parts
  const rels = new Map<string, string>()
  for (const m of (await text('xl/_rels/workbook.xml.rels'))?.matchAll(/<Relationship\b[^>]*>/g) ?? []) {
    const id = attr(m[0], 'Id')
    const target = attr(m[0], 'Target')
    if (id && target) rels.set(id, resolvePart('xl/workbook.xml', target))
  }

  const shared: string[] = []
  const sst = await text('xl/sharedStrings.xml')
  if (sst) for (const m of sst.matchAll(/<si\b[^>]*?\/>|<si\b[^>]*>([\s\S]*?)<\/si>/g)) shared.push(runText(m[1] ?? ''))

  // Which cell styles show dates: true for a full date, or the format of one without a year
  const dateStyle: (boolean | string)[] = []
  const styles = await text('xl/styles.xml')
  if (styles) {
    const custom = new Map<number, string>()
    for (const m of styles.matchAll(/<numFmt\b[^>]*>/g)) custom.set(Number(attr(m[0], 'numFmtId')), attr(m[0], 'formatCode') ?? '')
    const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? ''
    for (const m of xfs.matchAll(/<xf\b[^>]*>/g)) {
      const id = Number(attr(m[0], 'numFmtId') ?? 0)
      const code = custom.get(id)
      dateStyle.push(code !== undefined && isDateFormat(code) ? (shownDate(1, code) !== null ? code : true) : DATE_FORMATS.has(id))
    }
  }

  const sheets: Sheet[] = []
  for (const m of workbook.matchAll(/<sheet\b[^>]*>/g)) {
    if (/^(hidden|veryHidden)$/.test(attr(m[0], 'state') ?? '')) continue
    const name = attr(m[0], 'name') ?? `Sheet ${sheets.length + 1}`
    const rid = attr(m[0], 'r:id') ?? /\s\w+:id\s*=\s*"([^"]*)"/.exec(m[0])?.[1] ?? null
    const part = rid ? rels.get(rid) : null
    const xml = part ? await text(part) : null
    if (!xml) continue
    const read = readSheetXml(xml, shared, dateStyle, date1904)
    sheets.push({ name, rows: read.rows, at: read.at, ...(read.merges.length ? { merges: read.merges } : {}), ...(read.cut ? { cut: true } : {}) })
  }
  return sheets
}

/** The rows that hold anything, in order (blank rows between them don't matter here) */
function readSheetXml(xml: string, shared: string[], dateStyle: (boolean | string)[], date1904: boolean): { rows: Cell[][]; at: number[]; merges: Merge[]; cut: boolean } {
  const rows: Cell[][] = []
  const at: number[] = []
  let rowNum = -1
  let cut = false
  const start = xml.indexOf('<sheetData')
  const end = xml.lastIndexOf('</sheetData>')
  const data = start >= 0 && end > start ? xml.slice(start, end) : ''
  for (const rm of data.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = cellAttr(rm[1]!, 'r')
    rowNum = r && Number(r) > 0 ? Number(r) - 1 : rowNum + 1
    if (!rm[2]) continue
    if (rows.length > MAX_ROWS) {
      cut = true
      break
    }
    const row: Cell[] = []
    let col = 0
    for (const cm of (rm[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1]!
      const ref = cellAttr(attrs, 'r')
      const at = ref ? colIndex(ref) : col
      col = at + 1
      if (at < 0) continue
      if (at >= MAX_COLS) {
        cut = true
        continue
      }
      const type = cellAttr(attrs, 't') ?? 'n'
      const body = cm[2] ?? ''
      const v = body.startsWith('<v>') && body.endsWith('</v>') ? body.slice(3, -4) : /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(body)?.[1]
      let value: Cell = null
      if (type === 's') value = v !== undefined ? (shared[Number(v)] ?? null) : null
      else if (type === 'inlineStr') value = runText(body.startsWith('<is>') && body.endsWith('</is>') ? body.slice(4, -5) : (/<is\b[^>]*>([\s\S]*?)<\/is>/.exec(body)?.[1] ?? ''))
      else if (type === 'str') value = v !== undefined ? decodeXml(v) : null
      else if (type === 'b') value = v !== undefined ? v.trim() === '1' : null
      else if (type === 'd')
        value = v
          ? decodeXml(v)
              .trim()
              .replace(/(T\d\d:\d\d)(?::00)?(?:\.\d+)?Z?$/, '$1')
              .replace(/T00:00$/, '')
          : null
      else if (type === 'e') value = null
      else if (v !== undefined && v.trim()) {
        const n = Number(v)
        const style = Number(cellAttr(attrs, 's') ?? 0)
        const date = dateStyle[style]
        value = date && n >= 0 && n < 2958466 ? ((typeof date === 'string' ? shownDate(n, date, date1904) : null) ?? excelDate(n, date1904)) : tidy(n)
      }
      if (typeof value === 'string' && !value.trim()) value = null
      row[at] = value
    }
    let any = false
    for (let i = 0; i < row.length; i++) {
      if (row[i] === undefined) row[i] = null
      else if (row[i] !== null) any = true
    }
    if (any) {
      rows.push(row)
      at.push(rowNum)
    }
  }
  const merges: Merge[] = []
  const tail = end > 0 ? xml.slice(end) : ''
  for (const m of tail.matchAll(/<mergeCell\b[^>]*>/g)) {
    const ref = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(attr(m[0], 'ref') ?? '')
    if (!ref) continue
    const merge = { r0: Number(ref[2]) - 1, c0: colIndex(ref[1]!), r1: Number(ref[4]) - 1, c1: colIndex(ref[3]!) }
    if (merge.r1 >= merge.r0 && merge.c1 >= merge.c0 && merges.length < 100_000) merges.push(merge)
  }
  return { rows, at, merges, cut }
}

// ---------------------------------------------------------------------------
// Google Sheets: the share link's own export, fetched by the device

/**
 * Where a Google Sheets link downloads as .xlsx, or null when it isn't one.
 * Works for share links ("Anyone with the link") and Publish to web links,
 * so Hatch never signs in to Google.
 */
export function googleSheetDownload(link: string): string | null {
  let u: URL
  try {
    u = new URL(link.trim())
  } catch {
    return null
  }
  if (u.protocol !== 'https:' || u.hostname !== 'docs.google.com') return null
  const pub = /^\/spreadsheets\/d\/e\/([\w-]{20,})(?:\/|$)/.exec(u.pathname)
  if (pub) return `https://docs.google.com/spreadsheets/d/e/${pub[1]}/pub?output=xlsx`
  const id = /^\/spreadsheets\/d\/([\w-]{20,})(?:\/|$)/.exec(u.pathname)
  return id ? `https://docs.google.com/spreadsheets/d/${id[1]}/export?format=xlsx` : null
}

/** Google's own limit for a sheet is 10 million cells, well under this */
const MAX_DOWNLOAD = 300 * 1024 * 1024

const GOOGLE_SHARE_HELP =
  'Hatch could not open that sheet. In Google Sheets, choose Share and set General access to “Anyone with the link”. Or choose File, Download, Microsoft Excel, and drop the file here.'

/** Download a Google Sheet from its link. Throws a SheetError that says what to do */
export async function fetchGoogleSheet(link: string, fetcher: typeof fetch = fetch): Promise<Uint8Array> {
  const url = googleSheetDownload(link)
  if (!url) throw new SheetError('That is not a Google Sheets link. Copy it from the address bar or from Share, Copy link.')
  let data: Uint8Array
  let ok = false
  try {
    const res = await fetcher(url, { credentials: 'omit', redirect: 'follow', signal: AbortSignal.timeout(120_000) })
    ok = res.ok
    if (Number(res.headers.get('content-length') ?? 0) > MAX_DOWNLOAD) throw new SheetError('That sheet is too big to bring in from a link. Download it as .xlsx and drop the file here.')
    data = ok ? new Uint8Array(await res.arrayBuffer()) : new Uint8Array()
  } catch (e) {
    if (e instanceof SheetError) throw e
    // A private sheet redirects to Google's sign-in, which the browser blocks
    throw new SheetError(GOOGLE_SHARE_HELP)
  }
  if (!ok || data[0] !== 0x50 || data[1] !== 0x4b) throw new SheetError(GOOGLE_SHARE_HELP)
  return data
}

// ---------------------------------------------------------------------------
// Sheets into notes

export interface SheetFiles {
  /** Paths inside the import folder */
  files: Map<string, Uint8Array>
  notes: number
  warnings: string[]
  /** The same files once the import folder is known (collections name their folder in a filter) */
  place(folder: string): Map<string, Uint8Array>
}

interface Table {
  name: string
  /** Column names as properties: cleaned, unique, never a collection's own word */
  head: string[]
  /** Column names as the sheet wrote them, for a table or CSV file */
  label: string[]
  rows: Cell[][]
  raw?: Sheet['raw']
  /** The sheet it came from, for the table layout */
  sheet?: Sheet
}

/** A sheet with only as many rows as a layout takes, past its first */
function cutSheet(sheet: Sheet, rows: number): Sheet {
  const first = sheet.rows.findIndex((r) => r.some((c) => c !== null && c !== ''))
  const keep = Math.max(0, first) + 1 + rows
  return { ...sheet, rows: sheet.rows.slice(0, keep), ...(sheet.at ? { at: sheet.at.slice(0, keep) } : {}) }
}

/** A property name YAML and Bases both read plainly */
export function propertyKey(header: string): string {
  return header
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[:#{}[\],&*!|>'"%@`]/g, '')
    .replace(/^[-?\s]+/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
}

/** The header row (the first with anything in it) and the rows under it, trimmed of empty columns */
function toTable(sheet: Sheet): Table | null {
  const filled = (r: Cell[]) => r.some((c) => c !== null && c !== '')
  const at = sheet.rows.findIndex(filled)
  if (at < 0) return null
  const header = sheet.rows[at]!
  const rows = sheet.rows.slice(at + 1).filter(filled)
  // One pass over the cells: which columns hold anything
  const used: boolean[] = header.map((c) => c !== null && c !== '')
  for (const r of rows) for (let i = 0; i < r.length; i++) if (!used[i] && r[i] !== null && r[i] !== '') used[i] = true
  const cols: number[] = []
  for (let i = 0; i < used.length; i++) if (used[i]) cols.push(i)
  const label = cols.map((i, n) => {
    const raw = header[i]
    return raw === null || raw === undefined || raw === '' ? `Column ${n + 1}` : cellText(raw)
  })
  const taken = new Set<string>()
  const head = cols.map((i, n) => {
    const raw = header[i]
    let key = propertyKey(raw === null || raw === undefined ? '' : String(raw)) || `Column ${n + 1}`
    // file. and formula. would read as something else in a collection
    if (/^(file|formula|note|this)$/i.test(key) || /^(file|formula|note)\./i.test(key)) key = `${key} (sheet)`
    const stem = key
    for (let k = 2; taken.has(key.toLowerCase()); k++) key = `${stem} ${k}`
    taken.add(key.toLowerCase())
    return key
  })
  const same = cols.length === header.length && rows.every((r) => r.length <= cols.length)
  return { name: sheet.name, head, label, rows: same ? rows : rows.map((r) => cols.map((i) => r[i] ?? null)) }
}

const cellText = (v: Cell) => (v === null ? '' : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v))

/** A column of one kind stays that kind. A mixed one becomes text, so every note's property has the same type */
function columnValues(rows: Cell[][], i: number): Cell[] {
  let kind: string | null = null
  let mixed = false
  for (const r of rows) {
    const v = r[i]
    if (v === null || v === undefined) continue
    if (kind === null) kind = typeof v
    else if (kind !== typeof v) {
      mixed = true
      break
    }
  }
  return rows.map((r) => {
    const v = r[i] ?? null
    return !mixed || v === null ? v : cellText(v)
  })
}

/** A cell as CSV writes it: quoted when it holds a separator, a quote or a line break */
const csvField = (v: Cell) => {
  const t = cellText(v)
  return /[",\r\n]/.test(t) || t !== t.trim() ? `"${t.replace(/"/g, '""')}"` : t
}

/** A table as CSV text, header first */
function toCsv(head: string[], rows: Cell[][]): string {
  const out = [head.map(csvField).join(',')]
  for (const r of rows) out.push(r.map(csvField).join(','))
  return `${out.join('\n')}\n`
}

/**
 * Sheets as files. A collection is a `.base` table plus one note per row,
 * named by the first column, with the other columns as properties. A table
 * is one note per sheet holding a Markdown table. A CSV file is one `.csv`
 * per sheet, which opens in a grid.
 */
export function sheetFiles(sheets: Sheet[], layout: SheetLayout, bookName: string): SheetFiles {
  const warnings: string[] = []
  const tables = sheets.flatMap((sheet) => {
    // A file kept unread is read now if it's wanted as notes (it's cut to fit below)
    const s = sheet.raw && layout !== 'csv' ? readCsv(dec.decode(sheet.raw.data), sheet.name, sheet.raw.ext === 'tsv') : sheet
    const t = toTable(s)
    if (t && s.raw) t.raw = s.raw
    if (t) t.sheet = s
    if (!t) warnings.push(`“${s.name}” has nothing in it, so it was left out.`)
    if (s.cut) warnings.push(`“${s.name}” is bigger than Hatch reads. The first ${MAX_ROWS.toLocaleString('en-US')} rows and ${MAX_COLS} columns came in.`)
    if (t && t.rows.length > LAYOUT_ROWS[layout]) {
      warnings.push(`“${s.name}” has ${t.rows.length.toLocaleString('en-US')} rows. Only the first ${LAYOUT_ROWS[layout].toLocaleString('en-US')} came in, so pick CSV file to bring them all.`)
      t.rows = t.rows.slice(0, LAYOUT_ROWS[layout])
      if (t.sheet) t.sheet = cutSheet(t.sheet, LAYOUT_ROWS[layout])
    }
    return t ? [t] : []
  })
  const single = tables.length === 1
  // A name of only dots would point outside the folder
  const title = (t: Table) =>
    sanitizeName(single ? bookName : t.name)
      .replace(/^\.+/, '')
      .trim() || 'Sheet'
  const taken = new Set<string>()
  const claim = (p: string) => {
    const dot = p.lastIndexOf('.')
    let out = p
    for (let i = 2; taken.has(out.toLowerCase()); i++) out = `${p.slice(0, dot)} ${i}${p.slice(dot)}`
    taken.add(out.toLowerCase())
    return out
  }

  if (layout === 'table' || layout === 'csv') {
    const files = new Map<string, Uint8Array>()
    for (const t of tables) {
      if (layout === 'csv') {
        files.set(claim(`${title(t)}.${t.raw?.ext ?? 'csv'}`), t.raw ? t.raw.data : enc.encode(toCsv(t.label, t.rows)))
        continue
      }
      // Titles, notes and tables under headings, the way the sheet reads
      files.set(claim(`${title(t)}.md`), enc.encode(sheetMarkdown(t.sheet ?? { rows: [t.label, ...t.rows] })))
    }
    return { files, notes: files.size, warnings, place: () => files }
  }

  // Collections: notes first (so the names are known), then each .base
  const notes = new Map<string, Uint8Array>()
  const bases: { path: string; folder: string; t: Table }[] = []
  for (const t of tables) {
    const basePath = claim(`${title(t)}.base`)
    // The rows' folder is named like its .base, so two sheets with one name never share a folder
    const folder = single ? '' : basePath.slice(0, -'.base'.length)
    if (folder) taken.add(folder.toLowerCase())
    const values = t.head.map((_, i) => columnValues(t.rows, i))
    const keys = t.head.map((k) => k.toLowerCase())
    for (let r = 0; r < t.rows.length; r++) {
      const first = values[0]![r] ?? null
      const firstText = cellText(first).trim()
      const stem = sanitizeName(firstText).slice(0, 120).replace(/^\.+/, '').trim() || `${t.head[0]} ${r + 1}`
      const path = claim(`${folder ? `${folder}/` : ''}${stem}.md`)
      const props: Frontmatter = {}
      for (let i = 1; i < t.head.length; i++) {
        const key = t.head[i]!
        let v = values[i]![r] ?? null
        // tags and aliases are lists in Obsidian
        if ((keys[i] === 'tags' || keys[i] === 'aliases') && typeof v === 'string') {
          const list = v
            .split(/[,;\n]/)
            .map((x) => x.trim())
            .filter(Boolean)
          props[key] = keys[i] === 'tags' ? list.map((x) => x.replace(/^#/, '').replace(/\s+/g, '-')) : list
          continue
        }
        if (typeof v === 'string' && !v.includes('\n') && v !== v.trim()) v = v.trim()
        props[key] = v
      }
      // The first column is the note's name; it stays a property too when the name had to change
      if (firstText && stem !== firstText) props[t.head[0]!] = first
      notes.set(path, enc.encode(Object.keys(props).length ? stringifyFrontmatter(props) : ''))
    }
    bases.push({ path: basePath, folder, t })
  }
  const baseText = (b: (typeof bases)[number], root: string) => {
    const where = [root, b.folder].filter(Boolean).join('/')
    const doc: YamlMap = {
      filters: { and: [`file.inFolder(${JSON.stringify(where)})`, 'file.ext == "md"'] },
      properties: { 'file.name': { displayName: b.t.head[0]! } },
      views: [{ type: 'table', name: single ? 'Table' : b.t.name, order: ['file.name', ...b.t.head.slice(1).map((h) => `note.${h}`)] }],
    }
    return enc.encode(stringifyYaml(doc))
  }
  const place = (root: string) => {
    const out = new Map<string, Uint8Array>()
    for (const b of bases) out.set(b.path, baseText(b, root))
    for (const [p, d] of notes) out.set(p, d)
    return out
  }
  return { files: place(''), notes: notes.size, warnings, place }
}

/** The most data rows in any one sheet, to pick a layout that stays fast */
export const sheetRows = (sheets: Sheet[]) => sheets.reduce((n, s) => Math.max(n, s.raw ? s.raw.rows : s.rows.filter((r) => r.some((c) => c !== null && c !== '')).length - 1), 0)

/** The layout a workbook starts in: a collection while it stays quick, else the grid */
export const defaultLayout = (sheets: Sheet[]): SheetLayout => (sheetRows(sheets) > LAYOUT_ROWS.table ? 'csv' : sheets.some((s) => !s.raw && looksLikeDocument(s)) ? 'table' : 'collection')
