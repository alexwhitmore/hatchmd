import type { Block, Inline, MarkdownDocument } from './ast.ts'
import { linedUp, parseBlocks } from './block.ts'
import { serializeInline } from './inline.ts'

const indentLines = (text: string, first: string, rest: string) =>
  text
    .split('\n')
    .map((l, i) => (i === 0 ? first + l : l === '' ? '' : rest + l))
    .join('\n')

/** A heading's runs on one line: breaks become spaces, and no spaces at either end */
function headingLine(content: Inline[]): Inline[] {
  const runs = content.map((n): Inline => (n.type === 'hardBreak' || n.type === 'softBreak' ? { type: 'text', text: ' ', marks: [] } : n))
  while (runs[0]?.type === 'text' && !runs[0].text.trim()) runs.shift()
  while (runs.at(-1)?.type === 'text' && !(runs.at(-1) as { text: string }).text.trim()) runs.pop()
  const first = runs[0]
  if (first?.type === 'text') runs[0] = { ...first, text: first.text.trimStart() }
  const last = runs.at(-1)
  if (last?.type === 'text') runs[runs.length - 1] = { ...last, text: last.text.trimEnd() }
  return runs
}

/** Serialize one block to Markdown in Hatch's canonical style. */
export function serializeBlock(block: Block): string {
  switch (block.type) {
    case 'paragraph':
      return serializeInline(block.content)
    case 'heading': {
      // A heading is one line, so its line breaks become spaces. Spaces at either end go before
      // writing, so the first real text is the one escaped as the start of the line.
      const text = serializeInline(headingLine(block.content)).replace(/\n/g, ' ')
      // A `-` underline under a line with a pipe reads back as a table, so that one is written with #
      if (block.setext && block.level <= 2 && !(block.setext === '-' && text.includes('|'))) return `${text}\n${(block.setext === '=' ? '=' : '-').repeat(Math.max(3, text.length))}`
      // A closing run of # after a space would read as the heading's closing sequence
      return `${'#'.repeat(block.level)} ${text.trimEnd().replace(/(^|\s)(#+)$/, '$1\\$2')}`.trimEnd()
    }
    case 'code': {
      let fence = block.fence || '```'
      while (block.text.includes(fence)) fence += fence[0]
      return `${fence}${block.lang}\n${block.text}${block.text ? '\n' : ''}${fence}`
    }
    case 'math':
      return `$$\n${block.text}\n$$`
    case 'hr':
      return block.raw.trim() || '---'
    case 'raw':
      return block.text
    case 'table': {
      const cell = (c: Parameters<typeof serializeInline>[0]) =>
        serializeInline(c)
          .replace(/\n/g, ' ')
          .replace(/(?<!\\)\|/g, '\\|')
      const line = (cells: string[]) => `| ${cells.join(' | ')} |`
      const [head = [], ...body] = block.rows
      const headCells = head.map(cell)
      const dashes = tableDashes(block.widths, block.align, headCells)
      const delim = block.align.map((a, i) => {
        const d = '-'.repeat(dashes[i] ?? 3)
        return a === 'center' ? `:${d}:` : a === 'right' ? `${d}:` : a === 'left' ? `:${d}` : d
      })
      return [line(headCells), line(delim), ...body.map((r) => line(r.map(cell)))].join('\n')
    }
    case 'quote': {
      const head = block.callout ? `[!${block.callout.kind}]${block.callout.fold}${block.callout.title ? ' ' + block.callout.title : ''}` : null
      const body = serializeBlocks(block.children, false)
      const text = head !== null ? (body ? `${head}\n${body}` : head) : body
      return text
        .split('\n')
        .map((l) => (l === '' ? '>' : `> ${l}`))
        .join('\n')
    }
    case 'list': {
      const sep = block.tight ? '\n' : '\n\n'
      return block.items
        .map((item, i) => {
          const marker = block.ordered ? `${block.start + i}${block.marker}` : block.marker
          const task = item.checked === null ? '' : `[${item.checked ? 'x' : ' '}] `
          const body = serializeBlocks(item.children, block.tight)
          const pad = ' '.repeat(marker.length + 1)
          return indentLines(body, `${marker} ${task}`, pad).trimEnd()
        })
        .join(sep)
    }
  }
}

function serializeBlocks(blocks: Block[], tight: boolean): string {
  return blocks.map(serializeBlock).join(tight ? '\n' : '\n\n')
}

/** Canonical form of a block's source, used to detect "unchanged" blocks. */
export function canonicalize(src: string): string {
  return serializeBlocks(parseBlocks(src), false)
}

/**
 * Serialize a document. Blocks whose content still matches their original
 * source are emitted verbatim, so untouched notes round-trip byte for byte.
 */
export function serializeDocument(doc: MarkdownDocument): string {
  let out = doc.frontmatter ?? ''
  for (const sb of doc.blocks) {
    const fresh = serializeBlock(sb.block)
    const text = sb.src && canonicalize(sb.src) === fresh ? sb.src : fresh
    out += sb.gap + text
  }
  return out + doc.trailing
}

/**
 * The dashes under each header cell. Even columns get `---`. Set widths become
 * that many dashes (at least three), kept from lining up exactly with the header
 * cells, which would read back as a formatter's padding
 */
function tableDashes(widths: number[] | undefined, align: (string | null)[], head: string[]): number[] {
  const columns = align.length
  if (!widths?.length || widths.every((w) => w === widths[0])) return []
  const mean = Math.round(widths.reduce((a, b) => a + b, 0) / widths.length)
  const out = Array.from({ length: columns }, (_, i) => Math.max(3, Math.round(widths[i] ?? mean)))
  if (out.every((n) => n === out[0])) return []
  // The cells as written: one space each side, colons for alignment
  const colons = (i: number) => (align[i] === 'center' ? 2 : align[i] ? 1 : 0)
  const delimSegs = () => out.map((n, i) => ' '.repeat(n + colons(i) + 2))
  if (
    head.length === columns &&
    linedUp(
      head.map((c) => ` ${c} `),
      delimSegs(),
    )
  ) {
    const k = out.indexOf(Math.max(...out))
    out[k] = out[k]! + 1
  }
  return out
}
