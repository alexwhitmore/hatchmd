// Markdown AST <-> ProseMirror document. Top-level nodes carry their original
// source (`src`) and leading whitespace (`gap`) so untouched blocks are saved
// byte for byte.

import { type Block, type Inline, type Mark as MdMark, type MarkdownDocument, canonicalize, parseDocument, reviseSource, serializeBlock } from '@hatch/markdown'
import { Fragment, type Mark, type Node, type Schema } from 'prosemirror-model'

// -- Markdown -> ProseMirror ---------------------------------------------------

function pmMarks(schema: Schema, marks: MdMark[]): Mark[] {
  return marks.map((m) => {
    switch (m.type) {
      case 'link':
        return schema.marks.link!.create({ href: m.href, title: m.title ?? null })
      default:
        return schema.marks[m.type]!.create()
    }
  })
}

function inlineToPM(schema: Schema, nodes: Inline[]): Node[] {
  const out: Node[] = []
  for (const n of nodes) {
    switch (n.type) {
      case 'text':
        if (n.text) out.push(schema.text(n.text, pmMarks(schema, n.marks)))
        break
      case 'wikilink':
        out.push(schema.nodes.wikilink!.create({ target: n.target, alias: n.alias ?? null, embed: n.embed }, null, pmMarks(schema, n.marks)))
        break
      case 'image':
        out.push(schema.nodes.image!.create({ src: n.src, alt: n.alt, title: n.title ?? null }, null, pmMarks(schema, n.marks)))
        break
      case 'hardBreak':
        out.push(schema.nodes.hard_break!.create({ style: n.style }))
        break
      case 'softBreak':
        out.push(schema.nodes.soft_break!.create())
        break
    }
  }
  return out
}

/** Convert one parsed Markdown block into a ProseMirror node. `src` and `gap` keep the original text so unchanged blocks write back byte for byte. */
export function blockToPM(schema: Schema, b: Block, src = '', gap = ''): Node {
  const s = { src, gap }
  const n = schema.nodes
  switch (b.type) {
    case 'paragraph':
      return n.paragraph!.create(s, inlineToPM(schema, b.content))
    case 'heading':
      return n.heading!.create({ ...s, level: b.level, setext: b.setext ?? null }, inlineToPM(schema, b.content))
    case 'code':
      return n.code_block!.create({ ...s, lang: b.lang, fence: b.fence }, b.text ? schema.text(b.text) : null)
    case 'math':
      return n.math_block!.create(s, b.text ? schema.text(b.text) : null)
    case 'raw':
      return n.raw_block!.create({ ...s, kind: b.kind }, b.text ? schema.text(b.text) : null)
    case 'hr':
      return n.horizontal_rule!.create({ ...s, raw: b.raw })
    case 'quote': {
      const kids = b.children.map((c) => blockToPM(schema, c))
      return n.blockquote!.create({ ...s, callout: b.callout ?? null }, kids.length ? kids : [n.paragraph!.create()])
    }
    case 'table':
      return n.table!.create(
        s,
        b.rows.map((row, r) =>
          n.table_row!.create(
            null,
            row.map((cell, c) =>
              (r === 0 ? n.table_header! : n.table_cell!).create(
                { align: b.align[c] ?? null, ...(r === 0 && b.widths ? { width: b.widths[c] ?? null } : {}) },
                n.paragraph!.create(null, inlineToPM(schema, cell)),
              ),
            ),
          ),
        ),
      )
    case 'list':
      return n.list!.create(
        { ...s, ordered: b.ordered, start: b.start, marker: b.marker, tight: b.tight },
        b.items.map((it) => {
          let kids = it.children.map((c) => blockToPM(schema, c))
          // ProseMirror list items must start with a paragraph; mark a filler one so it isn't saved
          if (!kids.length || kids[0]!.type !== n.paragraph) kids = [n.paragraph!.create({ synthetic: true }), ...kids]
          return n.list_item!.create({ checked: it.checked }, kids)
        }),
      )
  }
}

/** Parts of a file that sit outside the editor document, kept so saving does not change them. */
export interface DocMeta {
  /** Raw frontmatter block with its --- fences, or null */
  frontmatter: string | null
  /** Whitespace after the last block */
  trailing: string
  /** The source was empty, so the note is being written for the first time */
  isNew?: boolean
  /** Line ending of the file; edited blocks are written with it */
  eol?: '\n' | '\r\n'
}

/** Parse Markdown into an editor document plus the `DocMeta` needed to write it back. */
export function markdownToPM(schema: Schema, md: string): { doc: Node; meta: DocMeta } {
  const parsed = parseDocument(md)
  const blocks = parsed.blocks.map((sb) => blockToPM(schema, sb.block, sb.src, sb.gap))
  if (!blocks.length) blocks.push(schema.nodes.paragraph!.create())
  const crlf = (md.match(/\r\n/g) ?? []).length
  const lf = (md.match(/\n/g) ?? []).length - crlf
  return { doc: schema.nodes.doc!.create(null, blocks), meta: { frontmatter: parsed.frontmatter, trailing: parsed.trailing, isNew: !md.trim(), eol: crlf > lf ? '\r\n' : '\n' } }
}

// -- ProseMirror -> Markdown ---------------------------------------------------

/** Marks Markdown can write. A mark an extension adds (underline, say) has no syntax, so its text is saved without it */
const MD_MARKS = new Set<string>(['strong', 'em', 'strike', 'highlight', 'code', 'raw'] satisfies MdMark['type'][])

function mdMarks(marks: readonly Mark[]): MdMark[] {
  return marks.flatMap((m): MdMark[] =>
    m.type.name === 'link'
      ? [{ type: 'link', href: m.attrs.href as string, ...(m.attrs.title ? { title: m.attrs.title as string } : {}) }]
      : MD_MARKS.has(m.type.name)
        ? [{ type: m.type.name } as MdMark]
        : [],
  )
}

/** The attributes the editor's own nodes carry (schema.ts), as Markdown types */
interface Attrs {
  target: string
  alias: string | null
  embed: boolean
  src: string | null
  alt: string | null
  title: string | null
  style: 'spaces' | 'backslash'
  level: number
  setext: '=' | '-' | null
  lang: string | null
  fence: string
  kind: 'table' | 'html' | 'def' | 'indent'
  raw: string
  callout: Extract<Block, { type: 'quote' }>['callout'] | null
  align: 'left' | 'center' | 'right' | null
  width: unknown
  synthetic: boolean
  checked: boolean | null
  ordered: boolean
  start: number
  marker: string
  tight: boolean
  gap: string | null
}
const attrs = (n: Node) => n.attrs as Partial<Attrs>

function inlineFromPM(node: Node): Inline[] {
  const out: Inline[] = []
  node.forEach((child) => {
    const ca = attrs(child)
    switch (child.type.name) {
      case 'text': {
        const marks = mdMarks(child.marks)
        const last = out[out.length - 1]
        if (last?.type === 'text' && JSON.stringify(last.marks) === JSON.stringify(marks)) last.text += child.text!
        else out.push({ type: 'text', text: child.text!, marks })
        break
      }
      case 'wikilink':
        out.push({
          type: 'wikilink',
          target: ca.target ?? '',
          ...(ca.alias != null ? { alias: ca.alias } : {}),
          embed: !!ca.embed,
          marks: mdMarks(child.marks),
        })
        break
      case 'image':
        out.push({ type: 'image', src: ca.src ?? '', alt: ca.alt ?? '', ...(ca.title ? { title: ca.title } : {}), marks: mdMarks(child.marks) })
        break
      case 'hard_break':
        out.push({ type: 'hardBreak', style: ca.style ?? 'spaces' })
        break
      case 'soft_break':
        out.push({ type: 'softBreak' })
        break
    }
  })
  return out
}

/** Convert a ProseMirror node back into a Markdown block. The reverse of `blockToPM`. */
export function blockFromPM(node: Node): Block {
  const a = attrs(node)
  switch (node.type.name) {
    case 'paragraph':
      return { type: 'paragraph', content: inlineFromPM(node) }
    case 'heading':
      return { type: 'heading', level: a.level ?? 1, content: inlineFromPM(node), ...(a.setext ? { setext: a.setext } : {}) }
    case 'code_block':
      return { type: 'code', lang: a.lang ?? '', text: node.textContent, fence: a.fence || '```' }
    case 'math_block':
      return { type: 'math', text: node.textContent }
    case 'raw_block':
      return { type: 'raw', kind: a.kind ?? 'html', text: node.textContent }
    case 'horizontal_rule':
      return { type: 'hr', raw: a.raw || '---' }
    case 'blockquote': {
      const children: Block[] = []
      node.forEach((c) => children.push(blockFromPM(c)))
      return { type: 'quote', children: dropEmpty(children), ...(a.callout ? { callout: a.callout } : {}) }
    }
    case 'table': {
      const rows: Inline[][][] = []
      const align: ('left' | 'center' | 'right' | null)[] = []
      const set: (number | null)[] = []
      node.forEach((row, _o, r) => {
        const cells: Inline[][] = []
        row.forEach((cell, _o2, c) => {
          const cellAttrs = attrs(cell)
          if (r === 0) align[c] = cellAttrs.align ?? null
          if (r === 0) set[c] = typeof cellAttrs.width === 'number' ? cellAttrs.width : null
          cells.push(cell.firstChild ? inlineFromPM(cell.firstChild) : [])
        })
        rows.push(cells)
      })
      const width = Math.max(...rows.map((r) => r.length), 1)
      for (const r of rows) while (r.length < width) r.push([])
      while (align.length < width) align.push(null)
      const widths = columnWidths(set, width)
      return widths ? { type: 'table', align, rows, widths } : { type: 'table', align, rows }
    }
    case 'list': {
      const items: { checked: boolean | null; children: Block[] }[] = []
      node.forEach((item) => {
        const children: Block[] = []
        item.forEach((c) => children.push(blockFromPM(c)))
        const first = item.firstChild
        const dropFiller = !!(first && attrs(first).synthetic) && first.content.size === 0 && item.childCount > 1
        items.push({ checked: attrs(item).checked ?? null, children: children.filter((c, i) => (i === 0 ? !dropFiller : !isEmpty(c))) })
      })
      return { type: 'list', ordered: !!a.ordered, start: a.start ?? 1, marker: a.marker ?? '-', tight: !!a.tight, items }
    }
    default: {
      // Nodes added by plugins say how to save themselves; otherwise keep their text
      const toMd = (node.type.spec as { toMarkdown?: (n: Node) => string }).toMarkdown
      if (toMd) return { type: 'raw', kind: 'html', text: toMd(node) }
      if (node.isTextblock) return { type: 'paragraph', content: inlineFromPM(node) }
      return { type: 'raw', kind: 'html', text: node.textContent }
    }
  }
}

const isEmpty = (b: Block) => b.type === 'paragraph' && b.content.length === 0
const dropEmpty = (bs: Block[]) => bs.filter((b) => !isEmpty(b))

const canonCache = new Map<string, string>()
function canon(src: string): string {
  let c = canonCache.get(src)
  if (c === undefined) {
    c = canonicalize(src)
    if (canonCache.size > 2000) canonCache.clear()
    canonCache.set(src, c)
  }
  return c
}

const blockCache = new WeakMap<Node, { block: Block; fresh: string; empty: boolean; verbatim: boolean; text: string }>()

const SOAKS = new Set(['paragraph', 'list', 'blockquote', 'table'])

/** Serialize the editor document back to Markdown. */
export function pmToMarkdown(doc: Node, meta: DocMeta): string {
  const md: MarkdownDocument = { frontmatter: meta.frontmatter, blocks: [], trailing: meta.trailing }
  let out = meta.frontmatter ?? ''
  let prevType: string | null = null
  let prevVerbatim = false
  let first = true
  doc.forEach((node) => {
    // Unchanged blocks are the same node objects between saves, so their
    // serialization is cached; a save costs O(edited blocks), not O(note)
    let hit = blockCache.get(node)
    if (!hit) {
      const block = blockFromPM(node)
      const fresh = isEmpty(block) ? '' : serializeBlock(block)
      const src: string = attrs(node).src ?? ''
      const verbatim = !!src && !isEmpty(block) && canon(src) === fresh
      // A changed block keeps the lines and markers of its source that the change didn't touch
      hit = { block, fresh, empty: isEmpty(block), verbatim, text: verbatim || !src || isEmpty(block) ? fresh : reviseSource(src, fresh) }
      blockCache.set(node, hit)
    }
    const { block, text, verbatim } = hit
    if (hit.empty) return
    const src: string = attrs(node).src ?? ''
    let gap: string = attrs(node).gap ?? ''
    const original = gap
    if (first) {
      if (!(verbatim && gap.trim() === '')) gap = meta.frontmatter ? gap.replace(/[^\n]/g, '') : ''
    } else {
      const newlines = (gap.match(/\n/g) ?? []).length
      // Untouched neighbours keep their original spacing exactly
      const keep = verbatim && prevVerbatim && gap.trim() === '' && newlines >= 1
      if (!keep) {
        if (!(newlines >= 1 && gap.trim() === '')) gap = '\n\n'
        // a single newline after a paragraph-like block would merge the two
        else if (newlines < 2 && prevType && SOAKS.has(prevType)) gap = '\n\n'
      }
    }
    const eol = meta.eol === '\r\n'
    // A gap written anew (after a block moved, say) takes the file's line endings, even beside an untouched block
    out += (eol && (!verbatim || gap !== original) ? gap.replace(/\r?\n/g, '\r\n') : gap) + (verbatim ? src : eol ? text.replace(/\n/g, '\r\n') : text)
    md.blocks.push({ block, src, gap })
    prevType = node.type.name
    prevVerbatim = verbatim
    first = false
  })
  // Only properties, or only whitespace: keep the file's own ending
  if (md.blocks.length === 0) return (meta.frontmatter ?? '') + (meta.trailing ?? '')
  // Keep the file's own ending; only brand-new notes get a final newline
  return out + (meta.trailing || (meta.isNew ? (meta.eol ?? '\n') : ''))
}

/** Parse Markdown into a fragment for pasting. */
export function markdownToFragment(schema: Schema, md: string): Fragment {
  const parsed = parseDocument(md)
  return Fragment.from(parsed.blocks.map((sb) => blockToPM(schema, sb.block)))
}

/** Serialize a fragment (a copied selection) to Markdown. */
export function fragmentToMarkdown(frag: Fragment): string {
  const parts: string[] = []
  frag.forEach((n) => {
    if (n.isBlock) parts.push(serializeBlock(blockFromPM(n)))
    else parts.push(n.textContent)
  })
  return parts.join(frag.firstChild?.isBlock ? '\n\n' : '')
}

/**
 * A table's column widths, from its header cells. A column without one (just
 * added) gets the average of the others. Even widths are no widths
 */
export function columnWidths(set: readonly (number | null)[], columns: number): number[] | undefined {
  const known = set.filter((w): w is number => w !== null && w > 0)
  if (!known.length) return undefined
  const mean = Math.round(known.reduce((a, b) => a + b, 0) / known.length)
  const out = Array.from({ length: columns }, (_, i) => {
    const w = set[i]
    return w !== null && w !== undefined && w > 0 ? w : mean
  })
  return out.every((w) => w === out[0]) ? undefined : out
}
