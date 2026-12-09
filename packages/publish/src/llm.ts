import { blockDef, type PageNode, parseBlock } from '@hatch/blocks'
import { mapOutsideCode } from '@hatch/vault'
import type { DocsNav } from './docs.ts'
import { SKILL_INDEX, type SkillConfig, writeSkill } from './agentSkill.ts'
import { llmsTxt } from './seo.ts'
import type { Page } from './templates.ts'

/*
 * Every docs page as plain Markdown, for AI tools: at its own address with
 * .md on the end, and all together in llms-full.txt. Made from the note's own
 * text, with only what the page itself shows: no properties, no comments (%% or HTML), no
 * collections or forms, and links to notes that aren't published become their
 * plain names.
 */

export interface MdLinks {
  /** What a ```pages block lists, with links from the site's root. Without it, the block stays as written */
  pages?(folder: string, depth: number): PageNode[] | string
  /** A site address (from the root) as the Markdown links it */
  at?(path: string): string
  /** A [[note]] or relative link: its address, or null when it isn't published */
  page(target: string): string | null
  /** A picture or file: its address, or null */
  asset(target: string): string | null
}

const WIKI = /(!?)\[\[([^\]|\n]+?)(?:\|([^\]\n]*))?\]\]/g
const QUOTED_WIKI = /(["'])\[\[([^\]|\n]+?)(?:\|[^\]\n]*)?\]\]\1/g
const MD_LINK = /(!?)\[([^\]\n]*)\]\(([^)\s]+)(\s+"[^"]*")?\)/g

/** Blocks whose insides are Markdown, not code */
const MARKDOWN_INSIDE = new Set(['tabs', 'steps', 'columns'])

/** Leave out collections, forms and charts drawn from a collection, wherever they sit (in tabs, callouts or lists): on the page they show only published notes */
function dropPrivateBlocks(text: string): string {
  const out: string[] = []
  const stack: { fence: string; lang: string; at: number }[] = []
  for (const line of text.split('\n')) {
    // A fence can sit inside a callout or a list item
    const m = /^(?:[ \t]*>)*[ \t]*(`{3,}|~{3,})\s*([\w-]*)/.exec(line)
    const top = stack[stack.length - 1]
    out.push(line)
    if (!m) continue
    if (top && m[1]![0] === top.fence[0] && m[1]!.length >= top.fence.length && !m[2]) {
      stack.pop()
      const lines = out.slice(top.at)
      if (top.lang === 'base' || top.lang === 'form' || (top.lang === 'chart' && lines.some((l) => /^(?:[ \t]*>)*[ \t]*collection\s*:/.test(l)))) out.length = top.at
      continue
    }
    // Inside code, a fence is text. Tabs and steps hold Markdown, so blocks open inside them
    if (top && !MARKDOWN_INSIDE.has(top.lang)) continue
    stack.push({ fence: m[1]!, lang: m[2]!.toLowerCase(), at: out.length - 1 })
  }
  return out.join('\n')
}

/**
 * The Markdown copy is for agents: a `> [!agents]` callout becomes plain text (its title line dropped), a
 * `> [!humans]` one is left out. The page does the reverse (`readers` in @hatch/text). Also inside lists, quotes
 * and the Markdown of tabs, steps and columns. Code keeps them as written
 */
function forAgents(text: string): string {
  const out: string[] = []
  const stack: { fence: string; code: boolean }[] = []
  let mode: { kind: string; at: string } | null = null
  for (const line of text.split('\n')) {
    if (mode) {
      const rest = line.startsWith(mode.at) ? /^[ \t]*>[ \t]?(.*)$/.exec(line.slice(mode.at.length)) : null
      if (rest) {
        if (mode.kind === 'agents') out.push(mode.at + rest[1]!)
        continue
      }
      mode = null
    }
    const top = stack[stack.length - 1]
    const m = /^(?:[ \t]*>)*[ \t]*(`{3,}|~{3,})\s*([\w-]*)/.exec(line)
    if (m) {
      if (top && m[1]![0] === top.fence[0] && m[1]!.length >= top.fence.length && !m[2]) stack.pop()
      else if (!top?.code) stack.push({ fence: m[1]!, code: !MARKDOWN_INSIDE.has(m[2]!.toLowerCase()) })
      out.push(line)
      continue
    }
    const open = top?.code ? null : /^((?:[ \t]*>)*[ \t]*)>[ \t]*\[!(agents|humans)\][-+]?/i.exec(line)
    if (open) {
      mode = { kind: open[2]!.toLowerCase(), at: open[1]! }
      continue
    }
    out.push(line)
  }
  return out.join('\n')
}

const name = (target: string) => {
  const [file = '', head = ''] = target.split('#')
  return file ? file.split('/').pop()!.replace(/\.md$/i, '') : head
}

/** Run `fn` over the text outside code: code blocks and `code spans` stay as they are, the Markdown inside tabs and steps doesn't */
function outsideCode(text: string, fn: (s: string) => string, inComponent: (s: string) => string): string {
  const stack: { fence: string; code: boolean; component: boolean }[] = []
  return text
    .split('\n')
    .map((line) => {
      const m = /^\s*(`{3,}|~{3,})\s*([\w-]*)/.exec(line)
      const top = stack[stack.length - 1]
      if (m) {
        if (top && m[1]![0] === top.fence[0] && m[1]!.length >= top.fence.length && !m[2]) {
          stack.pop()
          return line
        }
        if (!top?.code) {
          const lang = m[2]!.toLowerCase()
          stack.push({ fence: m[1]!, code: !MARKDOWN_INSIDE.has(lang), component: !!lang && !!blockDef(lang) })
          return line
        }
      }
      if (top?.component && top.code) return inComponent(line)
      return top?.code ? line : mapOutsideCode(line, fn)
    })
    .join('\n')
}

/** One page as Markdown: its title and description, then its text */
export function pageMarkdown(source: string, page: { title: string; lead?: string }, links: MdLinks): string {
  // The same front matter the page leaves out, whatever the line endings
  let body = source.replace(/\r\n?/g, '\n').replace(/^---[ \t]*\n(?:[\s\S]*?\n)?---[ \t]*(?:\n|$)/, '')
  body = dropPrivateBlocks(forAgents(body))
  // A page tree becomes the list of links it shows
  if (links.pages) body = body.replace(/^```pages[ \t]*\n([\s\S]*?)^```[ \t]*$/gm, (all, src: string) => treeMarkdown(src, links) ?? all)
  // HTML comments never show on the page, so they stay out of its Markdown too (code keeps them)
  body = body
    .split(/(^```[\s\S]*?^```|`[^`\n]*`)/m)
    .map((part, i) => (i % 2 ? part : part.replace(/<!--[\s\S]*?-->/g, '')))
    .join('')
  body = outsideCode(
    body,
    (text) =>
      text
        .replace(MD_LINK, (all, bang: string, label: string, href: string) => {
          if (/^(https?:|mailto:|#)/i.test(href)) return all
          if (/^[a-z][\w+.-]*:/i.test(href)) return label
          const url = bang ? links.asset(href) : links.page(href)
          return url ? `${bang}[${label}](${url})` : bang ? '' : label
        })
        .replace(WIKI, (_, bang: string, target: string, alias?: string) => {
          const t = target.trim()
          const label = alias?.trim() || name(t)
          if (bang) {
            const url = links.asset(t)
            return url ? `![${label}](${url})` : ''
          }
          const url = links.page(t)
          return url ? `[${label}](${url})` : label
        }),
    // Links written inside components, like link: "[[Quickstart]]"
    (line) => line.replace(QUOTED_WIKI, (_, q: string, target: string) => `${q}${links.page(target.trim()) ?? ''}${q}`),
  )
  body = body.trim().replace(/^# .*\n+/, '')
  return `# ${page.title}\n\n${page.lead ? `> ${page.lead.replace(/\s+/g, ' ')}\n\n` : ''}${body}\n`
}

/** Where a page's Markdown lives: "guides/start/" -> "guides/start.md", home -> "index.md" */
export const mdPath = (url: string) => (url ? `${url.replace(/\/$/, '')}.md` : 'index.md')

/**
 * A docs site's files for AI tools: each page's Markdown at its address with .md
 * on the end, all of them in llms-full.txt, each top-level folder's in its own
 * (guides/llms-full.txt) so an agent can read one part of a big site, and
 * llms.txt listing them by folder in sidebar order. Section files follow Fumadocs.
 * With the site's address known, also an agent skill that reads those pages (agentSkill.ts).
 */
export async function docsMarkdown(
  site: { title: string; description: string; url?: string },
  nav: Pick<DocsNav, 'all' | 'groups'>,
  source: (p: Page) => string | undefined,
  markdownOf: (p: Page, source: string, from: string) => string,
  files: ReadonlyMap<string, unknown>,
  put: (path: string, text: string) => void,
  skill?: SkillConfig | boolean,
): Promise<void> {
  const all = [...new Set(nav.all)]
  const texts = new Map<Page, string>()
  for (const p of all) {
    const md = mdPath(p.url)
    const text = source(p)
    if (p.deck || text === undefined || files.has(md)) continue
    texts.set(p, markdownOf(p, text, md.includes('/') ? md.slice(0, md.lastIndexOf('/') + 1) : ''))
    put(md, texts.get(p)!)
  }
  const joined = (ps: Page[]) => ps.filter((p) => !p.noindex && texts.has(p)).map((p) => texts.get(p)!).join('\n---\n\n')
  put('llms-full.txt', joined(all))
  // A folder gets its own file only where its pages share that first part of their address: a page given its own slug elsewhere leaves it out
  const groups = nav.groups.map((g) => {
    const listed = g.pages.filter((p) => !p.noindex && texts.has(p))
    const dir = /^[^/]+\//.exec(listed[0]?.url ?? '')?.[0]
    const at = dir && listed.every((p) => p.url.startsWith(dir)) && !files.has(`${dir}llms-full.txt`) ? `${dir}llms-full.txt` : undefined
    if (at) put(at, joined(listed))
    return { label: g.label, pages: g.pages, full: at }
  })
  const skilled = await writeSkill(site, all.filter((p) => p.deck || texts.has(p)), (p) => mdPath(p.url), skill, put)
  put('llms.txt', llmsTxt(site, all, (p) => (p.deck ? p.url : mdPath(p.url)), { groups, full: 'llms-full.txt', ...(skilled ? { skill: SKILL_INDEX } : {}) }))
}

/** A ```pages block as the Markdown list it shows, or null when it can't be read */
function treeMarkdown(src: string, links: MdLinks): string | null {
  const d = parseBlock('pages', src).data
  const depth = typeof d.depth === 'number' ? Math.min(6, Math.max(1, Math.floor(d.depth))) : 2
  const got = links.pages!(typeof d.folder === 'string' ? d.folder : '', depth)
  if (typeof got === 'string') return null
  const at = links.at ?? ((x: string) => x)
  const lines = (ns: PageNode[], indent: string): string[] =>
    ns.flatMap((n) => [`${indent}- ${n.link ? `[${n.title.replace(/[[\]]/g, '\\$&')}](${at(n.link === './' ? '' : n.link)})` : n.title}${d.descriptions !== false && n.description ? `: ${n.description}` : ''}`, ...lines(n.children, `${indent}  `)])
  return lines(got, '').join('\n')
}
