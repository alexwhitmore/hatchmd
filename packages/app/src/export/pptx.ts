import { isImage } from '@hatch/markdown'
import { parseBlock } from '@hatch/blocks'
import type { Block, Inline } from '@hatch/markdown'
import type { Slide } from '@hatch/publish'
import { hatchLight } from '@hatch/theme'
import type PptxGenJS from 'pptxgenjs'

/**
 * A deck as a PowerPoint file. Everything that can stay editable does: text,
 * lists, tables, code, callouts, progress bars and charts with their own data
 * become PowerPoint's own text boxes, tables and charts, so the deck can be
 * changed in PowerPoint, Keynote or Google Slides. Diagrams, math and charts
 * drawn from a collection come in as pictures. Speaker notes go in the notes.
 *
 * The look follows the slides in Hatch: the same proportions, sizes and
 * colors (the light theme), measured against a 13.33 by 7.5 inch slide.
 */

/** A picture ready to place: a data: address, and its size in pixels */
export interface PptxPicture {
  data: string
  width: number
  height: number
}

export interface PptxSource {
  title: string
  slides: Slide[]
  /** A picture in the vault, by the name or path a note uses */
  picture(src: string): Promise<PptxPicture | null>
  /** A diagram, math or a chart from a collection, drawn as a picture. Null leaves its source as text */
  drawing(block: Block): Promise<PptxPicture | null>
  /** The blocks of an embedded note (![[Note]]), or null to leave it out */
  embed(target: string): Block[] | null
  /** A collection's table as rows of text, the first row its headings */
  table(src: string): string[][] | null
}

const W = 13.333
const H = 7.5
/** 1cqi of a slide, in inches, so the sizes here match SLIDES_CSS */
const CQI = W / 100
const PT = 72
const BASE = 2.6 * CQI * PT // 25pt, the body text
const PAD_X = 7 * CQI
const PAD_Y = 5.5 * CQI

const hex = (c: string) => c.replace('#', '').slice(0, 6).toUpperCase()
const T = hatchLight.tokens as unknown as Record<string, string>
const C = {
  bg: hex(T.bg!),
  text: hex(T.text!),
  muted: hex(T.textMuted!),
  faint: hex(T.textFaint!),
  border: hex(T.borderStrong!),
  surface: hex(T.surface!),
  link: hex(T.link!),
  codeBg: hex(T.codeBg!),
  codeText: hex(T.codeText!),
  accent: hex(T.accent!),
}
const CALLOUT: Record<string, { bg: string; border: string; title: string }> = {
  info: { bg: hex(T.infoBg!), border: hex(T.infoBorder!), title: hex(T.info!) },
  warning: { bg: hex(T.warningBg!), border: hex(T.warningBorder!), title: hex(T.warning!) },
  danger: { bg: hex(T.dangerBg!), border: hex(T.dangerBorder!), title: hex(T.danger!) },
  success: { bg: hex(T.successBg!), border: hex(T.successBorder!), title: hex(T.success!) },
}
const calloutTone = (kind: string) => CALLOUT[/warning|caution/.test(kind) ? 'warning' : /danger|error/.test(kind) ? 'danger' : /tip|success/.test(kind) ? 'success' : 'info']!
/** The chart palette, --hb-c1 to --hb-c8 on a light slide */
const SERIES = ['4A4A4A', '3B82C4', '2F9E74', 'C99A1D', '8A5CC7', 'D0567A', '4AA3A8', '7A7A7A']
const SANS = 'Helvetica Neue'
const MONO = 'Menlo'

type Run = PptxGenJS.TextProps
interface Para {
  runs: Run[]
  size: number
  bold?: boolean
  color?: string
  bullet?: 'bullet' | 'number'
  level?: number
  /** Space after, in em */
  after: number
  font?: string
  line?: number
}

/** One thing on a slide, measured at a text scale and drawn into the space it was given */
interface Part {
  height(w: number, s: number): number
  draw(slide: PptxGenJS.Slide, pptx: PptxGenJS, x: number, y: number, w: number, s: number): void
  /** A picture or chart that takes the right column on a split slide */
  side?: boolean
}

// -- Text --------------------------------------------------------------------------

function plain(items: Inline[]): string {
  return items
    .map((i) => (i.type === 'text' ? i.text : i.type === 'wikilink' && !i.embed ? (i.alias ?? i.target.split('#')[0]!) : i.type === 'softBreak' ? ' ' : i.type === 'hardBreak' ? '\n' : ''))
    .join('')
}

function runs(items: Inline[], base: Omit<Run['options'], 'breakLine'> = {}): Run[] {
  const out: Run[] = []
  for (const i of items) {
    if (i.type === 'softBreak') out.push({ text: ' ', options: { ...base } })
    else if (i.type === 'hardBreak') out.push({ text: '\n', options: { ...base } })
    else if (i.type === 'wikilink') {
      if (!i.embed) out.push({ text: i.alias ?? i.target.split('#')[0]!, options: { ...base } })
    } else if (i.type === 'text') {
      const o: NonNullable<Run['options']> = { ...base }
      let text = i.text
      for (const m of i.marks) {
        if (m.type === 'strong') o.bold = true
        else if (m.type === 'em') o.italic = true
        else if (m.type === 'strike') o.strike = 'sngStrike'
        else if (m.type === 'highlight') o.highlight = 'FFF3A3'
        else if (m.type === 'code') {
          o.fontFace = MONO
          o.color = C.codeText
        } else if (m.type === 'link' && /^https?:\/\//i.test(m.href)) {
          o.hyperlink = { url: m.href }
          o.color = C.link
        } else if (m.type === 'raw') text = text.replace(/^\$+|\$+$/g, '').replace(/<[^>]+>/g, '')
      }
      if (text) out.push({ text, options: o })
    }
  }
  return out
}

/** How many lines a paragraph takes in a box this wide (an estimate from its length) */
function lines(p: Para, w: number, s: number): number {
  const size = p.size * s
  const indent = p.bullet ? (0.45 + (p.level ?? 0) * 0.35) * (size / BASE) : 0
  const perLine = Math.max(8, ((w - indent - 0.1) * PT) / (size * (p.font === MONO ? 0.6 : 0.52)))
  const text = p.runs.map((r) => r.text).join('')
  return text.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / perLine)), 0)
}

function textPart(paras: Para[]): Part {
  return {
    height: (w, s) => paras.reduce((h, p) => h + (lines(p, w, s) * p.size * s * (p.line ?? 1.2) + p.after * p.size * s) / PT, 0),
    draw(slide, _pptx, x, y, w, s) {
      const all: Run[] = []
      for (const p of paras) {
        const size = p.size * s
        const para: NonNullable<Run['options']> = {
          fontSize: size,
          fontFace: p.font ?? SANS,
          color: p.color ?? C.text,
          bold: p.bold,
          paraSpaceAfter: p.after * size,
          lineSpacingMultiple: p.line ?? 1.2,
          bullet: p.bullet === 'number' ? { type: 'number' } : p.bullet === 'bullet' ? { indent: size * 0.9 } : false,
          indentLevel: p.level ?? 0,
        }
        const look = { fontSize: size, fontFace: para.fontFace, color: para.color, bold: para.bold }
        const rs = p.runs.length ? p.runs : [{ text: ' ' }]
        // The paragraph's settings go on its first run: on a later one they would start a new paragraph
        rs.forEach((r, i) => all.push({ text: r.text, options: { ...(i === 0 ? para : look), ...r.options, fontSize: size, breakLine: i === rs.length - 1 } }))
      }
      slide.addText(all, { x, y, w, h: this.height(w, s) + 0.05, margin: 0, valign: 'top', fit: 'none' })
    },
  }
}

function listParas(b: Extract<Block, { type: 'list' }>, level: number, size: number, color?: string): Para[] {
  const out: Para[] = []
  for (const item of b.items) {
    let first = true
    for (const child of item.children) {
      if (child.type === 'list') out.push(...listParas(child, level + 1, size, color))
      else if (child.type === 'paragraph' || child.type === 'heading') {
        const box = item.checked === null ? '' : item.checked ? '☑ ' : '☐ '
        out.push({
          runs: [...(box && first ? [{ text: box }] : []), ...runs(child.content)],
          size,
          color: item.checked ? C.muted : color,
          bullet: first && item.checked === null ? (b.ordered ? 'number' : 'bullet') : undefined,
          level,
          after: 0.25,
        })
        first = false
      }
    }
  }
  if (out.length) out.at(-1)!.after = 0.7
  return out
}

// -- Shapes ------------------------------------------------------------------------

/** A picture, as large as it may be: contained in its box, centered */
function picturePart(pic: PptxPicture, maxH: number, side = false): Part {
  const ratio = pic.height / Math.max(1, pic.width)
  return {
    side,
    height: (w) => Math.min(maxH, w * ratio) + 0.15,
    draw(slide, _pptx, x, y, w) {
      const h = Math.min(maxH, w * ratio)
      const pw = h / ratio
      slide.addImage({ data: pic.data, x: x + (w - pw) / 2, y, w: pw, h })
    },
  }
}

const alignOf = (a: string | null | undefined): PptxGenJS.HAlign => (a === 'right' ? 'right' : a === 'center' ? 'center' : 'left')

function tablePart(rows: string[][] | Inline[][][], align: (string | null)[] = []): Part {
  const cell = (c: string | Inline[]) => (typeof c === 'string' ? [{ text: c }] : runs(c))
  const n = Math.max(1, ...rows.map((r) => r.length))
  return {
    height: (_w, s) => rows.length * ((BASE * 0.8 * s * 1.25) / PT + 0.16) + 0.25,
    draw(slide, _pptx, x, y, w, s) {
      const size = BASE * 0.8 * s
      const body = rows.map((r, ri) =>
        Array.from({ length: n }, (_, ci) => ({
          text: cell(r[ci] ?? ''),
          options: {
            bold: false,
            fill: { color: ri === 0 ? C.surface : C.bg },
            color: C.text,
            align: alignOf(align[ci]),
          },
        })),
      )
      slide.addTable(body, { x, y, w, fontFace: SANS, fontSize: size, border: { type: 'solid', pt: 0.75, color: C.border }, margin: [0.06, 0.1, 0.06, 0.1], valign: 'middle' })
    },
  }
}

function codePart(text: string): Part {
  const para: Para = { runs: [{ text: text.replace(/\n$/, '') }], size: BASE * 0.68, font: MONO, line: 1.45, after: 0 }
  const pad = 0.16
  return {
    // Monospace lines run a little taller in some apps: leave them room
    height: (w, s) => textPart([para]).height(w - pad * 2, s) * 1.12 + pad * 2 + 0.2,
    draw(slide, pptx, x, y, w, s) {
      const h = textPart([para]).height(w - pad * 2, s) * 1.12 + pad * 2
      slide.addShape(pptx.ShapeType.roundRect, { x, y, w, h, fill: { color: C.codeBg }, line: { color: C.border, width: 0.75 }, rectRadius: 0.08 })
      slide.addText(para.runs[0]!.text ?? '', {
        x: x + pad,
        y: y + pad,
        w: w - pad * 2,
        h: h - pad * 2,
        margin: 0,
        fontFace: MONO,
        fontSize: para.size * s,
        color: C.text,
        lineSpacingMultiple: 1.45,
        valign: 'top',
        fit: 'none',
      })
    },
  }
}

function calloutPart(kind: string, title: string, inner: Para[]): Part {
  const tone = calloutTone(kind)
  const head: Para = { runs: [{ text: title, options: { color: tone.title } }], size: BASE, after: 0.3 }
  const body = textPart([head, ...inner])
  const pad = 0.2
  return {
    height: (w, s) => body.height(w - pad * 2, s) + pad * 2 + 0.2,
    draw(slide, pptx, x, y, w, s) {
      const h = body.height(w - pad * 2, s) + pad * 2
      slide.addShape(pptx.ShapeType.roundRect, { x, y, w, h, fill: { color: tone.bg }, line: { color: tone.border, width: 0.75 }, rectRadius: 0.1 })
      body.draw(slide, pptx, x + pad, y + pad, w - pad * 2, s)
    },
  }
}

function quotePart(inner: Para[]): Part {
  const body = textPart(inner.map((p) => ({ ...p, color: C.muted })))
  return {
    height: (w, s) => body.height(w - 0.25, s) + 0.05,
    draw(slide, pptx, x, y, w, s) {
      const h = body.height(w - 0.25, s)
      slide.addShape(pptx.ShapeType.rect, { x, y, w: 0.035, h, fill: { color: C.border }, line: { color: C.border, width: 0 } })
      body.draw(slide, pptx, x + 0.25, y, w - 0.25, s)
    },
  }
}

function progressPart(label: string, value: number, max: number): Part {
  const share = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0
  // As the progress block says it: a share of 100 as a percent, anything else as "3 of 4"
  const pct = max === 100 ? `${value}%` : `${value} of ${max}`
  return {
    height: (_w, s) => (BASE * s * 1.3) / PT + 0.3,
    draw(slide, pptx, x, y, w, s) {
      const size = BASE * 0.85 * s
      slide.addText(
        [
          { text: label, options: { color: C.text } },
          { text: `  ${pct}`, options: { color: C.muted } },
        ],
        { x, y, w, h: (size * 1.3) / PT, margin: 0, fontFace: SANS, fontSize: size, valign: 'top' },
      )
      const by = y + (size * 1.4) / PT + 0.04
      const bh = 0.13 * s + 0.02
      slide.addShape(pptx.ShapeType.roundRect, { x, y: by, w, h: bh, fill: { color: C.surface }, line: { color: C.surface, width: 0 }, rectRadius: 0.5 })
      if (share > 0) slide.addShape(pptx.ShapeType.roundRect, { x, y: by, w: Math.max(bh, w * share), h: bh, fill: { color: C.accent }, line: { color: C.accent, width: 0 }, rectRadius: 0.5 })
    },
  }
}

interface ChartData {
  type: 'bar' | 'line' | 'pie'
  labels: string[]
  series: { name: string; values: number[] }[]
}

function chartPart(c: ChartData): Part {
  const pie = c.type === 'pie'
  const maxH = (pie ? 28 : 30) * CQI + (c.series.length > 1 || pie ? 0.4 : 0)
  return {
    side: true,
    height: (w) => Math.min(maxH, w * 0.5) + 0.15,
    draw(slide, pptx, x, y, w) {
      const h = Math.min(maxH, w * 0.5)
      const type = pie ? pptx.ChartType.doughnut : c.type === 'line' ? pptx.ChartType.line : pptx.ChartType.bar
      const data = (pie ? c.series.slice(0, 1) : c.series).map((s) => ({ name: s.name, labels: c.labels, values: s.values }))
      slide.addChart(type, data, {
        x,
        y,
        w,
        h,
        chartColors: pie ? SERIES.slice(0, c.labels.length) : SERIES.slice(0, c.series.length),
        showLegend: pie || c.series.length > 1,
        legendPos: pie ? 'r' : 'b',
        legendFontSize: 12,
        legendColor: C.muted,
        legendFontFace: SANS,
        catAxisLabelColor: C.muted,
        valAxisLabelColor: C.muted,
        catAxisLabelFontSize: 12,
        valAxisLabelFontSize: 12,
        catAxisLabelFontFace: SANS,
        valAxisLabelFontFace: SANS,
        catAxisLineShow: false,
        valAxisLineShow: false,
        valGridLine: { color: 'EFEFEF', size: 0.75 },
        catGridLine: { style: 'none' },
        barGapWidthPct: 60,
        lineSize: 3,
        lineDataSymbol: 'circle',
        lineDataSymbolSize: 7,
        holeSize: 55,
        showPercent: pie,
        dataLabelColor: 'FFFFFF',
        dataLabelFontSize: 11,
      })
    },
  }
}

/** A chart block with its own numbers, as PowerPoint chart data. Null for a chart drawn from a collection */
function chartData(text: string): ChartData | null {
  const d = parseBlock('chart', text).data as { type?: string; labels?: unknown; series?: unknown; collection?: unknown }
  if (d.collection || !Array.isArray(d.labels) || !Array.isArray(d.series)) return null
  const type = d.type === 'line' || d.type === 'pie' ? d.type : 'bar'
  const series = (d.series as { title?: unknown; data?: unknown }[])
    .filter((s) => Array.isArray(s?.data))
    .map((s, i) => ({ name: typeof s.title === 'string' ? s.title : `Series ${i + 1}`, values: (s.data as unknown[]).map((v) => (typeof v === 'number' ? v : Number(v) || 0)) }))
  return series.length ? { type, labels: (d.labels as unknown[]).map(String), series } : null
}

// -- Blocks to parts --------------------------------------------------------------

const HEADING = [0, 2.1, 1.6, 1.25, 1, 1, 1]

/** The pictures a paragraph holds, when it holds nothing else */
function pictureSources(b: Block): string[] | null {
  if (b.type !== 'paragraph') return null
  const srcs: string[] = []
  for (const i of b.content) {
    if (i.type === 'image') srcs.push(i.src)
    else if (i.type === 'wikilink' && i.embed && isImage(i.target.split('|')[0]!.trim())) srcs.push(i.target.split('|')[0]!.trim())
    else if (!(i.type === 'text' && !i.text.trim()) && i.type !== 'softBreak' && i.type !== 'hardBreak') return null
  }
  return srcs.length ? srcs : null
}

async function blockParts(b: Block, src: PptxSource, o: { layout: Slide['layout']; index: number; prev?: Block; depth: number; pictureH: number }): Promise<Part[]> {
  const title = o.layout === 'title'
  switch (b.type) {
    case 'heading': {
      let em = HEADING[b.level] ?? 1
      if (title && b.level === 1) em = 2.7
      if (title && b.level === 2 && o.prev?.type === 'heading') em = 1.35
      const muted = title && o.index > 0 && o.prev?.type === 'heading'
      return [textPart([{ runs: runs(b.content), size: BASE * em, bold: b.level <= 3 && !muted, color: muted ? C.muted : C.text, after: 0.45, line: 1.15 }])]
    }
    case 'paragraph': {
      const pics = pictureSources(b)
      if (pics) {
        const drawn = (await Promise.all(pics.map((p) => src.picture(p)))).filter((p): p is PptxPicture => !!p)
        return drawn.map((p) => picturePart(p, o.pictureH, true))
      }
      const only = b.content.length === 1 ? b.content[0]! : null
      if (only?.type === 'wikilink' && only.embed && o.depth < 2) {
        const inner = src.embed(only.target.split('|')[0]!.trim())
        if (inner) return (await Promise.all(inner.map((x, i) => blockParts(x, src, { ...o, layout: 'content', index: i, prev: inner[i - 1], depth: o.depth + 1 })))).flat()
      }
      const muted = (title || o.layout === 'quote') && o.index > 0
      return [textPart([{ runs: runs(b.content), size: BASE, color: muted ? C.muted : undefined, after: 0.7 }])]
    }
    case 'list':
      return [textPart(listParas(b, 0, BASE))]
    case 'quote': {
      const inner = b.children.flatMap((c): Para[] =>
        c.type === 'paragraph' || c.type === 'heading' ? [{ runs: runs(c.content), size: BASE, after: 0.4 }] : c.type === 'list' ? listParas(c, 0, BASE) : [],
      )
      if (b.callout) return [calloutPart(b.callout.kind, b.callout.title || b.callout.kind.charAt(0).toUpperCase() + b.callout.kind.slice(1), inner)]
      if (o.layout === 'quote') return [textPart(inner.map((p) => ({ ...p, size: BASE * 1.75, line: 1.25, after: 0.45 })))]
      return [quotePart(inner)]
    }
    case 'table':
      return [tablePart(b.rows, b.align)]
    case 'math': {
      const pic = await src.drawing(b)
      return [pic ? picturePart(pic, 2.2) : codePart(b.text)]
    }
    case 'code': {
      const lang = b.lang.toLowerCase()
      if (lang === 'chart') {
        const data = chartData(b.text)
        if (data) return [chartPart(data)]
      }
      if (lang === 'progress') {
        const d = parseBlock('progress', b.text).data as { label?: unknown; value?: unknown; max?: unknown }
        const value = Number(d.value)
        if (Number.isFinite(value)) return [progressPart(typeof d.label === 'string' ? d.label : '', value, Number(d.max) || 100)]
      }
      if (lang === 'base') {
        const rows = src.table(b.text)
        if (rows) return [tablePart(rows)]
      }
      if (lang === 'mermaid' || lang === 'chart' || lang === 'math') {
        const pic = await src.drawing(b)
        if (pic) return [picturePart(pic, lang === 'mermaid' ? 34 * CQI : 30 * CQI, true)]
      }
      return [codePart(b.text)]
    }
    case 'raw': {
      const text = b.text
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
      return text ? [textPart([{ runs: [{ text }], size: BASE, after: 0.7 }])] : []
    }
    default:
      return []
  }
}

// -- Slides ------------------------------------------------------------------------

const stackHeight = (parts: Part[], w: number, s: number) => parts.reduce((h, p) => h + p.height(w, s), 0)

/** The largest text scale, down to 55%, at which the parts fit in the height */
function fit(parts: Part[], w: number, h: number): number {
  let s = 1
  while (s > 0.56 && stackHeight(parts, w, s) > h) s = Math.round((s - 0.05) * 100) / 100
  return s
}

function stack(slide: PptxGenJS.Slide, pptx: PptxGenJS, parts: Part[], x: number, y: number, w: number, h: number, center: boolean) {
  const s = fit(parts, w, h)
  let at = center ? y + Math.max(0, (h - stackHeight(parts, w, s)) / 2) : y
  for (const p of parts) {
    p.draw(slide, pptx, x, at, w, s)
    at += p.height(w, s)
  }
}

function notesText(blocks: Block[]): string {
  const out: string[] = []
  for (const b of blocks) {
    if (b.type === 'paragraph' || b.type === 'heading') out.push(plain(b.content))
    else if (b.type === 'list') {
      for (const it of b.items) for (const c of it.children) if (c.type === 'paragraph') out.push(`• ${plain(c.content)}`)
    } else if (b.type === 'quote') out.push(notesText(b.children))
    else if (b.type === 'code') out.push(b.text)
  }
  return out.join('\n')
}

/** Build the .pptx file */
export async function deckPptx(src: PptxSource): Promise<Uint8Array> {
  const { default: Pptx } = await import('pptxgenjs')
  const pptx = new Pptx()
  pptx.layout = 'LAYOUT_WIDE'
  pptx.title = src.title
  pptx.theme = { headFontFace: SANS, bodyFontFace: SANS }
  for (const s of src.slides) {
    const slide = pptx.addSlide()
    slide.background = { color: C.bg }
    const split = s.layout === 'split'
    const parts = (
      await Promise.all(
        s.blocks.map((b, i) => blockParts(b, src, { layout: s.layout, index: i, prev: s.blocks[i - 1], depth: 0, pictureH: split ? 42 * CQI : s.blocks.length <= 2 ? 38 * CQI : 30 * CQI })),
      )
    ).flat()
    const innerW = W - PAD_X * 2
    const innerH = H - PAD_Y * 2
    if (split) {
      const gap = 5 * CQI
      const leftW = ((innerW - gap) * 1.05) / 2.05
      const side = parts.filter((p) => p.side)
      const words = parts.filter((p) => !p.side)
      stack(slide, pptx, words, PAD_X, PAD_Y, leftW, innerH, true)
      stack(slide, pptx, side, PAD_X + leftW + gap, PAD_Y, innerW - leftW - gap, innerH, true)
    } else if (s.layout === 'quote') {
      const padX = 11 * CQI
      stack(slide, pptx, parts, padX, PAD_Y, W - padX * 2, innerH, true)
    } else stack(slide, pptx, parts, PAD_X, PAD_Y, innerW, innerH, s.layout === 'title')
    const notes = notesText(s.notes)
    if (notes) slide.addNotes(notes)
  }
  return (await pptx.write({ outputType: 'uint8array' })) as Uint8Array
}
