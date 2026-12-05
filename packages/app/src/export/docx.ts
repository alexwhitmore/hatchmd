import { claims, parseBlock, type RenderContext } from '@hatch/blocks'
import { parseHtml, type HNode } from '@hatch/import'
import { type Block, type Inline, type ListItem, type Mark, parseDocument, isImage, isVideo, parseImageLabel } from '@hatch/markdown'
import { parseField } from '@hatch/publish'
import type * as Docx from 'docx'

/**
 * A note as a Word document. Built from the Markdown tree, not from HTML,
 * so headings are real Word headings, lists are real lists and tables are
 * real tables. The `docx` library is loaded only when someone exports.
 */

export interface DocxImage {
  data: Uint8Array
  type: 'png' | 'jpg' | 'gif' | 'bmp'
  /** Size in pixels */
  width: number
  height: number
}

export interface DocxOptions {
  /** The note's name. Becomes the document title, and a title line when the note doesn't start with a heading */
  title?: string
  /** An image in the vault, by the path or name the note uses. Null leaves it out */
  image?(src: string): Promise<DocxImage | null>
  /** Numbers from a collection, for ```chart blocks with `collection:` */
  collection?: RenderContext['collection']
}

// Sizes are in twips (1/20 of a point). The page is A4 with one inch margins
const PAGE_WIDTH = 11906
/** The last part of a path, as a person reads it */
const fileName = (src: string) => {
  const last = src.split(/[?#]/)[0]!.split('/').pop() ?? src
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}
const MARGIN = 1440
const CONTENT = PAGE_WIDTH - 2 * MARGIN
/** One CSS pixel at 96 per inch */
const PX = 15
const SHADE = 'F2F2F2'
const LINE = 'BFBFBF'
const MONO = 'Consolas'
const BULLETS = 'hatch-bullets'

interface Ctx {
  /** Left indent of the text */
  indent: number
  /** Inside a quote: a line down the left side */
  quote: boolean
  /** How many lists deep */
  depth: number
  /** Less room below each paragraph (tight lists, table cells) */
  tight: boolean
  /** Width left for tables and images, less the indent */
  width: number
}

type Child = Docx.Paragraph | Docx.Table
type Run = Docx.ParagraphChild
interface RunStyle {
  bold?: boolean
  italics?: boolean
}

/** Read the pixel size and kind of a PNG, JPEG, GIF or BMP from its first bytes */
export function imageInfo(data: Uint8Array): { type: DocxImage['type']; width: number; height: number } | null {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (data.length > 24 && v.getUint32(0) === 0x89504e47) return { type: 'png', width: v.getUint32(16), height: v.getUint32(20) }
  if (data.length > 10 && data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46) return { type: 'gif', width: v.getUint16(6, true), height: v.getUint16(8, true) }
  if (data.length > 26 && data[0] === 0x42 && data[1] === 0x4d) return { type: 'bmp', width: Math.abs(v.getInt32(18, true)), height: Math.abs(v.getInt32(22, true)) }
  if (data.length > 4 && data[0] === 0xff && data[1] === 0xd8) {
    // JPEG: walk the segments to the frame header, which holds the size
    let o = 2
    while (o + 9 < data.length && data[o] === 0xff) {
      const marker = data[o + 1]!
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { type: 'jpg', width: v.getUint16(o + 7), height: v.getUint16(o + 5) }
      o += 2 + v.getUint16(o + 2)
    }
  }
  return null
}

/** A picture's words and width ("Alt|center|300"); its alignment doesn't carry into Word */
const splitWidth = (text: string, kind: 'alt' | 'alias'): { text: string; width: number | null } => parseImageLabel(text, kind)
const isWebLink = (href: string) => /^(https?:\/\/|mailto:)/i.test(href.trim())
const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v).trim() : '')
const htmlText = (n: HNode): string => (n.tag === '#text' ? (n.text ?? '') : n.tag === 'script' || n.tag === 'style' ? '' : n.children.map(htmlText).join(n.tag === '#root' ? '\n' : ''))

/** Build the document. Use `docxBlob` for the file itself */
async function noteToDocx(markdown: string, opts: DocxOptions = {}): Promise<Docx.Document> {
  const docx = await import('docx')
  const { AlignmentType, BorderStyle, Document, ExternalHyperlink, HeadingLevel, ImageRun, LevelFormat, LineRuleType, Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, WidthType } = docx
  const blocks = parseDocument(markdown).blocks.map((b) => b.block)
  /** One numbering definition per numbered list, so each starts where the note says */
  const numbered: { reference: string; start: number }[] = []
  const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6]
  const shade = (fill = SHADE) => ({ type: ShadingType.CLEAR, color: 'auto', fill })
  const hair = { style: BorderStyle.SINGLE, size: 4, color: LINE }

  const para = (children: Run[], ctx: Ctx, extra: Docx.IParagraphOptions = {}): Docx.Paragraph =>
    new Paragraph({
      children,
      ...(ctx.indent ? { indent: { left: ctx.indent } } : {}),
      ...(ctx.quote ? { border: { left: { style: BorderStyle.SINGLE, size: 18, color: LINE, space: 8 } } } : {}),
      ...(ctx.tight ? { spacing: { after: 60 } } : {}),
      ...extra,
    })

  const textRun = (text: string, marks: Mark[], style: RunStyle): Docx.TextRun => {
    const has = (t: Mark['type']) => marks.some((m) => m.type === t)
    const code = has('code')
    return new TextRun({
      text,
      ...(style.bold || has('strong') ? { bold: true } : {}),
      ...(style.italics || has('em') ? { italics: true } : {}),
      ...(has('strike') ? { strike: true } : {}),
      ...(has('highlight') ? { highlight: 'yellow' as const } : {}),
      ...(code ? { font: MONO, shading: shade() } : {}),
      ...(marks.some((m) => m.type === 'link' && isWebLink(m.href)) ? { style: 'Hyperlink' } : {}),
    })
  }

  const picture = async (src: string, alt: string, ctx: Ctx, kind: 'alt' | 'alias'): Promise<Run | null> => {
    const { text, width } = splitWidth(alt, kind)
    let img: DocxImage | null = null
    try {
      img = (await opts.image?.(src)) ?? null
    } catch {
      img = null
    }
    if (!img || !img.width || !img.height) return null
    const max = Math.floor(ctx.width / PX)
    const w = Math.max(1, Math.min(width ?? img.width, max))
    return new ImageRun({
      type: img.type,
      data: img.data,
      transformation: { width: w, height: Math.max(1, Math.round((img.height * w) / img.width)) },
      altText: { name: text || src, title: text || src, description: text },
    })
  }

  const inline = async (items: Inline[], ctx: Ctx, style: RunStyle = {}): Promise<Run[]> => {
    const out: Run[] = []
    const linked = (run: Run, marks: Mark[]) => {
      const link = marks.find((m): m is Mark & { type: 'link' } => m.type === 'link')
      out.push(link && isWebLink(link.href) ? new ExternalHyperlink({ link: link.href.trim(), children: [run] }) : run)
    }
    for (const n of items) {
      switch (n.type) {
        case 'text':
          if (n.text) linked(textRun(n.text, n.marks, style), n.marks)
          break
        case 'softBreak':
          out.push(new TextRun(' '))
          break
        case 'hardBreak':
          out.push(new TextRun({ break: 1 }))
          break
        case 'image': {
          const web = /^[a-z][\w+.-]*:/i.test(n.src)
          const img = web ? null : await picture(n.src, n.alt, ctx, 'alt')
          const label = splitWidth(n.alt, 'alt').text
          if (img) out.push(img)
          // Word can't play a video from the vault: its name stands in
          else if (!web && isVideo(n.src)) out.push(textRun(`Video: ${label || fileName(n.src)}`, n.marks, { ...style, italics: true }))
          // A picture on the web isn't fetched: its address stands in for it
          else if (web && isWebLink(n.src)) out.push(new ExternalHyperlink({ link: n.src, children: [new TextRun({ text: label || n.src, style: 'Hyperlink' })] }))
          else if (label) out.push(textRun(label, n.marks, { ...style, italics: true }))
          break
        }
        case 'wikilink': {
          const target = n.target.split('|')[0]!.trim()
          if (n.embed && isVideo(target)) {
            out.push(textRun(`Video: ${splitWidth(n.alias ?? '', 'alias').text || fileName(target)}`, n.marks, { ...style, italics: true }))
            break
          }
          if (n.embed && isImage(target)) {
            const img = await picture(target, n.alias ?? '', ctx, 'alias')
            if (img) out.push(img)
            break
          }
          const label = n.alias ?? target.replace(/#.*$/, '').split('/').pop()!.replace(/\.md$/, '')
          out.push(textRun(label || target, n.marks, style))
          break
        }
      }
    }
    return out
  }

  /** Code, math and anything kept as written: monospace on light shading */
  const codeBlock = (text: string, ctx: Ctx): Docx.Paragraph => {
    const lines = text.replace(/\n$/, '').split('\n')
    return para(
      lines.map((l, i) => new TextRun({ text: l, font: MONO, size: 20, ...(i ? { break: 1 } : {}) })),
      ctx,
      { shading: shade(), alignment: AlignmentType.LEFT },
    )
  }

  const tableOf = (rows: Run[][][], align: (string | null)[], ctx: Ctx): Docx.Table => {
    const cols = Math.max(1, ...rows.map((r) => r.length))
    const width = Math.max(ctx.width, cols * 400)
    const col = Math.floor(width / cols)
    const alignment = (i: number) => (align[i] === 'center' ? AlignmentType.CENTER : align[i] === 'right' ? AlignmentType.RIGHT : AlignmentType.LEFT)
    return new Table({
      width: { size: width, type: WidthType.DXA },
      columnWidths: Array.from({ length: cols }, () => col),
      ...(ctx.indent ? { indent: { size: ctx.indent, type: WidthType.DXA } } : {}),
      borders: { top: hair, bottom: hair, left: hair, right: hair, insideHorizontal: hair, insideVertical: hair },
      rows: rows.map(
        (r, ri) =>
          new TableRow({
            tableHeader: ri === 0,
            cantSplit: true,
            children: Array.from(
              { length: cols },
              (_, ci) =>
                new TableCell({
                  width: { size: col, type: WidthType.DXA },
                  margins: { top: 60, bottom: 60, left: 100, right: 100 },
                  ...(ri === 0 ? { shading: shade() } : {}),
                  children: [new Paragraph({ children: r[ci] ?? [], alignment: alignment(ci), spacing: { after: 0 } })],
                }),
            ),
          }),
      ),
    })
  }

  const list = async (b: Block & { type: 'list' }, ctx: Ctx): Promise<Child[]> => {
    const out: Child[] = []
    let reference = BULLETS
    if (b.ordered) {
      reference = `hatch-numbered-${numbered.length + 1}`
      numbered.push({ reference, start: Number.isFinite(b.start) ? b.start : 1 })
    }
    const level = Math.min(ctx.depth, 8)
    // The marker hangs to the left of the text, and nested lists start under the text
    const text: Ctx = { ...ctx, indent: ctx.indent + 720, width: ctx.width - 720, depth: ctx.depth + 1, tight: b.tight }
    const nested: Ctx = { ...text, indent: ctx.indent + 360, width: ctx.width - 360 }
    const first = (it: ListItem, runs: Run[]) =>
      it.checked === null
        ? para(runs, text, { numbering: { reference, level }, indent: { left: text.indent, hanging: 360 } })
        : para([new TextRun(`${it.checked ? '☑' : '☐'}\t`), ...runs], text, { indent: { left: text.indent, hanging: 360 }, tabStops: [{ type: 'left', position: text.indent }] })
    for (const it of b.items) {
      const [head, ...rest] = it.children
      if (head?.type === 'paragraph') out.push(first(it, await inline(head.content, text)))
      else {
        out.push(first(it, []))
        if (head) rest.unshift(head)
      }
      for (const c of rest) out.push(...(await block(c, c.type === 'list' ? nested : text)))
    }
    return out
  }

  /** A callout: one shaded, bordered box with its title in bold */
  const callout = async (b: Block & { type: 'quote' }, ctx: Ctx): Promise<Child[]> => {
    const c = b.callout!
    const title = c.title || c.kind[0]!.toUpperCase() + c.kind.slice(1)
    const pad = 160
    const inner: Ctx = { indent: 0, quote: false, depth: 0, tight: false, width: ctx.width - 2 * pad }
    const body = await blockList(b.children, inner)
    const children: Child[] = [new Paragraph({ children: [new TextRun({ text: title, bold: true })], keepNext: body.length > 0, spacing: { after: body.length ? 80 : 0 } }), ...body]
    // Word wants a cell to end with a paragraph
    if (children[children.length - 1] instanceof Table) children.push(new Paragraph({ children: [], spacing: { after: 0 } }))
    return [
      new Table({
        width: { size: ctx.width, type: WidthType.DXA },
        columnWidths: [ctx.width],
        ...(ctx.indent ? { indent: { size: ctx.indent, type: WidthType.DXA } } : {}),
        borders: { top: hair, bottom: hair, left: hair, right: hair },
        rows: [new TableRow({ children: [new TableCell({ width: { size: ctx.width, type: WidthType.DXA }, shading: shade(), margins: { top: 100, bottom: 100, left: pad, right: pad }, children })] })],
      }),
      // Space below the box, which tables don't have
      new Paragraph({ children: [], spacing: { after: 0, line: 120 } }),
    ]
  }

  /** Components: each becomes the plainest thing that says the same */
  const component = async (lang: string, src: string, ctx: Ctx): Promise<Child[] | null> => {
    const p = parseBlock(lang, src)
    if (p.diagnostics.some((d) => d.severity === 'error')) return null
    const d = p.data
    switch (lang) {
      case 'toc':
        return []
      case 'progress': {
        const title = str(d.title) || str(d.label) || 'Progress'
        return [para([new TextRun(`${title}: ${str(d.value)} of ${str(d.max) || '100'}`)], ctx)]
      }
      case 'button': {
        const label = str(d.text)
        const link = str(d.link)
        if (!label) return []
        return [para([isWebLink(link) ? new ExternalHyperlink({ link, children: [new TextRun({ text: label, style: 'Hyperlink' })] }) : new TextRun(label)], ctx)]
      }
      case 'columns': {
        // A Word page has no columns here: they follow one another
        const out: Child[] = []
        for (const col of p.tabs)
          out.push(
            ...(await blockList(
              parseDocument(col.body).blocks.map((x) => x.block),
              ctx,
            )),
          )
        return out
      }
      case 'tabs':
      case 'steps': {
        const out: Child[] = []
        for (const [i, tab] of p.tabs.entries()) {
          out.push(para([new TextRun({ text: lang === 'steps' ? `${i + 1}. ${tab.title}` : tab.title, bold: true })], ctx, { keepNext: true }))
          out.push(
            ...(await blockList(
              parseDocument(tab.body).blocks.map((x) => x.block),
              ctx,
            )),
          )
        }
        return out
      }
      case 'cards': {
        const out: Child[] = []
        for (const raw of Array.isArray(d.items) ? d.items : []) {
          const m = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
          const title = str(m.title)
          const link = str(m.link)
          if (!title) continue
          const head = isWebLink(link) ? new ExternalHyperlink({ link, children: [new TextRun({ text: title, style: 'Hyperlink', bold: true })] }) : new TextRun({ text: title, bold: true })
          out.push(para([head, ...(str(m.text) ? [new TextRun(`: ${str(m.text)}`)] : [])], ctx))
        }
        return out
      }
      case 'form': {
        const fields = (Array.isArray(d.fields) ? d.fields : []).map((f) => parseField(str(f))).filter((f) => f !== null)
        const out: Child[] = []
        if (str(d.title)) out.push(para([new TextRun({ text: str(d.title), bold: true })], ctx, { keepNext: true }))
        const text: Ctx = { ...ctx, indent: ctx.indent + 720, tight: true }
        for (const f of fields)
          out.push(
            para([new TextRun(f.required ? `${f.label} (required)` : f.label)], text, {
              numbering: { reference: BULLETS, level: Math.min(ctx.depth, 8) },
              indent: { left: text.indent, hanging: 360 },
            }),
          )
        return out
      }
      case 'chart': {
        let labels = (Array.isArray(d.labels) ? d.labels : []).map(str)
        let series = (Array.isArray(d.series) ? d.series : []).map((s, i) => {
          const m = (s && typeof s === 'object' && !Array.isArray(s) ? s : {}) as Record<string, unknown>
          return { title: str(m.title) || `Series ${i + 1}`, data: (Array.isArray(m.data) ? m.data : []).map((x) => Number(x)) }
        })
        if (d.collection !== undefined && d.collection !== null) {
          const target = str(d.collection).replace(/^\[\[|\]\]$/g, '')
          const got = opts.collection?.(target, { view: str(d.view) || null, x: str(d.x) || null, y: str(d.y) || null, aggregate: str(d.aggregate) || null })
          if (!got || typeof got === 'string') return [para([new TextRun({ text: `${str(d.title) || 'Chart'}: from the collection ${target}`, italics: true })], ctx)]
          labels = got.labels
          series = got.series
        }
        const cell = (t: string, bold = false): Run[] => [new TextRun({ text: t, bold })]
        const fmt = (n: number | undefined) => (n !== undefined && Number.isFinite(n) ? String(Math.round(n * 100) / 100) : '')
        const rows = [[cell('Label', true), ...series.map((s) => cell(s.title, true))], ...labels.map((l, j) => [cell(l), ...series.map((s) => cell(fmt(s.data[j])))])]
        return [
          para([new TextRun({ text: str(d.title) || 'Chart data', italics: true })], ctx, { keepNext: true, spacing: { after: 80 } }),
          tableOf(rows, [null, ...series.map(() => 'right')], ctx),
          new Paragraph({ children: [], spacing: { after: 0, line: 120 } }),
        ]
      }
    }
    return null
  }

  const block = async (b: Block, ctx: Ctx): Promise<Child[]> => {
    switch (b.type) {
      case 'paragraph':
        return [para(await inline(b.content, ctx), ctx)]
      case 'heading':
        return [para(await inline(b.content, ctx), ctx, { heading: HEADINGS[Math.min(Math.max(b.level, 1), 6) - 1]! })]
      case 'code': {
        const lang = b.lang.toLowerCase()
        if (claims(lang, b.text)) {
          const made = await component(lang, b.text, ctx)
          if (made) return made
        }
        return [codeBlock(b.text, ctx)]
      }
      case 'math':
        return [codeBlock(b.text, ctx)]
      case 'quote':
        if (b.callout) return callout(b, ctx)
        return blockList(b.children, { ...ctx, indent: ctx.indent + 360, width: ctx.width - 360, quote: true })
      case 'list':
        return list(b, ctx)
      case 'hr':
        return [para([], ctx, { border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: LINE, space: 1 } } })]
      case 'table': {
        const head = b.rows[0] ?? []
        const rows: Run[][][] = [await Promise.all(head.map((c) => inline(c, ctx, { bold: true })))]
        for (const r of b.rows.slice(1)) rows.push(await Promise.all(r.map((c) => inline(c, ctx))))
        return [tableOf(rows, b.align, ctx), new Paragraph({ children: [], spacing: { after: 0, line: 120 } })]
      }
      case 'raw': {
        if (b.kind === 'def') return []
        if (b.kind !== 'html') return [codeBlock(b.text, ctx)]
        return htmlText(parseHtml(b.text))
          .split(/\n+/)
          .map((l) => l.trim())
          .filter(Boolean)
          .map((l) => para([new TextRun(l)], ctx))
      }
    }
  }

  const blockList = async (list: Block[], ctx: Ctx): Promise<Child[]> => {
    const out: Child[] = []
    for (const b of list) out.push(...(await block(b, ctx)))
    return out
  }

  const root: Ctx = { indent: 0, quote: false, depth: 0, tight: false, width: CONTENT }
  const children = await blockList(blocks, root)
  const first = blocks[0]
  if (opts.title && !(first?.type === 'heading' && first.level === 1)) children.unshift(new Paragraph({ children: [new TextRun(opts.title)], heading: HeadingLevel.TITLE }))
  if (!children.length) children.push(new Paragraph({ children: [] }))

  const heading = (size: number, before: number): Docx.IBaseParagraphStyleOptions => ({
    run: { size, bold: true, color: '000000', font: 'Calibri' },
    paragraph: { spacing: { before, after: 120 }, keepNext: true },
  })
  const levels = (format: (i: number) => { format: Docx.ILevelsOptions['format']; text: string }, start: number): Docx.ILevelsOptions[] =>
    Array.from({ length: 9 }, (_, i) => ({ level: i, ...format(i), start, alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720 + 360 * i, hanging: 360 } } } }))
  const NUMBER_FORMATS = [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN]
  return new Document({
    title: opts.title,
    creator: 'Hatch',
    styles: {
      default: {
        document: { run: { font: 'Calibri', size: 22 }, paragraph: { spacing: { after: 160, line: 276, lineRule: LineRuleType.AUTO } } },
        title: { run: { size: 52, bold: true, color: '000000', font: 'Calibri' }, paragraph: { spacing: { after: 240 } } },
        heading1: heading(36, 360),
        heading2: heading(30, 320),
        heading3: heading(26, 280),
        heading4: heading(24, 240),
        heading5: heading(22, 240),
        heading6: heading(22, 240),
      },
    },
    numbering: {
      config: [
        { reference: BULLETS, levels: levels((i) => ({ format: LevelFormat.BULLET, text: ['•', '◦', '▪'][i % 3]! }), 1) },
        ...numbered.map((n) => ({ reference: n.reference, levels: levels((i) => ({ format: NUMBER_FORMATS[i % 3]!, text: `%${i + 1}.` }), n.start) })),
      ],
    },
    sections: [{ properties: { page: { size: { width: PAGE_WIDTH, height: 16838 }, margin: { top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN } } }, children }],
  })
}

/** The .docx file for a note */
export async function docxBytes(markdown: string, opts: DocxOptions = {}): Promise<Uint8Array> {
  const doc = await noteToDocx(markdown, opts)
  const { Packer } = await import('docx')
  return new Uint8Array(await Packer.toArrayBuffer(doc))
}
