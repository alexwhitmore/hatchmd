/**
 * RSS 2.0, RSS 1.0 and Atom feeds, read into plain items a routine can pick
 * from: `{ title, items: [{ id, title, url, date, summary }] }`. A small
 * reader made for feeds, not a general XML parser. It scans once, forward,
 * with indexOf, so a hostile or broken feed costs time in proportion to its
 * size. A DOCTYPE in the prolog is refused (no entity tricks), and everything
 * comes out as text, never markup.
 */

export interface FeedItem {
  id: string
  title: string
  url: string
  /** ISO date, or empty when the feed gives none it can read */
  date: string
  /** Plain text, tags taken out, at most 500 characters */
  summary: string
}

export interface Feed {
  title: string
  items: FeedItem[]
}

const MAX_ITEMS = 1000
const MAX_NODES = 200_000
const MAX_DEPTH = 64

interface El {
  name: string
  /** The open tag's attribute text, as written */
  attrs: string
  kids: (El | string)[]
}

/** Past whitespace, processing instructions (<?xml?>, <?xml-stylesheet?>) and comments: the root tag's name, or null */
function rootName(xml: string): string | null {
  let i = 0
  for (;;) {
    while (i < xml.length && /\s/.test(xml[i]!)) i++
    if (xml.startsWith('<?', i)) {
      const end = xml.indexOf('?>', i + 2)
      if (end < 0) return null
      i = end + 2
    } else if (xml.startsWith('<!--', i)) {
      const end = xml.indexOf('-->', i + 4)
      if (end < 0) return null
      i = end + 3
    } else if (xml.startsWith('<!', i)) return '!'
    else if (xml[i] === '<') return /^[A-Za-z_][\w:.-]*/.exec(xml.slice(i + 1, i + 65))?.[0] ?? null
    else return null
  }
}

/** Does this answer look like a feed rather than JSON? */
export function looksLikeFeed(text: string): boolean {
  const root = rootName(text)
  return root === '!' || (root !== null && /^(rss|feed|rdf:RDF)$/i.test(root))
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

function decode(s: string): string {
  if (!s.includes('&')) return s
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : ''
    }
    return NAMED[e.toLowerCase()] ?? m
  })
}

/** The end of a tag that opens at `from`, past quoted attribute values, or -1 */
function tagEnd(xml: string, from: number): number {
  let quote = ''
  for (let i = from; i < xml.length; i++) {
    const c = xml[i]!
    if (quote) {
      if (c === quote) quote = ''
    } else if (c === '"' || c === "'") quote = c
    else if (c === '>') return i
  }
  return -1
}

/** One forward pass into elements and text. Unclosed elements close at the end. */
function scan(xml: string): El {
  const doc: El = { name: '#doc', attrs: '', kids: [] }
  const stack: El[] = [doc]
  let nodes = 0
  let i = 0
  let seenRoot = false
  const textUntil = (end: number) => {
    if (end > i) stack.at(-1)!.kids.push(decode(xml.slice(i, end)))
  }
  while (i < xml.length) {
    const lt = xml.indexOf('<', i)
    if (lt < 0) {
      textUntil(xml.length)
      break
    }
    textUntil(lt)
    if (++nodes > MAX_NODES) throw new Error('The feed is too big to read.')
    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4)
      i = end < 0 ? xml.length : end + 3
    } else if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9)
      stack.at(-1)!.kids.push(xml.slice(lt + 9, end < 0 ? xml.length : end))
      i = end < 0 ? xml.length : end + 3
    } else if (xml.startsWith('<?', lt)) {
      const end = xml.indexOf('?>', lt + 2)
      i = end < 0 ? xml.length : end + 2
    } else if (xml.startsWith('<!', lt)) {
      if (!seenRoot && /^<!DOCTYPE/i.test(xml.slice(lt, lt + 9))) throw new Error('The feed declares a DOCTYPE, which routines don’t read.')
      const end = xml.indexOf('>', lt + 2)
      i = end < 0 ? xml.length : end + 1
    } else if (xml[lt + 1] === '/') {
      const end = xml.indexOf('>', lt + 2)
      const name = xml.slice(lt + 2, end < 0 ? xml.length : end).trim()
      // Close back to the matching element; a stray close tag is ignored
      const at = stack.findLastIndex((e) => e.name === name)
      if (at > 0) stack.length = at
      i = end < 0 ? xml.length : end + 1
    } else {
      const end = tagEnd(xml, lt + 1)
      if (end < 0) break
      const raw = xml.slice(lt + 1, end)
      const self = raw.endsWith('/')
      const name = /^[A-Za-z_][\w:.-]*/.exec(raw)?.[0]
      i = end + 1
      if (!name) continue
      seenRoot = true
      const el: El = { name, attrs: raw.slice(name.length, self ? -1 : undefined), kids: [] }
      stack.at(-1)!.kids.push(el)
      if (!self && stack.length < MAX_DEPTH) stack.push(el)
    }
  }
  return doc
}

const els = (e: El, name: string) => e.kids.filter((k): k is El => typeof k !== 'string' && k.name.toLowerCase() === name.toLowerCase())

/** All the text inside an element, nested elements included */
function textOf(e: El): string {
  let out = ''
  const walk = (x: El) => {
    for (const k of x.kids) {
      if (typeof k === 'string') out += k
      else walk(k)
    }
  }
  walk(e)
  return out
}

/** The text of the first direct child, among these names in order, that has any */
function child(e: El, ...names: string[]): string {
  for (const n of names)
    for (const c of els(e, n)) {
      const t = textOf(c).trim()
      if (t) return t
    }
  return ''
}

const attr = (attrs: string, name: string) => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attrs)
  return m ? decode(m[1] ?? m[2] ?? '') : null
}

/** Markup becomes plain words on one line. Linear: each "<" is looked at once. */
function plain(html: string): string {
  let out = ''
  let i = 0
  while (i < html.length) {
    const lt = html.indexOf('<', i)
    if (lt < 0) {
      out += html.slice(i)
      break
    }
    out += html.slice(i, lt)
    const tag = /^<\s*(script|style)\b/i.exec(html.slice(lt, lt + 10))
    if (tag) {
      const close = html.toLowerCase().indexOf(`</${tag[1]!.toLowerCase()}`, lt)
      const gt = close < 0 ? -1 : html.indexOf('>', close)
      i = gt < 0 ? html.length : gt + 1
    } else {
      const gt = html.indexOf('>', lt)
      const next = html.indexOf('<', lt + 1)
      // "a < b" isn't a tag: keep it when a newer "<" comes before any ">"
      if (gt < 0 || (next >= 0 && next < gt)) {
        out += '<'
        i = lt + 1
      } else i = gt + 1
    }
    out += ' '
  }
  return decode(out).replace(/\s+/g, ' ').trim()
}

function isoDate(raw: string): string {
  if (!raw) return ''
  const t = Date.parse(raw.trim())
  return Number.isNaN(t) ? '' : new Date(t).toISOString()
}

const webAddress = (raw: string | null, base?: string): string => {
  if (!raw) return ''
  try {
    const u = new URL(raw.trim(), base)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : ''
  } catch {
    return ''
  }
}

/** Reads a feed, or throws with what's wrong in plain words */
export function parseFeed(xml: string, from?: string): Feed {
  const doc = scan(xml)
  const root = els(doc, 'rss')[0] ?? els(doc, 'feed')[0] ?? els(doc, 'rdf:RDF')[0]
  if (!root) throw new Error('It isn’t an RSS or Atom feed.')
  const atom = root.name.toLowerCase() === 'feed'
  const channel = atom ? root : (els(root, 'channel')[0] ?? null)
  if (!channel) throw new Error('It isn’t an RSS or Atom feed.')
  // RSS 2.0 keeps items in the channel, RSS 1.0 beside it
  const blocks = (atom ? els(root, 'entry') : [...els(channel, 'item'), ...(channel === root ? [] : els(root, 'item'))]).slice(0, MAX_ITEMS)
  const items: FeedItem[] = []
  for (const body of blocks) {
    // A title is text: what looks like markup in it stays as words
    const title = child(body, 'title').replace(/\s+/g, ' ').trim()
    let url = ''
    if (atom) {
      const links = els(body, 'link')
      const pick = links.find((l) => (attr(l.attrs, 'rel') ?? 'alternate') === 'alternate') ?? links[0]
      url = webAddress(pick ? attr(pick.attrs, 'href') : null, from)
    } else url = webAddress(child(body, 'link') || null, from)
    const guid = child(body, atom ? 'id' : 'guid')
    const summary = plain(child(body, 'summary', 'description', 'content', 'content:encoded')).slice(0, 500)
    const date = isoDate(child(body, 'published', 'updated', 'pubDate', 'dc:date'))
    const id = guid || url || title
    if (!id) continue
    items.push({ id, title, url, date, summary })
  }
  return { title: child(channel, 'title').replace(/\s+/g, ' ').trim(), items }
}
