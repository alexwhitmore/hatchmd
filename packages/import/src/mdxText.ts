/* Reading MDX text without a parser: frontmatter, JSX attributes, code ranges */
import { basename, dirname } from '@hatch/vault'

/** The few frontmatter fields we keep, read without a YAML library */
export function frontmatter(text: string): { fields: Record<string, string>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
  if (!m) return { fields: {}, body: text }
  const fields: Record<string, string> = {}
  // A value can go on over indented lines: a plain one that wraps, or a block after > or |
  let last: { key: string; block: '' | '>' | '|'; lines: string[] } | null = null
  const end = () => {
    if (last)
      fields[last.key] = last.lines
        .join(last.block === '|' ? '\n' : ' ')
        .trim()
        .replace(/^(["'])([\s\S]*)\1$/, '$2')
  }
  for (const line of m[1]!.split(/\r?\n/)) {
    const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line)
    if (kv) {
      end()
      const v = kv[2]!.trim(),
        block = /^([>|])[-+]?$/.exec(v)?.[1] as '>' | '|' | undefined
      last = { key: kv[1]!, block: block ?? '', lines: block ? [] : [v] }
    } else if (last && (last.block || last.lines[0]) && /^\s+\S/.test(line) && !/^\s*(- |#)/.test(line)) last.lines.push(line.trim())
    else if (last && !line.trim() && last.block) last.lines.push('')
    else {
      end()
      last = null
    }
  }
  end()
  return { fields, body: text.slice(m[0].length) }
}

/** Attributes of a JSX tag: name="x", name='x', name={2}, name={"x"}, name={['a', 'b']}, and bare names as true */
export function jsxAttrs(src: string): Record<string, string | string[] | true> {
  const out: Record<string, string | string[] | true> = {}
  // A {value} can hold one level of braces or a tag: icon={<InfoIcon />}, style={{ a: 1 }}
  const re = /([A-Za-z_][\w-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|\{((?:[^{}]|\{[^{}]*\})*)\}))?/g
  for (const m of src.matchAll(re)) {
    const [, name, dq, sq, expr] = m
    if (dq !== undefined || sq !== undefined) out[name!] = (dq ?? sq)!
    else if (expr !== undefined) {
      const e = expr.trim()
      const list = /^\[([\s\S]*)\]$/.exec(e)
      if (list) out[name!] = [...list[1]!.matchAll(/(["'`])((?:(?!\1).)*)\1/g)].map((x) => x[2]!)
      else out[name!] = e.replace(/^(["'`])([\s\S]*)\1$/, '$2')
    } else out[name!] = true
  }
  return out
}
export const attr = (a: Record<string, string | string[] | true>, ...names: string[]) => {
  for (const n of names) {
    const v = a[n]
    if (typeof v === 'string') return v
  }
  return ''
}

/** Take the shared indent off a block of lines */
export function dedent(text: string): string {
  const lines = text.replace(/^\n+|\s+$/g, '').split('\n')
  const ind = Math.min(...lines.filter((l) => l.trim()).map((l) => /^ */.exec(l)![0].length))
  return Number.isFinite(ind) && ind > 0 ? lines.map((l) => l.slice(ind)).join('\n') : lines.join('\n')
}

/** The longest run of backticks that starts a line, so a block around it can use one more */
export const fenceFor = (inner: string) => '`'.repeat(Math.max(3, ...[...inner.matchAll(/^\s*(`{3,})/gm)].map((m) => m[1]!.length + 1)))

/** Ranges of the text that are fenced code, where tags are just text */
export function codeRanges(text: string): [number, number][] {
  const out: [number, number][] = []
  // A fence closes with at least as many of its marks as opened it
  const re = /^[ \t]*(([`~])\2{2,})[^\n]*\n[\s\S]*?^[ \t]*\1\2*[ \t]*$/gm
  for (const m of text.matchAll(re)) out.push([m.index, m.index + m[0].length])
  // `code spans` too, like `<Badge>` in a sentence
  for (const m of text.matchAll(/(`+)(?!`)[^\n]*?[^`]\1(?!`)/g)) out.push([m.index, m.index + m[0].length])
  return out
}

/** A heading left with nothing under it, because what was under it couldn't come along, goes too */
export function dropEmptySections(text: string): string {
  const ranges = codeRanges(text)
  const heads = [...text.matchAll(/^(#{2,6}) [^\n]*$/gm)].filter((m) => !ranges.some(([a, b]) => m.index >= a && m.index < b))
  let out = text
  for (let i = heads.length - 1; i >= 0; i--) {
    const h = heads[i]!
    const next = heads[i + 1]
    const end = next ? next.index : text.length
    // Empty when only blank lines follow before a heading of the same or a higher level, or the end
    const empty = !text.slice(h.index + h[0].length, end).trim() && (!next || next[1]!.length <= h[1]!.length)
    if (empty) out = out.slice(0, h.index) + out.slice(h.index + h[0].length)
  }
  return out
}

/**
 * Sibling folders that hold the same pages, like Radix UI, Base UI and React Aria: most of
 * their page names match. Biggest first, which becomes the default
 */
export function variantFolders(paths: string[]): string[] {
  const names = new Map<string, Set<string>>()
  for (const p of paths) {
    const dir = dirname(p)
    if (!dir) continue
    names.set(dir, (names.get(dir) ?? new Set()).add(basename(p).toLowerCase()))
  }
  const found = new Map<string, number>()
  const byParent = new Map<string, string[]>()
  for (const d of names.keys()) byParent.set(dirname(d), [...(byParent.get(dirname(d)) ?? []), d])
  for (const dirs of byParent.values()) {
    const big = dirs.filter((d) => names.get(d)!.size >= 3)
    if (big.length < 2) continue
    const [first, ...rest] = big.toSorted((a, b) => names.get(b)!.size - names.get(a)!.size)
    const shared = (d: string) => [...names.get(d)!].filter((n) => names.get(first!)!.has(n)).length / names.get(d)!.size
    const same = rest.filter((d) => shared(d) >= 0.8)
    if (!same.length) continue
    for (const d of [first!, ...same]) {
      const label = basename(d).replace(/^\d{1,2}[\s._-]+(?=\S)/, '')
      found.set(label, Math.max(found.get(label) ?? 0, names.get(d)!.size))
    }
  }
  return [...found.entries()].toSorted((a, b) => b[1] - a[1]).map(([l]) => l)
}

/** A callout in Markdown: > [!kind] Title */
export const quote = (kind: string, title: string, body: string, fold = '') =>
  `> [!${kind}]${fold}${title ? ` ${title}` : ''}\n${body
    .split('\n')
    .map((l) => (l ? `> ${l}` : '>'))
    .join('\n')}`

/** Leave out import and export statements, which can run over several lines, but not inside code */
export function dropModuleLines(text: string): string {
  const out: string[] = []
  let fence = ''
  let open = 0
  let tpl = false
  // A page's own <script> and <style> blocks (VitePress, Docusaurus) run on the original site only
  let tag = ''
  for (const line of text.split('\n')) {
    if (tag) {
      if (line.includes(`</${tag}>`)) tag = ''
      continue
    }
    if (open > 0 || tpl) {
      // Brackets inside a template string (export const sql = `...`) don't count
      if (odd(line)) tpl = !tpl
      else if (!tpl) open += depth(line)
      continue
    }
    const f = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]
    if (f && (!fence || (f[0] === fence[0] && f.length >= fence.length && !line.trim().slice(f.length).trim()))) fence = fence ? '' : f
    const block = fence ? null : /^<(script|style)\b[^>]*>/.exec(line)
    if (block) {
      if (!line.includes(`</${block[1]}>`)) tag = block[1]!
      continue
    }
    if (!fence && /^(import|export)\s/.test(line)) {
      tpl = odd(line)
      open = tpl ? 0 : Math.max(0, depth(line))
      continue
    }
    out.push(line)
  }
  return out.join('\n')
}
const odd = (line: string) => (line.match(/`/g)?.length ?? 0) % 2 === 1
const depth = (line: string) => (line.match(/[{([]/g)?.length ?? 0) - (line.match(/[})\]]/g)?.length ?? 0)

/** Docusaurus :::note Title ... ::: */
export function admonitions(text: string): string {
  const kinds: Record<string, string> = { note: 'note', tip: 'tip', info: 'info', warning: 'warning', caution: 'warning', danger: 'danger', important: 'important', details: 'note', 'code-group': '' }
  const lines = text.split('\n')
  const out: string[] = []
  // Docusaurus (:::tip[Title]) and VitePress (::: tip Title, ::: details, ::: code-group), indented or nested,
  // with 3 or more colons and {attributes}. Code fences are left alone
  const open = /^(\s*)(:{3,})\s*([\w-]+)(?:\[([^\]]*)\])?(?:\s+([^{\n]*?))?\s*(\{[^}]*\})?\s*$/
  let fence = ''
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const f = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]
    if (f && (!fence || (f[0] === fence[0] && f.length >= fence.length && !line.trim().slice(f.length).trim()))) fence = fence ? '' : f
    const m = fence ? null : open.exec(line)
    const kind = m ? kinds[m[3]!.toLowerCase()] : undefined
    if (!m || kind === undefined) {
      out.push(line)
      continue
    }
    // The matching close: the same colons or more, counting ones opened inside
    let depth = 0
    let end = -1
    for (let j = i + 1; j < lines.length; j++) {
      const c = /^\s*(:{3,})\s*$/.exec(lines[j]!)
      if (c && depth === 0 && c[1]!.length >= m[2]!.length) {
        end = j
        break
      }
      if (c) depth--
      else if (/^\s*:{3,}\s*[\w-]/.test(lines[j]!)) depth++
    }
    if (end < 0) {
      out.push(line)
      continue
    }
    const pad = m[1]!
    const body = admonitions(
      lines
        .slice(i + 1, end)
        .map((l) => (l.startsWith(pad) ? l.slice(pad.length) : l.trimStart()))
        .join('\n'),
    ).trim()
    const title = (m[4] ?? m[5] ?? '').trim()
    const md = m[3]!.toLowerCase() === 'code-group' ? codeGroup(body) : quote(kind, m[3]!.toLowerCase() === 'details' ? title || 'Details' : title, body, m[3]!.toLowerCase() === 'details' ? '-' : '')
    // A blank line on each side, so the next paragraph doesn't join it
    out.push('', ...md.split('\n').map((l) => (l ? pad + l : l)), '')
    i = end
  }
  return out.join('\n')
}

/** VitePress ::: code-group: its code blocks as tabs, named by [label] or file name */
function codeGroup(body: string): string {
  const fences = [...body.matchAll(/^(`{3,}|~{3,})(\w[\w+#-]*)?([^\n]*)\n([\s\S]*?)^\1[ \t]*$/gm)]
  if (fences.length < 2) return body
  const tabs = fences.map((m) => `tab: ${(/\[([^\]]+)\]/.exec(m[3]!)?.[1] ?? m[3]!.trim()) || m[2] || 'Code'}\n\`\`\`${m[2] ?? ''}\n${m[4]!.replace(/\n$/, '')}\n\`\`\``)
  return `\`\`\`\`tabs\n${tabs.join('\n\n')}\n\`\`\`\``
}

/** Next.js notes, written as a quote that starts "**Good to know**:", as callouts */
export function goodToKnow(text: string): string {
  // The indent is spaces only: \s would take the blank line before it too, and split the callout from its text
  return text.replace(/^([ \t]*)> \*\*(Good to know|Note|Warning|Tip|Important):?\*\*:?[ \t]*(.*)$/gm, (_, pad: string, label: string, rest: string) => {
    const kind = /warning/i.test(label) ? 'warning' : /tip/i.test(label) ? 'tip' : /important/i.test(label) ? 'important' : 'note'
    return `${pad}> [!${kind}] ${label}${rest.trim() ? `\n${pad}> ${rest.trim()}` : ''}`
  })
}

/**
 * Syntax other tools add that would show as text here: heading ids ({#install}) and tags in
 * headings (VitePress), and Docusaurus's highlight comments in code
 */
export function cleanSyntax(text: string): string {
  let fence = ''
  return text
    .split('\n')
    .flatMap((line) => {
      const f = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]
      if (f && (!fence || (f[0] === fence[0] && f.length >= fence.length && !line.trim().slice(f.length).trim()))) fence = fence ? '' : f
      else if (fence) return /^\s*(\/\/|#|--|<!--|\/\*|\{\/\*)\s*highlight-(next-line|start|end)\s*(\*\/\}?|-->)?\s*$/.test(line) ? [] : [line]
      // A JSX space ({' '}, often at a line's end) is just the space between words
      const words = line.replace(/\{(['"]) \1\}/g, ' ')
      if (/^\s*#{1,6}\s/.test(words)) return [words.replace(/^(\s*#{1,6}\s+)(.*)$/, (_, h: string, rest: string) => h + headingText(rest))]
      return [words]
    })
    .join('\n')
}

const ACRONYMS = new Set(['api', 'ui', 'cli', 'sdk', 'faq', 'url', 'css', 'html', 'json', 'mcp', 'ai', 'ssr', 'ssg', 'seo', 'jsx', 'tsx', 'http', 'rest', 'sql', 'id', 'ux', 'io', 'llm', 'llms'])

/** A file or folder name as a label: 01-api-reference becomes "API reference" */
export const labelOf = (name: string) =>
  name
    .replace(/^\d+[-_.]\s*|^\(|\)$/g, '')
    .replace(/[-_]+/g, ' ')
    .split(' ')
    .map((w, i) => (ACRONYMS.has(w.toLowerCase()) ? w.toUpperCase() : i === 0 ? w.replace(/^\w/, (c) => c.toUpperCase()) : w))
    .join(' ')
    .trim()

/** A heading's text without ids ({#install}, Nextra's [#install]) or tags, as a title */
export const headingText = (text: string) =>
  text
    .replace(/\s*(\{#[^\s{}]+\}|\[#[^\s\]]+\])\s*$/, '')
    .replace(/(`+)[^`]*?\1|<(?!\/?[A-Z])[^>]*>/g, (t) => (t.startsWith('`') ? t : ''))
    .trim()

/** A value for YAML, quoted when it needs to be */
export const yamlText = (v: string) => (/^[\w .,!?()'/-]*$/.test(v) && !/^[-?!]|: /.test(v) && v.trim() === v && v ? v : JSON.stringify(v))

/** Text outside code, inline code included, changed by fn. The Markdown inside tabs and steps blocks counts as text too */
export function mapProse(text: string, fn: (s: string) => string): string {
  const lines = text.split('\n')
  const out: string[] = []
  let plain: string[] = []
  const flush = () => {
    // Inline code is held aside, so a link written [`like this`](/x) is still one link
    const held: string[] = []
    if (plain.length) out.push(fn(plain.join('\n').replace(/(`+)[^`]*?\1/g, (c) => `\u0000${held.push(c) - 1}\u0000`)).replace(/\u0000(\d+)\u0000/g, (_, i: string) => held[Number(i)]!))
    plain = []
  }
  for (let i = 0; i < lines.length;) {
    const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(lines[i]!)
    if (!open) {
      plain.push(lines[i++]!)
      continue
    }
    const close = new RegExp(`^ {0,3}${open[1]![0]}{${open[1]!.length},}\\s*$`)
    let j = i + 1
    while (j < lines.length && !close.test(lines[j]!)) j++
    flush()
    out.push(lines[i]!)
    if (j > i + 1) out.push(/^(tabs|steps)\b/.test(open[2]!.trim()) ? mapProse(lines.slice(i + 1, j).join('\n'), fn) : lines.slice(i + 1, j).join('\n'))
    if (j < lines.length) out.push(lines[j]!)
    i = j + 1
  }
  flush()
  return out.join('\n')
}

/**
 * A paragraph that starts with an HTML tag stays HTML, so Markdown pictures in it would show as text.
 * They go back to <img>, with the vault path the site turns into the picture's address
 */
export function htmlBlockPictures(text: string): string {
  const q = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
  return text
    .split(/(\n[ \t]*\n)/)
    .map((para) =>
      /^\s*<(?!img\b)[a-zA-Z][\w-]*(?:\s[^>]*)?>/.test(para)
        ? para.replace(
            /!\[\[([^\]|#]+)(?:\|([^\]]*))?\]\]|!\[([^\]\n]*)\]\(([^)\s#]+)(?:#[^)\s]*)?\)/g,
            (_, wiki?: string, walt?: string, alt?: string, src?: string) => `<img src="${q(wiki ?? src!)}" alt="${q(walt ?? alt ?? '')}">`,
          )
        : para,
    )
    .join('')
}

/** Content shown for one of two styles the reader picks between, by its class (Vue's API preference) */
const EITHER: Record<string, { label: string; other: string }> = {
  'composition-api': { label: 'Composition API', other: 'options-api' },
  'options-api': { label: 'Options API', other: 'composition-api' },
}

/**
 * Either/or content becomes tabs that switch together, the first style first: <div class="options-api">
 * beside <div class="composition-api">. A part for one style only gets a tab saying so. In a sentence,
 * where tabs can't go, the first style's words stay
 */
/** The code fence open after a line, given the one open before it ('' when none) */
function fenceAt(line: string, open: string): string {
  const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
  if (!f) return open
  if (!open) return f[1]!
  return f[1]![0] === open[0] && f[1]!.length >= open.length && !f[2]!.trim() ? '' : open
}

export function eitherOr(text: string): string {
  // Vue marks a heading for one style with \* or \*\* at its end: the mark goes, the heading stays
  if (/^#{1,6} .*\\\*[ \t]*$/m.test(text)) text = mapProse(text, (t) => t.replace(/^(#{1,6} .*?)[ \t]*(?:\\\*){1,2}[ \t]*$/gm, '$1'))
  if (!/class="(?:options|composition)-api"/.test(text)) return text
  const lines = text.split('\n')
  const out: string[] = []
  const open = (l: string | undefined) => /^<div class="([\w-]+)">\s*$/.exec(l ?? '')?.[1]
  // The lines inside a div that opens at i, and the line after its close
  const body = (i: number): [string[], number] => {
    let depth = 0
    let code = ''
    for (let j = i; j < lines.length; j++) {
      code = fenceAt(lines[j]!, code)
      // Tags inside code, // <div ref="el"> say, aren't markup
      if (code || /^ {0,3}(`{3,}|~{3,})/.test(lines[j]!)) continue
      depth += (lines[j]!.match(/<div\b/g) ?? []).length - (lines[j]!.match(/<\/div>/g) ?? []).length
      if (depth <= 0) return [lines.slice(i + 1, j), j + 1]
    }
    return [lines.slice(i + 1), lines.length]
  }
  let fence = ''
  for (let i = 0; i < lines.length;) {
    const line = lines[i]!
    const was = fence
    fence = fenceAt(line, fence)
    const kind = was || fence ? undefined : open(line)
    if (!kind || !EITHER[kind]) {
      out.push(line)
      i++
      continue
    }
    const parts = new Map<string, string>()
    let [inner, next] = body(i)
    parts.set(kind, inner.join('\n').trim())
    let k = next
    while (k < lines.length && !lines[k]!.trim()) k++
    if (open(lines[k]) === EITHER[kind].other) {
      ;[inner, next] = body(k)
      parts.set(EITHER[kind].other, inner.join('\n').trim())
    }
    // Both are one link with the same words, like Try it in the Playground: one line with a link for each style, no tabs
    const links = Object.keys(EITHER).map((cls) => /^\[([^\]]+)\]\((\S+)\)$/.exec(parts.get(cls) ?? ''))
    if (links.every((m) => m && m[1] === links[0]![1])) {
      out.push(
        `${links[0]![1]}: ${Object.values(EITHER)
          .map(({ label }, n) => `[${label}](${links[n]![2]})`)
          .join(', ')}`,
      )
      i = next
      continue
    }
    const tabs = Object.entries(EITHER).map(([cls, { label }]) => `tab: ${label}\n${parts.get(cls) || `This part is only for the ${EITHER[EITHER[cls]!.other]!.label}.`}`)
    const all = tabs.join('\n\n')
    const fenceStr = '`'.repeat(Math.max(4, ...[...all.matchAll(/^\s*(`{3,})/gm)].map((m) => m[1]!.length + 1)))
    out.push(`${fenceStr}tabs\n${all}\n${fenceStr}`)
    i = next
  }
  const first = Object.keys(EITHER)[0]!
  return mapProse(out.join('\n'), (t) =>
    t
      .replace(/<span class="([\w-]+)">((?:(?!<\/span>)[\s\S])*)<\/span>\s*<span class="([\w-]+)">((?:(?!<\/span>)[\s\S])*)<\/span>/g, (all, a: string, x: string, b: string, y: string) =>
        EITHER[a]?.other === b ? (a === first ? x : y) : all,
      )
      .replace(/<span class="([\w-]+)">((?:(?!<\/span>)[\s\S])*)<\/span>/g, (all, a: string, x: string) => (EITHER[a] ? (a === first ? x : '') : all)),
  )
}
