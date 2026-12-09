import { highlightHtml, resolveLang, tokenize } from '@hatch/highlight'
import { type HNode, parseHtml } from '@hatch/import'
import { type Chapter, claims, parseChapters, type RenderContext, renderBlock, tabsHtml, videoHtml, webEmbed, webEmbedHtml } from '@hatch/blocks'
import { uniqueHeadingId } from '@hatch/toc'
import { type Block, headingId, type Inline, type Mark, parseBlocks, isImage, isImageRow, isVideo, parseImageLabel, rowPart } from '@hatch/markdown'
import { packageCommands, SHELL_LANGS } from './install.ts'

/** Escape text for HTML content and attribute values. */
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/**
 * Escape a note's text for HTML, keeping character references (&nbsp; &copy; &#8212;) as the
 * characters they stand for, as Markdown does. A bare & is still escaped. Code keeps them as written.
 */
const escText = (s: string) => esc(s).replace(/&amp;(#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/g, '&$1;')

/** A name as an address: café → cafe, an apostrophe goes (hatchs), and letters in any script stay (はじめに, привет), not just a to z */
export const slugify = (s: string) =>
  s
    // Apostrophes join a word (as in hatchs, dont): they go, rather than splitting it into hatch-s
    .replace(/[\u0027\u2019\u02bc]/g, '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '') || 'note'

// ---------------------------------------------------------------------------
// Sanitizing raw HTML that people put in notes

const ALLOWED: Record<string, string[]> = {
  a: ['href', 'title'],
  abbr: ['title'],
  b: [],
  blockquote: [],
  br: [],
  caption: [],
  code: [],
  dd: [],
  del: [],
  details: ['open'],
  div: [],
  dl: [],
  dt: [],
  em: [],
  figcaption: [],
  figure: [],
  h1: [],
  h2: [],
  h3: [],
  h4: [],
  h5: [],
  h6: [],
  hr: [],
  i: [],
  img: ['src', 'alt', 'width', 'height'],
  kbd: [],
  li: [],
  mark: [],
  ol: ['start'],
  p: [],
  pre: [],
  s: [],
  small: [],
  span: [],
  strong: [],
  sub: [],
  summary: [],
  sup: [],
  table: [],
  tbody: [],
  td: ['colspan', 'rowspan'],
  th: ['colspan', 'rowspan'],
  thead: [],
  tr: [],
  u: [],
  ul: [],
}
const VOID = new Set(['br', 'hr', 'img'])
/** With `layout`, a whole page's HTML (a docs landing): the tags that lay a page out, and the names CSS styles them by */
const LAYOUT_TAGS = ['section', 'nav', 'header', 'footer', 'article', 'aside', 'time']
const LAYOUT_ATTRS = ['class', 'id', 'role', 'aria-label', 'aria-labelledby', 'aria-describedby', 'aria-hidden', 'aria-current']
/**
 * Links and images may use http(s), mailto, tel, a relative path, or an
 * inline raster image. Browsers ignore control characters and spaces inside
 * a scheme ("jav\tascript:"), so those are removed before looking.
 */
export function safeUrl(u: string): boolean {
  const s = u.replace(/[\x00-\x20\x7f]+/g, '')
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(s)
  if (!scheme) return true
  const name = scheme[1]!.toLowerCase()
  if (name === 'http' || name === 'https' || name === 'mailto' || name === 'tel') return true
  return name === 'data' && /^data:image\/(png|jpe?g|gif|webp|avif);/i.test(s)
}

/** A link with a scheme (https:, javascript:), read the way a browser does: leading spaces and tabs or line breaks inside don't count, so `Meeting notes: Q3.md` stays a note */
const hasScheme = (href: string) => /^[a-z][\w+.-]*:/i.test(href.replace(/^[\x00-\x20]+/, '').replace(/[\t\n\r]+/g, ''))

/** A picture the page would have to fetch from another server. Inline pictures (data:) and the site's own files are not */
const isRemote = (src: string) => /^(?:[a-z][a-z0-9+.-]*:)?[/\\]{2}/i.test(src.replace(/[\x00-\x20\x7f]+/g, ''))
/** A remote picture as a plain link: nothing is fetched until the person clicks it */
const imageLink = (src: string, alt: string) =>
  safeUrl(src) && /^https?:/i.test(src.trim()) ? `<a href="${esc(src.trim())}" class="external" rel="noopener nofollow">${esc(alt.trim() || src.trim())}</a>` : esc(alt)

/**
 * Keep a small set of harmless tags and attributes; everything else becomes text or goes away.
 * With `remoteImages: 'link'`, a picture on another server becomes a link to it. With `asset`, a picture's vault path becomes its address.
 */
export function sanitizeHtml(html: string, o: { remoteImages?: 'show' | 'link'; asset?: (src: string) => string | null; layout?: boolean; root?: string } = {}): string {
  // Past this depth, nesting is an attack, not a document: drop what's below
  const walk = (n: HNode, depth = 0): string => {
    if (n.tag === '#text') return esc(n.text ?? '')
    if (depth > 64) return ''
    const kids = n.children.map((k) => walk(k, depth + 1)).join('')
    const allowed = o.layout ? (ALLOWED[n.tag] ?? (LAYOUT_TAGS.includes(n.tag) ? [] : undefined))?.concat(LAYOUT_ATTRS) : ALLOWED[n.tag]
    if (n.tag === 'img' && o.remoteImages === 'link' && isRemote(n.attrs.src ?? '')) return imageLink(n.attrs.src ?? '', n.attrs.alt ?? '')
    // A picture in the vault, <img src="Docs/diagram.png">, is the site's own copy of it
    const own = n.tag === 'img' && n.attrs.src && !/^(?:[a-z][\w+.-]*:|\/)/i.test(n.attrs.src) ? o.asset?.(n.attrs.src) : null
    if (own) n.attrs.src = own
    // With `root`, an address that starts with one / is the site's own, from the page's place in it
    for (const a of o.root === undefined ? [] : ['href', 'src']) {
      const v = n.attrs[a]?.trim()
      if (v && /^\/(?![/\\])/.test(v)) n.attrs[a] = (o.root || './') + v.slice(1)
    }
    if (!allowed) return ['script', 'style', 'iframe', 'object', 'embed', 'template', 'noscript', 'svg', 'math', 'form'].includes(n.tag) ? '' : kids
    const attrs = allowed
      .filter((a) => a in n.attrs && ((a !== 'href' && a !== 'src') || safeUrl(n.attrs[a]!)))
      .map((a) => ` ${a}="${esc(n.attrs[a]!)}"`)
      .join('')
    // A page's own links to the site it is on are followed. Everything else is a link out
    const rel =
      n.tag === 'a' && !(o.layout && n.attrs.href !== undefined && !isRemote(n.attrs.href) && !/^[a-z][\w+.-]*:/i.test(n.attrs.href.replace(/[\x00-\x20\x7f]+/g, ''))) ? ' rel="noopener nofollow"' : ''
    return VOID.has(n.tag) ? `<${n.tag}${attrs}>` : `<${n.tag}${attrs}${rel}>${kids}</${n.tag}>`
  }
  return parseHtml(html)
    .children.map((k) => walk(k))
    .join('')
}

// ---------------------------------------------------------------------------
// Markdown AST to HTML

export interface RenderHooks {
  /** A [[wikilink]] or relative link: return a URL, or null to show plain text (unpublished target) */
  link(target: string): string | null
  /** An image or embed: return the URL it will have on the site, or null to drop it */
  asset(src: string): string | null
  /** A page a ```demo block frames: its URL, or null where demos don't run */
  frame?(src: string): string | null
  /** Embedded note ![[Other note]]: its rendered HTML, or null */
  embed?(target: string): string | null
  math(tex: string, display: boolean): string
  /** Pre-rendered Mermaid SVG for this source, if any */
  mermaid?(src: string): string | null
  /** A ```form block: the form's HTML, or null to show it as code */
  form?(src: string): string | null
  /** Values for custom components' live data, by address (see liveData.ts in @hatch/blocks) */
  data?: RenderContext['data']
  /** Mark live blocks for a site's worker, which draws them again with newer values */
  liveMarks?: boolean
  /** A ```base block (a collection): its HTML, or null to show it as code */
  base?(src: string): string | null
  /** "link" shows videos and maps as plain links (inside the app, where nothing loads until clicked) */
  webEmbeds?: 'frame' | 'link'
  /** "name" shows a video file as its name, for pages that can't play it (a PDF) */
  videos?: 'player' | 'name'
  /**
   * "link" shows a picture on another server as a plain link. For text the person didn't write
   * (a chat answer): fetching a picture tells its server whatever the address says, with no click
   */
  remoteImages?: 'show' | 'link'
  /** Numbers from a collection, for ```chart blocks with `collection:` */
  collection?: RenderContext['collection']
  /** The notes a ```pages block lists, as a tree */
  pages?: RenderContext['pages']
  /** Docs: an npm or npx command shows in tabs for pnpm, npm, yarn and bun */
  packageTabs?: boolean
  /** A published page: `> [!agents]` callouts are left out and `> [!humans]` ones show as plain text (their Markdown copy does the reverse) */
  readers?: boolean
}

/** A picture's words, width and alignment ("Alt|center|300"). Centered and right pictures get a class the site's CSS places */
function splitWidth(text: string, kind: 'alt' | 'alias'): { text: string; width: number | null; align: string } {
  const l = parseImageLabel(text, kind)
  return { text: l.text, width: l.width, align: l.align && l.align !== 'left' ? `align-${l.align}` : '' }
}
const classes = (...names: string[]) => (names.some(Boolean) ? ` class="${names.filter(Boolean).join(' ')}"` : '')

/** Chapters for the next video drawn, read from the text under it (see renderBlockList) */
let nextChapters: Chapter[] = []
function video(src: string, path: string, title: string, width: number | null, h: RenderHooks): string {
  const chapters = nextChapters
  nextChapters = []
  let name = title || (path.split('/').pop() ?? path)
  try {
    name = title || decodeURIComponent(name)
  } catch {}
  if (h.videos === 'name') return `<span class="video-name">Video: ${esc(name)}</span>`
  return videoHtml(src, { title: name, width, chapters })
}

const lineText = (items: Inline[]) =>
  items.map((i) => (i.type === 'text' ? i.text : i.type === 'softBreak' || i.type === 'hardBreak' ? '\n' : i.type === 'wikilink' ? (i.alias ?? i.target) : '')).join('')
/** A block's text, one line per line or list item */
function blockLines(b: Block | undefined): string {
  if (!b) return ''
  if (b.type === 'paragraph') return lineText(b.content)
  if (b.type === 'list') return b.items.map((it) => it.children.map((c) => blockLines(c)).join('\n')).join('\n')
  return ''
}

function marksOpen(m: Mark, h: RenderHooks): string {
  switch (m.type) {
    case 'strong':
      return '<strong>'
    case 'em':
      return '<em>'
    case 'code':
      return '<code>'
    case 'strike':
      return '<del>'
    case 'highlight':
      return '<mark>'
    case 'link': {
      const external = hasScheme(m.href)
      const linked = external ? m.href : h.link(m.href)
      if (linked === null) return '<span class="unpublished">'
      // A hook's answer is checked too, so one that hands back what it got can't emit javascript:
      const url = safeUrl(linked) ? linked : '#'
      return `<a href="${esc(url)}"${m.title ? ` title="${esc(m.title)}"` : ''}${external ? ' rel="noopener" class="external"' : ''}>`
    }
    case 'raw':
      return ''
  }
}
function marksClose(m: Mark, h: RenderHooks): string {
  switch (m.type) {
    case 'strong':
      return '</strong>'
    case 'em':
      return '</em>'
    case 'code':
      return '</code>'
    case 'strike':
      return '</del>'
    case 'highlight':
      return '</mark>'
    case 'link': {
      const external = hasScheme(m.href)
      return external || h.link(m.href) !== null ? '</a>' : '</span>'
    }
    case 'raw':
      return ''
  }
}

function rawInline(text: string, h: RenderHooks): string {
  const math = /^\$(?!\$)([\s\S]*[^\s$])\$$/.exec(text)
  if (math && !/^\d/.test(math[1]!)) return h.math(math[1]!, false)
  const dmath = /^\$\$([\s\S]+)\$\$$/.exec(text)
  if (dmath) return h.math(dmath[1]!, true)
  if (/^\[\^[^\]]+\]$/.test(text)) return `<sup class="fn"><a href="#fn-${fnId(text.slice(2, -1))}">${esc(text.slice(2, -1))}</a></sup>`
  if (text.startsWith('<')) return sanitizeHtml(text, h)
  return esc(text)
}

const VOID_TAG = /^<(br|hr|img|input|wbr|col|source|track|area|meta|link)\b/i

/** The index of the raw close tag that ends the raw open tag at `at`, or -1 */
function closingTag(items: Inline[], at: number): number {
  const name = /^<([a-zA-Z][\w-]*)\b[^>]*>$/.exec((items[at] as { text: string }).text)?.[1]
  if (!name || VOID_TAG.test((items[at] as { text: string }).text) || (items[at] as { text: string }).text.endsWith('/>')) return -1
  let depth = 0
  for (let i = at + 1; i < items.length; i++) {
    const x = items[i]!
    if (x.type !== 'text' || !x.marks.some((m) => m.type === 'raw')) continue
    if (new RegExp(`^<${name}\\b[^>]*[^/]>$`, 'i').test(x.text)) depth++
    else if (new RegExp(`^</${name}\\s*>$`, 'i').test(x.text) && depth-- === 0) return i
  }
  return -1
}

/** An element's open and close tags, cleaned, around HTML that is already safe */
function wrapHtml(open: string, close: string, inner: string, h: RenderHooks): string {
  // A fresh marker each call stands for the inside while the tags are cleaned. A note can't
  // guess it, so it can't plant one in an attribute and have the inner HTML land there
  const inside = `\u{E000}${crypto.randomUUID()}\u{E000}`
  const clean = sanitizeHtml(`${open}${inside}${close}`, h)
  const at = clean.indexOf(inside)
  // When the tags can't be kept safely, the inside still shows, without them
  if (at < 0 || clean.indexOf(inside, at + 1) >= 0) return inner
  // It must also stand where text goes, not inside a tag: cleaned attributes escape < and >,
  // so a < after the last > means an attribute swallowed it (an unfinished title=)
  if (clean.lastIndexOf('<', at) > clean.lastIndexOf('>', at)) return inner
  return clean.slice(0, at) + inner + clean.slice(at + inside.length)
}

/** Tags written side by side, </span><span>, are one raw run: one item each so each can find its pair */
function splitTags(items: Inline[]): Inline[] {
  return items.flatMap((x) => (x.type === 'text' && x.marks.some((m) => m.type === 'raw') && /^(?:<[^<>]+>){2,}$/.test(x.text) ? x.text.match(/<[^<>]+>/g)!.map((text) => ({ ...x, text })) : [x]))
}

export function renderInline(all: Inline[], h: RenderHooks): string {
  const items = splitTags(all)
  let out = ''
  let open: Mark[] = []
  const sync = (next: Mark[]) => {
    // close marks that end, open marks that start (keeps nesting valid)
    let keep = 0
    while (keep < open.length && keep < next.length && JSON.stringify(open[keep]) === JSON.stringify(next[keep])) keep++
    for (let i = open.length - 1; i >= keep; i--) out += marksClose(open[i]!, h)
    for (let i = keep; i < next.length; i++) out += marksOpen(next[i]!, h)
    open = next
  }
  for (let ni = 0; ni < items.length; ni++) {
    const n = items[ni]!
    switch (n.type) {
      case 'text': {
        sync(n.marks)
        const raw = n.marks.some((m) => m.type === 'raw')
        // <kbd>Ctrl</kbd>, 2<sup>27</sup>, <a href>…</a>: an open tag and its close are one element, with what's between inside it
        const close = raw ? closingTag(items, ni) : -1
        if (close > ni) {
          const own = new Set(n.marks.map((m) => JSON.stringify(m)))
          const inner = renderInline(items.slice(ni + 1, close).map((x) => ('marks' in x ? { ...x, marks: x.marks.filter((m) => !own.has(JSON.stringify(m))) } : x)) as Inline[], h)
          out += wrapHtml(n.text, (items[close] as { text: string }).text, inner, h)
          ni = close
          break
        }
        out += raw ? rawInline(n.text, h) : n.marks.some((m) => m.type === 'code') ? esc(n.text) : escText(n.text)
        break
      }
      case 'softBreak':
        out += '\n'
        break
      case 'hardBreak':
        out += '<br>'
        break
      case 'image': {
        sync(n.marks)
        const { text, width, align } = splitWidth(n.alt, 'alt')
        // ![](https://youtu.be/…) and friends: the provider's player
        const web = webEmbed(n.src)
        if (web) {
          out += h.webEmbeds === 'link' ? `<a href="${esc(n.src)}" class="external">${esc(text || web.label)} (${esc(web.provider)})</a>` : webEmbedHtml(web, text)
          break
        }
        if (h.remoteImages === 'link' && isRemote(n.src)) {
          out += imageLink(n.src, text)
          break
        }
        // GitHub's light and dark pair: ![](a.png#gh-light-mode-only) shows in light mode only, #gh-dark-mode-only in dark
        const mode = /#gh-(light|dark)-mode-only$/.exec(n.src)?.[1]
        const at = mode ? n.src.replace(/#gh-(light|dark)-mode-only$/, '') : n.src
        const src = /^[a-z][\w+.-]*:/i.test(at) ? (safeUrl(at) ? at : null) : h.asset(at)
        if (src && isVideo(at)) out += video(src, at, text, width, h)
        else if (src) out += `<img src="${esc(src)}" alt="${esc(text)}"${width ? ` width="${width}"` : ''}${classes(mode ? `only-${mode}` : '', align)} loading="lazy">`
        break
      }
      case 'wikilink': {
        sync(n.marks)
        const target = n.target.split('|')[0]!.trim()
        if (n.embed && (isImage(target) || isVideo(target))) {
          const src = h.asset(target)
          const { text, width, align } = splitWidth(n.alias ?? '', 'alias')
          if (src && isVideo(target)) out += video(src, target, text, width, h)
          else if (src) out += `<img src="${esc(src)}" alt="${esc(text)}"${width ? ` width="${width}"` : ''}${classes(align)} loading="lazy">`
          break
        }
        // A note embedded mid-sentence stays a link: a whole note can't sit inside a line.
        // Embeds on their own line are handled with the paragraph.
        const label = n.alias ?? target.replace(/#.*$/, '').split('/').pop()!.replace(/\.md$/, '')
        const url = h.link(target)
        // A label written as code ([[use-cache|`use cache`]], from imported docs) shows as code
        const shown = esc(label).replace(/`([^`]+)`/g, '<code>$1</code>')
        out += url ? `<a href="${esc(url)}" class="internal">${shown}</a>` : `<span class="unpublished">${shown}</span>`
        break
      }
    }
  }
  sync([])
  return out
}

export interface Heading {
  level: number
  text: string
  id: string
}

/**
 * The part of a note an embed asks for: `#Heading` is that heading and
 * everything under it, up to the next heading at the same level or above.
 * Block links (`#^id`) and unknown headings give null.
 */
/** A block id at the end of a block's text, Obsidian's ` ^id` */
const BLOCK_ID = /\s\^([A-Za-z0-9-]+)\s*$/

/** The last text of a paragraph or heading, where its ^id would be */
function idOf(b: Block): string | null {
  if (b.type !== 'paragraph' && b.type !== 'heading') return null
  const last = b.content.at(-1)
  return last?.type === 'text' ? (BLOCK_ID.exec(` ${last.text}`)?.[1] ?? null) : null
}

/** The block with this ^id, the id itself left out. A `^id` line on its own names the block before it (a list, a table) */
function blockById(blocks: Block[], id: string): Block[] | null {
  const want = id.toLowerCase()
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!
    if (idOf(b)?.toLowerCase() !== want) continue
    if (b.type !== 'paragraph' && b.type !== 'heading') continue
    const last = b.content.at(-1)! as Inline & { type: 'text' }
    const text = ` ${last.text}`.replace(BLOCK_ID, '').slice(1)
    // Only the id on this line: it names the block before it
    if (b.type === 'paragraph' && b.content.length === 1 && !text.trim()) return i > 0 ? [blocks[i - 1]!] : null
    return [{ ...b, content: [...b.content.slice(0, -1), ...(text ? [{ ...last, text }] : [])] }]
  }
  return null
}

export function sectionOf(blocks: Block[], hash: string | undefined): Block[] | null {
  if (!hash) return blocks
  if (hash.startsWith('^')) return blockById(blocks, hash.slice(1).trim())
  const want = hash.split('#').pop()!.trim()
  const plain = (b: Block & { type: 'heading' }) =>
    b.content
      .map((i) => (i.type === 'text' ? i.text : ''))
      .join('')
      .trim()
  const headings = blocks.map((b, i) => [b, i] as const).filter((x): x is readonly [Block & { type: 'heading' }, number] => x[0].type === 'heading')
  // Same text first (any script, any case), then the same slug
  const exact = headings.find(([b]) => plain(b).toLowerCase() === want.toLowerCase())
  const id = headingId(want)
  const loose = headings.find(([b]) => headingId(plain(b)) === id)
  const start = (exact ?? loose)?.[1] ?? -1
  if (start < 0) return null
  const level = (blocks[start] as Block & { type: 'heading' }).level
  let end = start + 1
  while (end < blocks.length && !(blocks[end]!.type === 'heading' && (blocks[end] as Block & { type: 'heading' }).level <= level)) end++
  return blocks.slice(start, end)
}

/** Tables of contents wait until every heading is known: they're filled in at the end */
const pendingTocs = new WeakMap<Map<string, number>, string[]>()
let blockSeq = 0
/** Code with `collapse` folds when it's longer than this */
const FOLD_LINES = 12

export function renderBlocks(blocks: Block[], h: RenderHooks, headings: Heading[] = [], ids = new Map<string, number>()): string {
  const top = !pendingTocs.has(ids)
  if (top) pendingTocs.set(ids, [])
  let html = renderBlockList(blocks, h, headings, ids)
  if (!top) return html
  const notes = footnotes(blocks, h)
  // Marks number in the order their notes are written, like GitHub's
  if (notes)
    html =
      html.replace(/<sup class="fn"><a href="#fn-([^"]+)">[^<]*<\/a><\/sup>/g, (all, id: string) =>
        notes.order.has(id) ? `<sup class="fn"><a href="#fn-${id}">${notes.order.get(id)}</a></sup>` : all,
      ) + notes.html
  const tocs = pendingTocs.get(ids)!
  pendingTocs.delete(ids)
  return tocs.length
    ? html.replace(/<!--hb-toc:(\d+)-->/g, (_, i: string) =>
        tocs[Number(i)] === undefined ? '' : renderBlock('toc', tocs[Number(i)]!, { link: h.link, markdown: () => '', headings, id: `hb${++blockSeq}` }),
      )
    : html
}

function renderBlockList(blocks: Block[], h: RenderHooks, headings: Heading[], ids: Map<string, number>): string {
  const plain = (items: Inline[]) =>
    items
      .map((i) => (i.type === 'text' ? i.text : i.type === 'wikilink' ? (i.alias ?? i.target) : ''))
      .join('')
      .replace(/\$/g, '')
  // <details> or <div> on its own lines, with Markdown and blank lines inside: one element around those blocks
  let skipTo = -1
  return blocks
    .map((b, bi): string => {
      if (bi <= skipTo) return ''
      const end = b.type === 'raw' && b.kind === 'html' ? containerEnd(blocks, bi) : -1
      if (end > bi) {
        skipTo = end
        const open = (b as { text: string }).text,
          close = (blocks[end] as { text: string }).text
        return wrapHtml(open, close, renderBlockList(blocks.slice(bi + 1, end), h, headings, ids), h)
      }
      switch (b.type) {
        case 'paragraph': {
          // A paragraph that is just ![[Note]] holds a whole note: no <p> around it
          const only = b.content.length === 1 ? b.content[0]! : null
          // A video on its own line takes its chapters from the lines under it, like YouTube's description
          const clip = only?.type === 'image' ? only.src : only?.type === 'wikilink' && only.embed ? only.target.split('|')[0]!.trim() : ''
          if (clip && isVideo(clip)) {
            nextChapters = parseChapters(blockLines(blocks[bi + 1]))
            const html = renderInline(b.content, h)
            nextChapters = []
            return `<p class="video">${html}</p>`
          }
          if (only?.type === 'wikilink' && only.embed && h.embed && !isImage(only.target.split('|')[0]!.trim())) {
            const html = h.embed(only.target.split('|')[0]!.trim())
            if (html) return `<div class="embed">${html}</div>`
          }
          // Pictures on one line, and nothing else: side by side
          if (isImageRow(b.content.map(rowPart))) return `<p class="images">${renderInline(b.content, h)}</p>`
          return `<p>${renderInline(b.content, h)}</p>`
        }
        case 'heading': {
          const text = plain(b.content)
          const id = uniqueHeadingId(text, ids)
          headings.push({ level: b.level, text, id })
          return `<h${b.level} id="${id}"><a class="anchor" href="#${id}" aria-hidden="true" tabindex="-1">#</a>${renderInline(b.content, h)}</h${b.level}>`
        }
        case 'code': {
          if (b.lang.toLowerCase() === 'base') {
            const table = h.base?.(b.text)
            if (table) return table
          }
          if (b.lang === 'mermaid') {
            const svg = h.mermaid?.(b.text)
            if (svg) return `<figure class="diagram" role="img" aria-label="Diagram">${svg}</figure>`
          }
          const lang = b.lang.toLowerCase()
          if (lang === 'form') {
            const form = h.form?.(b.text)
            if (form) return form
          } else if (claims(lang, b.text)) {
            if (lang === 'toc') {
              const list = pendingTocs.get(ids)!
              list.push(b.text)
              return `<!--hb-toc:${list.length - 1}-->`
            }
            // Headings inside tabs don't join the page's contents. A step's title does, one level under the heading before it
            const level = Math.min(Math.max((headings[headings.length - 1]?.level ?? 1) + 1, 2), 4)
            const heading = (text: string) => {
              const id = uniqueHeadingId(text, ids)
              headings.push({ level, text, id })
              return { id, level }
            }
            return renderBlock(lang, b.text, {
              link: h.link,
              markdown: (t, outline) => renderBlocks(parseBlocks(t), h, outline ? headings : [], ids),
              headings,
              heading,
              id: `hb${++blockSeq}`,
              collection: h.collection,
              pages: h.pages,
              asset: h.asset,
              frame: h.frame,
              ...(h.data ? { data: h.data } : {}),
              ...(h.liveMarks ? { live: true } : {}),
            })
          }
          // ```js app.js or ```js title="app.js": the language, then a file name shown above the code
          const [word = '', ...meta] = b.lang.split(/\s+/)
          const shell = word.toLowerCase()
          if (h.packageTabs && SHELL_LANGS.has(shell)) {
            const pm = packageCommands(b.text)
            if (pm)
              return tabsHtml(
                pm.map((x) => ({ title: x.manager, html: `<pre data-lang="bash"><code class="language-bash">${highlightHtml(x.code, 'bash')}</code></pre>` })),
                `hb${++blockSeq}`,
                { group: true, sync: 'pm' },
              )
          }
          // An API endpoint, ```http POST /v1/users on one line: the method as a colored badge before the path
          const endpoint = shell === 'http' && !meta.length ? /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) +(\S+)$/.exec(b.text.trim()) : null
          if (endpoint) return `<p class="hb-endpoint"><span class="api-method m-${endpoint[1]!.toLowerCase()}">${endpoint[1]}</span><code>${esc(endpoint[2]!)}</code></p>`
          // `collapse` folds long code under a View code button, `lines` numbers the lines, `wrap` wraps long ones, {1,3-5} marks lines
          const fold = meta.includes('collapse') && b.text.split('\n').length > FOLD_LINES
          const marks = lineSet(meta.find((m) => /^\{[\d,-]+\}$/.test(m)) ?? '')
          const rest = meta.filter((m) => !['collapse', 'lines', 'wrap'].includes(m) && !/^\{[\d,-]+\}$/.test(m)).join(' ')
          const title = (
            /title=(?:"([^"]*)"|'([^']*)'|(\S+))/
              .exec(rest)
              ?.slice(1)
              .find((x) => x !== undefined) ?? (/^[^{=\s][^=]*$/.test(rest) ? rest : '')
          ).trim()
          const cls = [meta.includes('lines') && 'numbered', meta.includes('wrap') && 'wrap'].filter(Boolean).join(' ')
          const pre = `<pre${word ? ` data-lang="${esc(word)}"` : ''}${cls ? ` class="${cls}"` : ''}><code${word ? ` class="language-${esc(word)}"` : ''}>${codeLines(b.text, word, marks, !!cls)}</code></pre>`
          const box = title ? `<figure class="code"><figcaption class="code-title">${esc(title)}</figcaption>${pre}</figure>` : pre
          return fold ? `<div class="hb-fold" data-folded>${box}<button type="button" class="hb-fold-toggle" aria-expanded="false">View code</button></div>` : box
        }
        case 'math':
          return `<div class="math">${h.math(b.text, true)}</div>`
        case 'quote': {
          // A published page is for people: [!agents] is only in its Markdown copy (its headings, links and pictures never reach the page), [!humans] is plain text here and left out of that copy
          if (h.readers && b.callout?.kind.toLowerCase() === 'agents') return ''
          const inner = renderBlockList(b.children, h, headings, ids)
          if (!b.callout) return `<blockquote>${inner}</blockquote>`
          const kind = esc(b.callout.kind.toLowerCase())
          if (h.readers && kind === 'humans') return inner
          const title = b.callout.title || b.callout.kind[0]!.toUpperCase() + b.callout.kind.slice(1)
          if (b.callout.fold) return `<details class="callout callout-${kind}"${b.callout.fold === '+' ? ' open' : ''}><summary>${esc(title)}</summary>${inner}</details>`
          // Untitled, the type names it (Obsidian's way). A docs site can show just the icon (callout-title-auto)
          return `<aside class="callout callout-${kind}"><p class="callout-title${b.callout.title ? '' : ' callout-title-auto'}">${esc(title)}</p>${inner}</aside>`
        }
        case 'list': {
          const tag = b.ordered ? 'ol' : 'ul'
          const start = b.ordered && b.start !== 1 ? ` start="${b.start}"` : ''
          const items = b.items
            .map((it) => {
              const body = it.children.length === 1 && it.children[0]!.type === 'paragraph' && b.tight ? renderInline(it.children[0]!.content, h) : renderBlockList(it.children, h, headings, ids)
              if (it.checked === null) return `<li>${body}</li>`
              return `<li class="task${it.checked ? ' done' : ''}"><input type="checkbox" class="h-checkbox" disabled${it.checked ? ' checked' : ''} aria-label="${it.checked ? 'Done' : 'Not done'}"> ${body}</li>`
            })
            .join('')
          return `<${tag}${start}${b.items.some((i) => i.checked !== null) ? ' class="tasks"' : ''}>${items}</${tag}>`
        }
        case 'hr':
          return '<hr>'
        case 'table': {
          const [head, ...rows] = b.rows
          const align = (i: number) => (b.align[i] ? ` style="text-align:${b.align[i]}"` : '')
          const cells = (r: Inline[][], tag: string) => r.map((c, i) => `<${tag}${align(i)}>${renderInline(c, h)}</${tag}>`).join('')
          // Column widths, from the dashes under the header: the table spans the page and splits it by them
          const total = b.widths?.reduce((x, y) => x + y, 0) ?? 0
          const cols = b.widths && total ? `<colgroup>${b.widths.map((w) => `<col style="width:${((w / total) * 100).toFixed(2)}%">`).join('')}</colgroup>` : ''
          const fixed = cols ? ` style="table-layout:fixed;width:100%;min-width:${Math.ceil((96 * total) / Math.min(...b.widths!))}px"` : ''
          return `<div class="table"><table${fixed}>${cols}<thead><tr>${cells(head ?? [], 'th')}</tr></thead><tbody>${rows.map((r) => `<tr>${cells(r, 'td')}</tr>`).join('')}</tbody></table></div>`
        }
        case 'raw':
          if (b.kind === 'html') return sanitizeHtml(b.text, h)
          if (b.kind === 'def') return ''
          return `<pre><code>${esc(b.text)}</code></pre>`
        default:
          return unknownBlock(b)
      }
    })
    .join('\n')
}

const fnId = (name: string) => headingId(name) || 'note'

/** Footnote definitions ([^1]: text) as a numbered list at the end of the page, each linked from its mark */
function footnotes(blocks: Block[], h: RenderHooks): { html: string; order: Map<string, number> } | null {
  const notes: [string, string][] = []
  for (const b of blocks) {
    if (b.type !== 'raw' || b.kind !== 'def') continue
    for (const part of b.text.split(/\n(?= {0,3}\[)/)) {
      const m = /^ {0,3}\[\^([^\]]+)\]:[ \t]*([\s\S]*)$/.exec(part)
      if (m) notes.push([m[1]!, m[2]!.replace(/^ {2,4}/gm, '').trim()])
    }
  }
  if (!notes.length) return null
  const items = notes.map(([name, text]) => `<li id="fn-${fnId(name)}">${renderBlocks(parseBlocks(text), h, [], new Map()).replace(/^<p>([\s\S]*)<\/p>$/, '$1')}</li>`)
  return { html: `\n<section class="footnotes" aria-label="Notes"><ol>${items.join('')}</ol></section>`, order: new Map(notes.map(([name], i) => [fnId(name), i + 1])) }
}

/** {1,3-5} as the line numbers it names */
function lineSet(spec: string): Set<number> {
  const out = new Set<number>()
  for (const part of spec.replace(/[{}]/g, '').split(',')) {
    const [a, b = a] = part.split('-').map(Number)
    if (a && b && b >= a && b - a < 5000) for (let n = a; n <= b; n++) out.add(n)
  }
  return out
}

/** Shiki's notation, a comment at the end of a line: [!code ++], [!code --], [!code highlight], [!code focus]. [!code ++:3] marks three lines, and a comment alone on its line marks the next */
const NOTATION = /[ \t]*(?:\/\/|#|--|<!--|\/\*|\{\/\*)[ \t]*\[!code (\+\+|--|highlight|hl|focus|error|warning)(?::(\d+))?\][ \t]*(?:-->|\*\/\}?|\*\/)?[ \t]*$/

/**
 * Highlighted code. With marked lines, diff rows, notation or line numbers, each line is its own
 * span, so a row can carry a background and a number
 */
function codeLines(code: string, lang: string, marks: Set<number>, always: boolean): string {
  const diff = resolveLang(lang) === 'diff'
  if (!marks.size && !always && !diff && !NOTATION.test(code.split('\n', 2000).find((l) => NOTATION.test(l)) ?? '')) return highlightHtml(code, lang)
  const kindOf = (n: string) => (n === '++' ? 'add' : n === '--' || n === 'error' ? 'del' : 'hl')
  const rows: string[] = [],
    noted: string[] = []
  let carry = { kind: '', left: 0 }
  for (const l of code.replace(/\n$/, '').split('\n')) {
    const m = NOTATION.exec(l)
    const text = m ? l.replace(NOTATION, '') : l
    if (m && !text.trim()) {
      carry = { kind: kindOf(m[1]!), left: Number(m[2] ?? 1) }
      continue
    }
    if (m) carry = { kind: kindOf(m[1]!), left: Number(m[2] ?? 1) }
    noted.push(carry.left > 0 ? carry.kind : '')
    carry.left--
    rows.push(text)
  }
  const kinds = rows.map((l, i) => {
    if (noted[i]) return noted[i]
    if (diff && /^\+(?!\+\+ )/.test(l)) return 'add'
    if (diff && /^-(?!-- )/.test(l)) return 'del'
    return marks.has(i + 1) ? 'hl' : ''
  })
  const clean = rows.join('\n')
  // Tokens can run over lines (a long comment): each line gets its piece
  const lines: string[] = ['']
  for (const t of tokenize(clean, lang)) {
    t.text.split('\n').forEach((piece, i) => {
      if (i) lines.push('')
      if (piece) lines[lines.length - 1] += t.kind ? `<span class="tok-${t.kind}">${esc(piece)}</span>` : esc(piece)
    })
  }
  return lines.map((l, i) => `<span class="line${kinds[i] ? ` ${kinds[i]}` : ''}">${l}\n</span>`).join('')
}

/** The raw HTML block that closes the <details> or <div> opened alone by the block at `at`, or -1 */
function containerEnd(blocks: Block[], at: number): number {
  const text = (blocks[at] as { text: string }).text.trim()
  const name = /^<(details|div)\b[^>]*>/i.exec(text)?.[1]?.toLowerCase()
  if (!name || new RegExp(`</${name}\\s*>`, 'i').test(text)) return -1
  let depth = 0
  for (let i = at + 1; i < blocks.length; i++) {
    const b = blocks[i]!
    if (b.type !== 'raw' || b.kind !== 'html') continue
    const t = b.text.trim()
    const opens = (t.match(new RegExp(`<${name}\\b`, 'gi')) ?? []).length,
      closes = (t.match(new RegExp(`</${name}\\s*>`, 'gi')) ?? []).length
    if (t === `</${name}>` && depth === 0) return i
    depth += opens - closes
    if (depth < 0) return -1
  }
  return -1
}

/** Every block type is handled above: this only runs for a type added to the parser and not here yet */
function unknownBlock(b: never): string {
  throw new Error(`No HTML for block ${JSON.stringify(b).slice(0, 40)}`)
}
