import type { Cell, Merge, Sheet } from './sheets.ts'

/**
 * A sheet read the way a person reads it, for sheets laid out like a page
 * rather than one table: a title, notes, then tables under headings, often
 * with headers two or three rows deep and a first column that groups rows
 * (a training plan, a budget, a schedule). Rows with one thing in them are
 * text. A table starts at a row with several cells, its header is as deep
 * as the merged cells that start there, and a sparse first column of names
 * splits it into a table per name.
 */

type DocBlock =
  | { kind: 'text'; text: string }
  | {
      kind: 'table'
      /** The group column's header, shown above the groups */
      caption: string | null
      labels: string[]
      /** Rows, and the one-cell rows (notes) between them. A group starts at its name */
      items: ({ kind: 'row'; cells: Cell[]; group?: string } | { kind: 'note'; text: string })[]
    }

const filled = (v: Cell | undefined): v is string | number | boolean => v !== null && v !== undefined && v !== ''
const text = (v: Cell | undefined) => (v === null || v === undefined ? '' : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v))

interface Line {
  /** Row in the sheet */
  at: number
  cells: Cell[]
  /** Columns with something in them */
  cols: number[]
}

/** The blocks of a sheet, top to bottom */
function sheetBlocks(sheet: Pick<Sheet, 'rows' | 'at' | 'merges'>): DocBlock[] {
  const lines: Line[] = sheet.rows.map((cells, i) => {
    const cols: number[] = []
    for (let c = 0; c < cells.length; c++) if (filled(cells[c])) cols.push(c)
    return { at: sheet.at?.[i] ?? i, cells, cols }
  })
  const merges = sheet.merges ?? []
  const startsAt = new Map<number, Merge[]>()
  for (const m of merges) {
    const list = startsAt.get(m.r0)
    if (list) list.push(m)
    else startsAt.set(m.r0, [m])
  }

  const blocks: DocBlock[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]!
    if (!line.cols.length) {
      i++
      continue
    }
    if (line.cols.length === 1) {
      blocks.push({ kind: 'text', text: text(line.cells[line.cols[0]!]) })
      i++
      continue
    }
    // A table: its header is as deep as the merged cells that start on its first row, while those rows hold only text
    const deepest = Math.max(line.at, ...(startsAt.get(line.at) ?? []).filter((m) => m.c0 >= line.cols[0]! && m.r1 - m.r0 < 6).map((m) => m.r1))
    let h = i + 1
    while (h < lines.length && lines[h]!.at <= deepest && lines[h]!.cols.every((c) => typeof lines[h]!.cells[c] === 'string')) h++
    const head = lines.slice(i, h)
    const body: Line[] = []
    let j = h
    for (; j < lines.length; j++) {
      const next = lines[j]!
      if (!next.cols.length) continue
      if (next.cols.length > 1 && startsTable(next, head, lines[j - 1]!, startsAt)) break
      body.push(next)
    }
    // Text after the last row belongs below the table, unless it sits right under it (a rest day)
    let end = body.length
    while (end > 0 && body[end - 1]!.cols.length === 1 && !(end - 2 >= 0 && body[end - 2]!.cols.length > 1 && body[end - 1]!.at === body[end - 2]!.at + 1)) end--
    blocks.push(table(head, body.slice(0, end), merges))
    for (const rest of body.slice(end)) blocks.push({ kind: 'text', text: text(rest.cells[rest.cols[0]!]) })
    i = j
  }
  return blocks
}

/** A row starts a new table when it reads like a header: only text, and it repeats this table's header or starts merged cells after a gap */
function startsTable(line: Line, head: Line[], prev: Line, startsAt: Map<number, Merge[]>): boolean {
  if (line.cols.length < 2 || !line.cols.every((c) => typeof line.cells[c] === 'string')) return false
  const top = head[0]!
  const same = line.cols.filter((c) => c !== line.cols[0] && line.cells[c] === top.cells[c]).length
  if (same >= 2 && same * 2 >= line.cols.length - 1) return true
  return line.at > prev.at + 1 && (startsAt.get(line.at) ?? []).some((m) => m.r1 > m.r0)
}

function table(head: Line[], body: Line[], merges: Merge[]): DocBlock {
  const top = head[0]!.at
  const bottom = head[head.length - 1]!.at
  // The header's cells, with merged ones filled across their span
  const grid = new Map<number, Map<number, string>>()
  for (const line of head) grid.set(line.at, new Map(line.cols.map((c) => [c, text(line.cells[c]).replace(/\s+/g, ' ').trim()])))
  for (const m of merges) {
    if (m.r0 < top || m.r0 > bottom) continue
    const v = grid.get(m.r0)?.get(m.c0)
    if (!v) continue
    for (let r = m.r0; r <= Math.min(m.r1, bottom); r++) for (let c = m.c0; c <= m.c1; c++) grid.get(r)?.set(c, v)
  }
  const used = new Set<number>()
  for (const line of [...head, ...body]) for (const c of line.cols) used.add(c)
  const cols = [...used].sort((a, b) => a - b)
  // Each column's names, top down, without repeats
  const names = cols.map((c) => {
    const out: string[] = []
    for (const line of head) {
      const v = grid.get(line.at)?.get(c)
      if (v && out[out.length - 1] !== v) out.push(v)
    }
    return out
  })
  const leaf = names.map((n) => n[n.length - 1] ?? '')
  const labels = names.map((n, k) => {
    const own = leaf[k]!
    if (!own) return `Column ${k + 1}`
    // Load, Reps, Load, Reps reads as Set 1 Load, Set 1 Reps...
    return leaf.filter((l) => l === own).length > 1 && n.length > 1 ? `${n[n.length - 2]} ${own}` : own
  })

  const rows = body.filter((l) => l.cols.length > 1 || cols.indexOf(l.cols[0]!) > 0)
  const first = cols[0]!
  // A first column that names groups of rows: text, on the first row, on at most half of them
  const grouped =
    cols.length > 2 &&
    rows.length >= 4 &&
    filled(rows[0]!.cells[first]) &&
    rows.every((l) => !filled(l.cells[first]) || typeof l.cells[first] === 'string') &&
    rows.filter((l) => filled(l.cells[first])).length * 2 <= rows.length
  const keep = grouped ? cols.slice(1) : cols
  const items: Extract<DocBlock, { kind: 'table' }>['items'] = body.map((l) => {
    if (!rows.includes(l)) return { kind: 'note', text: text(l.cells[l.cols[0]!]) }
    const cells = keep.map((c) => l.cells[c] ?? null)
    return grouped && filled(l.cells[first]) ? { kind: 'row', cells, group: text(l.cells[first]) } : { kind: 'row', cells }
  })
  return { kind: 'table', caption: grouped ? labels[0]!.replace(/^Column \d+$/, '') || null : null, labels: grouped ? labels.slice(1) : labels, items }
}

/** Whether a sheet reads better as a page than as one table */
export function looksLikeDocument(sheet: Pick<Sheet, 'rows' | 'at' | 'merges'>): boolean {
  const blocks = sheetBlocks(sheet)
  const tables = blocks.filter((b) => b.kind === 'table')
  if (!tables.length) return false
  return blocks[0]!.kind !== 'table' || tables.length > 1 || tables.some((t) => t.caption !== null || t.items.some((r) => r.kind === 'note' || ('group' in r && r.group)))
}

// ---------------------------------------------------------------------------
// As Markdown

/** A cell in a Markdown table: one line, since a table cell can't hold a break */
const escCell = (v: Cell) =>
  text(v)
    .trim()
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/\s*\r?\n\s*/g, ' ')
/** Text that Markdown would read as something else */
const escLine = (s: string) => s.replace(/^(\s*)(#{1,6}\s|>|[-*+]\s|\d+[.)]\s|```|~~~|---+\s*$)/, '$1\\$2')

/** One cell of text: a heading when it's short and reads like one, else paragraphs with their bullets as a list */
function textBlock(s: string, level: number): string {
  const t = s.trim()
  if (t && !t.includes('\n') && t.length <= 80 && !/[.!?:,;]$/.test(t)) return `${'#'.repeat(level)} ${escLine(t)}`
  const out: string[] = []
  for (const raw of t.split(/\r?\n/)) {
    const line = raw.trim()
    const bullet = /^[●•▪◦‣∙·–-]\s*(.*)$/.exec(line)
    if (bullet) out.push(`- ${escLine(bullet[1]!)}`)
    else if (!line) {
      // Bullets a blank line apart stay one list
      if (out.length && out[out.length - 1] !== '' && !out[out.length - 1]!.startsWith('- ')) out.push('')
    } else {
      // A paragraph after a list needs a blank line, or it joins the last item
      if (out.length && out[out.length - 1]!.startsWith('- ')) out.push('')
      out.push(escLine(line))
    }
  }
  // Lines in one paragraph keep their breaks
  return out
    .join('\n')
    .replace(/\n{2,}/g, '\n\n')
    .replace(/([^\n])\n(?!- |\n)(?=[^\n])/g, (m, a: string) => (a === '' ? m : `${a}  \n`))
    .trim()
}

function markdownTable(labels: string[], rows: Cell[][]): string {
  const numeric = (i: number) => rows.every((r) => r[i] === null || r[i] === undefined || typeof r[i] === 'number') && rows.some((r) => typeof r[i] === 'number')
  const lines = [`| ${labels.map(escCell).join(' | ')} |`, `| ${labels.map((_, i) => (numeric(i) ? '--:' : '---')).join(' | ')} |`]
  for (const r of rows) lines.push(`| ${r.map(escCell).join(' | ')} |`)
  return lines.join('\n')
}

/** A sheet as one note: its text, and each table under its heading */
export function sheetMarkdown(sheet: Pick<Sheet, 'rows' | 'at' | 'merges'>): string {
  const out: string[] = []
  for (const b of sheetBlocks(sheet)) {
    if (b.kind === 'text') {
      out.push(textBlock(b.text, 2))
      continue
    }
    if (b.caption) out.push(`### ${escLine(b.caption)}`)
    let rows: Cell[][] = []
    const flush = () => {
      if (rows.length) out.push(markdownTable(b.labels, rows))
      rows = []
    }
    for (const item of b.items) {
      if (item.kind === 'note') {
        flush()
        // A note between rows (Rest day) is quieter than a heading
        const t = item.text.trim()
        out.push(!t.includes('\n') && t.length <= 80 ? `*${escLine(t).replace(/\*/g, '\\*')}*` : textBlock(t, 4))
        continue
      }
      if (item.group) {
        flush()
        out.push(`${b.caption ? '####' : '###'} ${escLine(item.group)}`)
      }
      rows.push(item.cells)
    }
    flush()
  }
  return `${out.filter(Boolean).join('\n\n')}\n`
}
