// Writing inline runs as Markdown text. inline.ts reads it back
import type { Inline, Mark } from './ast.ts'
import { markEq, parseInline, sameMarks } from './inline.ts'

const ALNUM = /[\p{L}\p{N}]/u

const MARK_ORDER: Mark['type'][] = ['link', 'strong', 'em', 'strike', 'highlight', 'code', 'raw']

/** How a run of marks is written. The first style is Hatch's own; the others are tried when it reads back as something else */
interface Style {
  em: '*' | '_'
  strong: '**' | '__'
  /** Escape every Markdown character in text, not just the ones that would start something on their own */
  loud: boolean
  /** Open links outside every other mark, so stars sit inside the brackets: a[~~b~~](u)~~c~~ */
  linkFirst: boolean
}
const STYLES: Style[] = [false, true].flatMap((loud) =>
  [false, true].flatMap((linkFirst) => (['*', '_'] as const).flatMap((em) => (['**', '__'] as const).map((strong) => ({ em, strong, loud, linkFirst })))),
)

function openToken(m: Mark, style: Style = STYLES[0]!): string {
  switch (m.type) {
    case 'strong':
      return style.strong
    case 'em':
      return style.em
    case 'strike':
      return '~~'
    case 'highlight':
      return '=='
    case 'code':
      return '`'
    case 'link':
      return '['
    case 'raw':
      return ''
  }
}

function closeToken(m: Mark, style: Style = STYLES[0]!): string {
  if (m.type === 'link') {
    const title = m.title !== undefined ? ` "${m.title}"` : ''
    const href = /[\s()]/.test(m.href) ? `<${m.href}>` : m.href
    return `](${href}${title})`
  }
  return openToken(m, style)
}

/** Characters a loud style escapes wherever they are: each can open or close something next to a mark */
const LOUD = /[*_~=!<>()|$#&]/

export function escapeText(text: string, atLineStart: boolean): string {
  return escapeWith(text, atLineStart, false)
}

/** `escapeText`, and with `loud` every character in LOUD too */
function escapeWith(text: string, atLineStart: boolean, loud: boolean): string {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    const prev = text[i - 1]
    const next = text[i + 1]
    if (c === '\\' || c === '*' || c === '`' || c === '[' || c === ']' || (loud && LOUD.test(c))) {
      out += '\\' + c
    } else if (c === '_') {
      const inWord = prev !== undefined && next !== undefined && ALNUM.test(prev) && ALNUM.test(next)
      out += inWord ? c : '\\' + c
    } else if ((c === '~' || c === '=') && next === c) {
      out += '\\' + c
    } else if (c === '$' && next !== undefined && /\S/.test(next) && text.indexOf('$', i + 1) !== -1) {
      out += '\\' + c
    } else if (c === '<' && next !== undefined && /[a-zA-Z/!]/.test(next)) {
      out += '\\' + c
    } else {
      out += c
    }
  }
  if (atLineStart) {
    out = out
      // Up to three spaces of indent still start a heading, list or quote
      .replace(/^( {0,3})(#{1,6})(\s|$)/, '$1\\$2$3')
      .replace(/^( {0,3})([-+])(\s|$)/, '$1\\$2$3')
      .replace(/^( {0,3})>/, '$1\\>')
      .replace(/^( {0,3})(\d+)([.)])(\s|$)/, '$1$2\\$3$4')
      // A line of only = or - under text is a heading underline, and --- alone is a rule
      .replace(/^( {0,3})([=-])(?=[=-]*[ \t]*$)/, '$1\\$2')
  }
  return out
}

function codeSpan(text: string): string {
  let ticks = '`'
  while (text.includes(ticks)) ticks += '`'
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : ''
  return ticks + pad + text + pad + ticks
}

/** Inline runs as the reader sees them: text runs with the same marks joined, breaks as text */
function runsKey(nodes: Inline[]): string {
  const out: [string, string, boolean][] = []
  for (const n of nodes) {
    let text: string
    if (n.type === 'text') text = n.text
    else if (n.type === 'wikilink') text = `\u0000${n.embed ? '!' : ''}${n.target}|${n.alias ?? ''}`
    else if (n.type === 'image') text = `\u0001${n.src}|${n.alt}|${n.title ?? ''}`
    else text = n.type === 'hardBreak' ? `\u0002${n.style}` : '\n'
    const kept = n.type === 'hardBreak' || n.type === 'softBreak' ? [] : n.marks
    const key = (ms: Mark[]) =>
      ms
        .map((m) => (m.type === 'link' ? `link ${m.href} ${m.title ?? ''}` : m.type))
        .sort()
        .join(',')
    const marks = key(kept)
    // Whether a space is bold or struck isn't kept: the writer moves spaces out of those marks
    const parts = n.type === 'text' ? text.split(/([ \t]+)/).filter(Boolean) : [text]
    for (const part of parts) {
      const m = n.type === 'text' && /^[ \t]+$/.test(part) ? key(kept.filter((x) => !FLANKED.has(x.type))) : marks
      const last = out.at(-1)
      if (last && last[1] === m && last[2] && n.type === 'text') last[0] += part
      else out.push([part, m, n.type === 'text'])
    }
  }
  return JSON.stringify(out.map(([t, m]) => [t, m]))
}

/**
 * Serialize flat inline runs back to Markdown.
 *
 * Hatch's own style (`*em*`, `**strong**`, few escapes) comes first. When it
 * would read back as something else, as `*a***b**` does where two runs of
 * stars meet, the other spellings are tried in turn: `_` for emphasis, `__`
 * for strong, then every Markdown character escaped. The first that reads
 * back as the same runs is kept.
 */
export function serializeInline(nodes: Inline[]): string {
  nodes = expelSpaces(joinRuns(nodes))
  const spans: number[] = []
  const first = writeInline(nodes, STYLES[0]!, spans)
  // Stars and tildes with a space or a letter on each side can only be read one way: reading
  // back to check is for the ones that touch punctuation or each other
  const plain = (c: string | undefined) => c === undefined || /[\s\p{L}\p{N}]/u.test(c)
  let risky = false
  for (let k = 0; k < spans.length && !risky; k += 3) risky = !plain(first[spans[k]! - 1]) || !plain(first[spans[k + 1]!])
  if (!risky) return first
  const want = runsKey(nodes)
  if (flanking(first, spans) && runsKey(parseInline(first)) === want) return first
  let fallback: string | null = null
  for (const style of STYLES.slice(1)) {
    const tokens: number[] = []
    const out = writeInline(nodes, style, tokens)
    if (runsKey(parseInline(out)) !== want) continue
    // Hatch reads more than CommonMark does: other apps need every token to open or close where it stands
    if (flanking(out, tokens)) return out
    fallback ??= out
  }
  return fallback ?? first
}

const UPUNCT = /[\p{P}\p{S}]/u
const SPACE = /\s/

/**
 * Whether every emphasis token can open or close where it stands, by
 * CommonMark's flanking rules. A token beside the same character is one run
 * with it, so the run's own neighbours count
 */
function flanking(out: string, spans: number[]): boolean {
  for (let k = 0; k < spans.length; k += 3) {
    let start = spans[k]!
    let end = spans[k + 1]!
    const ch = out[start]!
    while (start > 0 && out[start - 1] === ch && out[start - 2] !== '\\') start--
    while (out[end] === ch) end++
    const before = out[start - 1] ?? ' '
    const after = out[end] ?? ' '
    const left = !SPACE.test(after) && (!UPUNCT.test(after) || SPACE.test(before) || UPUNCT.test(before))
    const right = !SPACE.test(before) && (!UPUNCT.test(before) || SPACE.test(after) || UPUNCT.test(after))
    const open = spans[k + 2] === 1
    if (ch === '_') {
      if (open ? !(left && (!right || UPUNCT.test(before))) : !(right && (!left || UPUNCT.test(after)))) return false
    } else if (open ? !left : !right) return false
  }
  return true
}

/** Text runs with the same marks as one: two code runs side by side would otherwise write as one code span with a run of backticks in it */
function joinRuns(nodes: Inline[]): Inline[] {
  if (nodes.length < 2) return nodes
  const out: Inline[] = []
  for (const n of nodes) {
    const last = out.at(-1)
    if (n.type === 'text' && last?.type === 'text' && sameMarks(last.marks, n.marks)) out[out.length - 1] = { ...last, text: last.text + n.text }
    else if (n.type !== 'text' || n.text) out.push(n)
  }
  return out
}

/** Marks that can't start or end on a space: `** x**` is two stars and an x to every reader */
const FLANKED = new Set<Mark['type']>(['strong', 'em', 'strike', 'highlight'])

/**
 * Spaces at either end of a bold, italic, struck or highlighted run moved
 * outside it, as every Markdown editor writes them. The space looks the same
 * and the run reads back as written.
 */
function expelSpaces(nodes: Inline[]): Inline[] {
  const has = (n: Inline | undefined, m: Mark) => n !== undefined && n.type !== 'hardBreak' && n.type !== 'softBreak' && n.marks.some((x) => markEq(x, m))
  let out = nodes
  for (let pass = 0; pass < 8; pass++) {
    let changed = false
    const next: Inline[] = []
    for (let i = 0; i < out.length; i++) {
      const n = out[i]!
      if (n.type !== 'text' || n.marks.some((m) => m.type === 'code' || m.type === 'raw')) {
        next.push(n)
        continue
      }
      const lead = /^\s+/.exec(n.text)?.[0] ?? ''
      const tail = lead.length === n.text.length ? '' : (/\s+$/.exec(n.text)?.[0] ?? '')
      const starting = n.marks.filter((m) => FLANKED.has(m.type) && !has(next.at(-1), m))
      const ending = n.marks.filter((m) => FLANKED.has(m.type) && !has(out[i + 1], m))
      const outer = (drop: Mark[]) => n.marks.filter((m) => !drop.includes(m))
      if (lead.length === n.text.length) {
        // All space: it keeps only the marks that run on through both sides of it
        const edge = [...starting, ...ending]
        next.push(edge.length ? { type: 'text', text: lead, marks: outer(edge) } : n)
        if (edge.length) changed = true
        continue
      }
      if (lead && starting.length) {
        next.push({ type: 'text', text: lead, marks: outer(starting) })
        changed = true
      }
      const body = n.text.slice(lead && starting.length ? lead.length : 0, tail && ending.length ? n.text.length - tail.length : undefined)
      if (body) next.push({ ...n, text: body })
      if (tail && ending.length) {
        next.push({ type: 'text', text: tail, marks: outer(ending) })
        changed = true
      }
    }
    out = joinRuns(next)
    if (!changed) break
  }
  return out
}

/** Whether `out` ends with `ch` written as itself, not escaped by a backslash before it */
function bare(out: string, ch: string): boolean {
  if (!out.endsWith(ch)) return false
  let n = 0
  while (out[out.length - 2 - n] === '\\') n++
  return n % 2 === 0
}

/** `spans` collects where each emphasis token starts and ends, and 1 for an opening one, in threes */
function writeInline(nodes: Inline[], style: Style, spans: number[] = []): string {
  let out = ''
  /** Where the last text written ends: a ~ there is the text's own, not a token's */
  let textEnd = -1
  /** For each open mark, where its opening token ends */
  const openEnd: number[] = []
  let active: Mark[] = []
  /** For each open mark, where the text before its run of open tokens ended: marks opened together share one */
  const openedAt: number[] = []
  let lineStart = true

  /** Index of the node being written, so a mark can be measured by how far it runs from here */
  let here = 0
  /** How many nodes from here on carry `m` without a break. Soft breaks carry the marks around them */
  const reach = (m: Mark) => {
    let n = 0
    for (let j = here; j < nodes.length; j++) {
      const node = nodes[j]!
      if (node.type === 'softBreak') continue
      if (node.type === 'hardBreak' || !node.marks.some((x) => markEq(x, m))) break
      n++
    }
    return n
  }
  // A mark that runs further opens first, outside the others, so bold over two links is
  // **[a](u) [b](v)** and not [**a**](u)** **[**b**](v), whose bold space can't open
  const sorted = (ms: Mark[]) => {
    const far = new Map(ms.map((m) => [m, reach(m)]))
    const rank = (m: Mark) => (style.linkFirst && m.type === 'link' ? Infinity : far.get(m)!)
    return [...ms].sort((a, b) => rank(b) - rank(a) || MARK_ORDER.indexOf(a.type) - MARK_ORDER.indexOf(b.type))
  }

  const setMarks = (target: Mark[]) => {
    const marks = target.filter((m) => m.type !== 'code' && m.type !== 'raw')
    // Marks already open stay open and outside, so bold around a link is **a [x](u) b**,
    // not **a **[**x**](u)** b**, where the space before a closing ** keeps it from closing
    const still = active.filter((a) => marks.some((m) => markEq(a, m)))
    let want = [...still, ...sorted(marks.filter((m) => !still.some((a) => markEq(a, m))))]
    // keep the longest common prefix of active marks
    let keep = 0
    while (keep < active.length && keep < want.length && markEq(active[keep]!, want[keep]!)) keep++
    // Closing a mark that opened in the same run as one that stays (the * of ***x) reads back
    // wrong, so then everything closes and reopens in the usual order
    if (keep > 0 && keep < active.length && openedAt[keep] === openedAt[keep - 1]) {
      want = sorted(marks)
      keep = 0
      while (keep < active.length && keep < want.length && markEq(active[keep]!, want[keep]!)) keep++
    }
    // Closing stars after a space don't close, so a space the text ended with goes after them.
    // Where marks cross, a mark closes and opens again mid-run, which is where this happens
    // The innermost marks closing here that a space can't come before: the space goes after them
    let flankedClose = 0
    while (active.length - 1 - flankedClose >= keep && FLANKED.has(active[active.length - 1 - flankedClose]!.type)) flankedClose++
    const space = flankedClose ? (/[ \t]+$/.exec(out)?.[0] ?? '') : ''
    if (space) out = out.slice(0, -space.length)
    // A ~ or = the text ended with would make the closing ~~ or == three long
    const shut = active.length > keep ? closeToken(active[active.length - 1]!, style)[0] : ''
    if ((shut === '~' || shut === '=') && out.length === textEnd && bare(out, shut)) out = out.slice(0, -1) + '\\' + shut
    for (let k = active.length - 1; k >= keep; k--) {
      const open = openToken(active[k]!, style)
      if (FLANKED.has(active[k]!.type) && openEnd[k] === out.length && out.endsWith(open)) {
        // Nothing was written inside it (its only text was a space that moved out): no pair at all
        out = out.slice(0, -open.length)
        const i = spans.lastIndexOf(out.length)
        if (i !== -1 && i % 3 === 0) spans.splice(i, 3)
      } else {
        if (FLANKED.has(active[k]!.type)) spans.push(out.length, out.length + closeToken(active[k]!, style).length, 0)
        out += closeToken(active[k]!, style)
      }
      if (k === active.length - flankedClose) out += space
    }
    openedAt.length = keep
    openEnd.length = keep
    const at = out.length
    // Where the opening tokens that a space can't follow begin: after the last link opened here
    let from = -1
    for (let k = keep; k < want.length; k++) {
      openedAt.push(at)
      // A ! the text ended with would turn the link into a picture
      if (want[k]!.type === 'link' && bare(out, '!')) out = out.slice(0, -1) + '\\!'
      if (FLANKED.has(want[k]!.type)) spans.push(out.length, out.length + openToken(want[k]!, style).length, 1)
      out += openToken(want[k]!, style)
      openEnd.push(out.length)
      if (!FLANKED.has(want[k]!.type)) from = -1
      else if (from === -1) from = out.length - openToken(want[k]!, style).length
    }
    active = want
    return from
  }

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!
    here = i
    switch (node.type) {
      case 'text': {
        const from = setMarks(node.marks)
        let text = node.text
        // Opening stars before a space don't open, so a space the text starts with goes before them
        const verbatim = node.marks.some((m) => m.type === 'code' || m.type === 'raw')
        const space = from !== -1 && !lineStart && !verbatim ? (/^[ \t]+/.exec(text)?.[0] ?? '') : ''
        if (space && (space.length < text.length || i + 1 < nodes.length)) {
          out = out.slice(0, from) + space + out.slice(from)
          for (let k = 0; k < openedAt.length; k++) if (openedAt[k]! >= from) openedAt[k] = openedAt[k]! + space.length
          for (let k = 0; k < spans.length; k++) if (k % 3 !== 2 && spans[k]! >= from) spans[k] = spans[k]! + space.length
          for (let k = 0; k < openEnd.length; k++) if (openEnd[k]! >= from) openEnd[k] = openEnd[k]! + space.length
          text = text.slice(space.length)
        }
        if (node.marks.some((m) => m.type === 'code')) out += codeSpan(text)
        else if (node.marks.some((m) => m.type === 'raw')) out += text
        else {
          const escaped = escapeWith(text, lineStart, style.loud)
          // Nor may one it starts with follow an opening ~~ or ==
          out += (escaped[0] === '~' || escaped[0] === '=') && out.endsWith(escaped[0]) ? '\\' + escaped : escaped
          if (escaped) textEnd = out.length
        }
        lineStart = false
        break
      }
      case 'wikilink': {
        setMarks(node.marks)
        if (!node.embed && bare(out, '!')) out = out.slice(0, -1) + '\\!'
        out += `${node.embed ? '!' : ''}[[${node.target}${node.alias !== undefined ? '|' + node.alias : ''}]]`
        lineStart = false
        break
      }
      case 'image': {
        setMarks(node.marks)
        const title = node.title !== undefined ? ` "${node.title}"` : ''
        const src = /[\s()]/.test(node.src) ? `<${node.src}>` : node.src
        out += `![${escapeText(node.alt, false)}](${src}${title})`
        lineStart = false
        break
      }
      case 'hardBreak':
        setMarks([])
        out += node.style === 'spaces' ? '  \n' : '\\\n'
        lineStart = true
        break
      case 'softBreak': {
        // Marks the next run carries stay open over a soft break: closing them would turn
        // one link that wraps onto the next line into two links
        const after = nodes[i + 1]
        const carried = after && after.type !== 'hardBreak' && after.type !== 'softBreak' ? after.marks : []
        const from = setMarks(active.filter((a) => carried.some((m) => markEq(a, m))))
        // Marks that had to open again here (a link closed around them) open on the next line:
        // stars before a line break can't open
        if (from === -1) out += '\n'
        else {
          out = out.slice(0, from) + '\n' + out.slice(from)
          for (let k = 0; k < spans.length; k++) if (k % 3 !== 2 && spans[k]! >= from) spans[k] = spans[k]! + 1
          for (let k = 0; k < openEnd.length; k++) if (openEnd[k]! >= from) openEnd[k] = openEnd[k]! + 1
          for (let k = 0; k < openedAt.length; k++) if (openedAt[k]! >= from) openedAt[k] = openedAt[k]! + 1
        }
        lineStart = true
        break
      }
    }
  }
  here = nodes.length
  setMarks([])
  return out
}
