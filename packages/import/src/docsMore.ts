import { headingId } from '@hatch/markdown'
import { dirname, joinPath } from '@hatch/vault'
import { attr, dedent, frontmatter, mapProse, yamlText } from './mdxText.ts'

/*
 * Components other docs tools name differently: Starlight, Docusaurus, Supabase, Next.js and
 * Mintlify's newer ones. Most are another name for one the importer already knows, and the
 * rest turn into a Hatch block here.
 */

interface Element {
  name: string
  attrs: Record<string, string | string[] | true>
  inner: string
  start: number
  end: number
}

/** Another tool's name for a component the importer knows */
export const ALIASES: Record<string, string> = {
  Aside: 'Callout',
  Admonition: 'Callout',
  CardGrid: 'Cards',
  LinkCard: 'Card',
  Tile: 'Card',
  Panel: 'Fragment',
  Prompt: 'Fragment',
  AppOnly: 'Fragment',
  DocCardList: 'PagesList',
  DocsCategory: 'PagesList', // Fumadocs: the pages in the folder
  Wrapper: 'Fragment', // Fumadocs: a box around a preview
  // Ark UI: an example by its id, from the component's examples folder
  Example: 'ComponentPreview',
  ExampleCode: 'ComponentSource',
}

/** The kinds of card a card list holds, in any tool */
export const CARD_NAMES = ['Card', 'LinkCard', 'Tile']

/** Callout types by name, across tools */
export const CALLOUT_TYPES: Record<string, string> = {
  info: 'info',
  note: 'note',
  warn: 'warning',
  warning: 'warning',
  caution: 'warning',
  deprecation: 'warning',
  error: 'danger',
  danger: 'danger',
  success: 'success',
  idea: 'tip',
  tip: 'tip',
}

interface Helpers {
  /** Components inside some text turned into Markdown */
  sub(text: string): string
  children(inner: string, ...names: string[]): Element[]
  link(href: string): { wiki: string } | { href: string }
  block(md: string): string
  quote(kind: string, title: string, body: string, fold?: string): string
  fence(body: string): string
  yaml(v: string): string
  textOf(html: string): string
  /** A file of the site by its path, when the import has it */
  file?(path: string): string | null
}

/** A component the importer knows by its own name only here, or undefined when it doesn't */
export function moreElement(e: Element, h: Helpers): string | undefined {
  switch (e.name) {
    case 'Check':
    case 'IconCheck':
      // An empty one is an icon in running text or a table cell: a mark that reads the same
      return '✓'
    case 'IconX':
    case 'Cross':
      return '✗'
    case 'Price': {
      // Supabase: <Price price="10" /> in a sentence
      const v = attr(e.attrs, 'price', 'value', 'amount')
      return v ? `$${v}` : ''
    }
    case 'ComponentTypes': {
      // Ark: each part's props, from the types the site generates for React
      const json = h.file?.(`content/types/react/${attr(e.attrs, 'id')}.types.json`)
      return json ? h.block(typesTables(json)) : undefined
    }
    case 'Preview': {
      // Starlight's own docs: the code as MDX, with a Markdoc tab when there's one, then what it makes
      const md = h.children(e.inner, 'Fragment').find((f) => attr(f.attrs, 'slot') === 'markdoc')
      if (!md) return undefined
      const shown = [...new Set([...e.inner.matchAll(/<([A-Z]\w*)\b[^>]*\bslot="preview"/g)].map((m) => m[1]!))]
      const preview = shown.length ? h.children(e.inner, ...shown).filter((c) => attr(c.attrs, 'slot') === 'preview') : []
      let mdx = e.inner.slice(0, md.start) + e.inner.slice(md.end)
      for (const c of preview) mdx = mdx.replace(e.inner.slice(c.start, c.end), '')
      const tabs = `tab: MDX\n${dedentAll(mdx).trim()}\n\ntab: Markdoc\n${dedentAll(md.inner).trim()}`
      const f = h.fence(tabs) // longer than any fence an example holds, like ```` around an MDX example with ``` inside
      return h.block(`${f}tabs\n${tabs}\n${f}\n\n${preview.map((c) => h.sub(e.inner.slice(c.start, c.end))).join('\n\n')}`.trim())
    }
    case 'TestimonialGrid':
      return h.block(`${attr(e.attrs, 'title') ? `## ${attr(e.attrs, 'title')}\n\n` : ''}${h.sub(dedentAll(e.inner)).trim()}`)
    case 'Testimonial':
    case 'Quote': {
      // What someone said, with their name and where they said it
      const name = attr(e.attrs, 'name', 'author'),
        handle = attr(e.attrs, 'handle'),
        cite = attr(e.attrs, 'cite', 'href')
      const who = [name, handle ? (cite ? `[@${handle}](${cite})` : `@${handle}`) : cite ? `[source](${cite})` : ''].filter(Boolean).join(', ')
      const said = h
        .sub(dedentAll(e.inner))
        .trim()
        .split('\n')
        .map((l) => (l ? `> ${l}` : '>'))
        .join('\n')
      return h.block(`${said}${who ? `\n>\n> ${who}` : ''}`)
    }
    case 'Visibility':
      // Mintlify: one version for people and one for AI agents. The site is read by people
      return attr(e.attrs, 'for') === 'agents' ? '' : h.block(h.sub(dedentAll(e.inner)).trim())
    case 'PagesOnly':
    case 'TOCInline':
      // Next.js writes one page for both routers: the App Router's text comes in. The page has its own contents
      return ''
    case 'LinkButton': {
      const href = attr(e.attrs, 'href')
      const r = href ? h.link(href) : null
      const text = h.textOf(e.inner) || href
      if (!r) return text
      return h.block(
        `\`\`\`button\ntext: ${h.yaml(text)}\nlink: ${'wiki' in r ? `"[[${r.wiki}]]"` : h.yaml(r.href)}\nstyle: ${attr(e.attrs, 'variant') === 'primary' || !attr(e.attrs, 'variant') ? 'primary' : 'secondary'}\n\`\`\``,
      )
    }
    case 'Details':
      return h.block(h.quote('faq', attr(e.attrs, 'summary', 'title') || 'More', h.sub(e.inner).trim(), '-'))
    case 'FileTree':
    case 'Tree':
    case 'Files': {
      // A Markdown list of names, or Tree.Folder and Tree.File tags (Fumadocs: Folder and File)
      const list = h.children(e.inner, 'Tree.Folder', 'Tree.File', 'Folder', 'File').length ? treeList(e.inner, h, '') : e.inner.replace(/^[ \t]*\n|\s+$/g, '')
      const lines = list.split('\n').filter((l) => /^\s*[-*+]\s/.test(l))
      if (!lines.length) return h.block(h.sub(e.inner).trim())
      const indent = Math.min(...lines.map((l) => /^\s*/.exec(l)![0].length))
      // Starlight: words after the name are a comment, "- astro.config.mjs an **important** file"
      const note = (l: string) => (l.includes(' # ') ? l : l.replace(/^(\s*[-*+]\s+(?:\*\*[^*]+\*\*|\S+))\s+(\S.*)$/, '$1 # $2'))
      return h.block(`\`\`\`files\n${lines.map((l) => note(l.slice(indent))).join('\n')}\n\`\`\``)
    }
    case 'StepHikeCompact': {
      // Supabase: each step has a title and text beside its code
      const steps = h.children(e.inner, 'StepHikeCompact.Step')
      if (!steps.length) return h.block(h.sub(e.inner).trim())
      const parts = steps.map((st, i) => {
        const details = h.children(st.inner, 'StepHikeCompact.Details')[0]
        const code = h.children(st.inner, 'StepHikeCompact.Code')[0]
        const title = (details && attr(details.attrs, 'title')) || `Step ${i + 1}`
        const body = [details ? h.sub(dedentAll(details.inner)) : '', code ? h.sub(dedentAll(code.inner)) : ''].map((x) => x.trim()).filter(Boolean)
        return `step: ${title.replace(/\s+/g, ' ')}\n${body.join('\n\n')}`
      })
      const text = parts.join('\n\n')
      const f = h.fence(text)
      return h.block(`${f}steps\n${text}\n${f}`)
    }
    case 'YouTube':
    case 'Video': {
      const id = attr(e.attrs, 'id', 'videoId')
      const src = attr(e.attrs, 'src') || (id ? `https://www.youtube.com/watch?v=${id}` : '')
      // A picture link to a video plays in place, like Supabase's <YouTube id="..." />
      return src ? h.block(`![${attr(e.attrs, 'title') || 'Video'}](${src})`) : ''
    }
  }
  return undefined
}

/**
 * Text shared between pages comes in where it's used: Mintlify's imported snippets (<Snippet />)
 * and Supabase's <$Partial path />. Supabase's <$Show if> wrappers go, their text stays
 */
/** Every line but the first gets the indent (the first sits where the tag's indent already is) */
const indentAll = (body: string, ind: string) => ind + (ind ? body.replace(/\n(?=[^\n])/g, `\n${ind}`) : body)

export function withPartials(text: string, partial: (ref: string) => string | null, depth = 0, sample?: (path: string) => string | null): string {
  if (depth > 2) return text
  const read = (ref: string, vars: Record<string, string> = {}) => {
    const body = partial(ref)
    // Supabase fills {{ .provider }} in a partial from the variables it was given
    return body === null ? '' : withPartials(body, partial, depth + 1, sample).replace(/\{\{\s*\.(\w+)\s*\}\}/g, (all, k: string) => vars[k] ?? all)
  }
  for (const m of text.matchAll(/^import\s+([A-Z]\w*)\s+from\s+['"]([^'"]+\.mdx?)['"];?[ \t]*$/gm)) {
    text = text.replace(new RegExp(`^([ \\t]*)<${m[1]}\\s*/>|<${m[1]}\\s*/>`, 'gm'), (_, ind?: string) => indentAll(read(m[2]!), ind ?? ''))
  }
  text = text
    .replace(/^([ \t]*)<\$Partial\s+path=["']([^"']+)["']([^>]*)\/>|<\$Partial\s+path=["']([^"']+)["']([^>]*)\/>/gm, (_, ind: string | undefined, r1?: string, x1?: string, r2?: string, x2?: string) =>
      ((ref: string, rest: string) =>
        indentAll(read(ref, Object.fromEntries([.../"(\w+)"\s*:\s*"([^"]*)"/g[Symbol.matchAll](/variables=\{\{([\s\S]*?)\}\}/.exec(rest)?.[1] ?? '')].map((v) => [v[1]!, v[2]!]))), ind ?? ''))(
        r1 ?? r2 ?? '',
        x1 ?? x2 ?? '',
      ),
    ) // a partial takes the indent of the tag it replaces, so the code around it stays one block
    .replace(/^[ \t]*<\$CodeSample\b([^>]*?)\/>|<\$CodeSample\b([^>]*?)\/>/gm, (_, own?: string, inline?: string) =>
      ((rest) => (own === undefined ? '' : '\n') + codeSample(jsxText(rest, 'path'), jsxText(rest, 'meta'), jsxText(rest, 'language'), /lines=\{(\[[\s\S]*?\])\}/.exec(rest)?.[1] ?? '', sample))(
        own ?? inline ?? '',
      ),
    ) // on its own line, the block starts at the margin, so an indent doesn't make it code
    .replace(/<(\/?)\$CodeTabs\b[^>]*>/g, '<$1CodeGroup>')
    // Other $-directives (<$Show if>, <$IfPlatform>) go, and their text stays
    .replace(/<\/?\$\w+\b[^>]*>/g, '')
  // Fumadocs: <include>./file.tsx</include> shows a file as code (Markdown comes in as text), and side by side ones with a tab are tabs. One written inside code is an example
  return text.includes('<include') ? mapProse(text, (t) => t.replace(/(?:<include\b[^>]*>[^<]*<\/include>\s*)+/g, (run) => included(run, sample, (ref) => read(ref)))) : text
}

function included(run: string, sample: ((path: string) => string | null) | undefined, markdown: (ref: string) => string): string {
  const parts = [...run.matchAll(/<include\b([^>]*)>\s*([^<]*?)\s*<\/include>/g)].map((m) => {
    const meta = (
      /\bmeta=(?:"([^"]*)"|'([^']*)')/
        .exec(m[1]!)
        ?.slice(1)
        .find((x) => x !== undefined) ?? ''
    ).replace(/&#x22;|&quot;/g, '"')
    const ref = m[2]!.replace(/#.*$/, '')
    const field = (k: string) => new RegExp(`\\b${k}="([^"]*)"`).exec(meta)?.[1] ?? ''
    if (/\.mdx?$/.test(ref)) return { tab: '', text: markdown(ref) }
    const code = codeSample(ref, `name=${field('title') || ref.split('/').pop()}`, /\blang=["']?(\w+)/.exec(m[1]!)?.[1] ?? '', '', sample)
    return { tab: field('tab'), text: field('tab') ? code.replace(/ title="[^"]*"/, ` title="${field('tab')}"`) : code }
  })
  // Neighbours with a tab each make one group of tabs
  const out: string[] = []
  for (let i = 0; i < parts.length;) {
    let j = i
    while (j < parts.length && parts[j]!.tab) j++
    if (j - i > 1)
      out.push(
        `<CodeGroup>\n${parts
          .slice(i, j)
          .map((x) => x.text)
          .join('\n')}</CodeGroup>\n`,
      )
    else out.push(...parts.slice(i, Math.max(j, i + 1)).map((x) => x.text))
    i = Math.max(j, i + 1)
  }
  return `${out.join('\n')}\n\n`
}

const jsxText = (attrs: string, name: string) =>
  new RegExp(`\\b${name}=(?:"([^"]*)"|'([^']*)'|\\{["'\`]([^"'\`]*)["'\`]\\})`)
    .exec(attrs)
    ?.slice(1)
    .find((x) => x !== undefined) ?? ''

/** Supabase's <$CodeSample path> as a code block from the example file, or a note naming the file it couldn't find */
function codeSample(path: string, meta: string, lang: string, lines: string, read?: (path: string) => string | null): string {
  const code = path && read ? read(path) : null
  if (code === null) return `> [!note] Code sample\n> Not imported: \`${path || 'unknown file'}\`\n`
  const all = code.replace(/\n$/, '').split('\n')
  // lines={[[1, 5], [10, -1]]}: the ranges to show, -1 for the end
  const ranges = [...lines.matchAll(/\[\s*(-?\d+)\s*,\s*(-?\d+)\s*\]/g)].map((m) => [Number(m[1]), Number(m[2])] as const)
  const shown = ranges.length ? ranges.flatMap(([a, b]) => all.slice(a - 1, b === -1 ? undefined : b)) : all
  const name = /name=(\S+)/.exec(meta)?.[1] ?? path.split('/').pop()!
  const body = shown.join('\n')
  const ticks = '`'.repeat(Math.max(3, ...[...body.matchAll(/^`{3,}/gm)].map((m) => m[0].length + 1)))
  return `${ticks}${lang || name.split('.').pop()} title="${name}"\n${body}\n${ticks}\n`
}

/** Tree.Folder and Tree.File tags as a Markdown list */
function treeList(inner: string, h: Helpers, pad: string): string {
  return h
    .children(inner, 'Tree.Folder', 'Tree.File', 'Folder', 'File')
    .map((c) => {
      const name = attr(c.attrs, 'name') || 'untitled'
      const folder = c.name.endsWith('Folder')
      const marked = c.attrs.highlight === true ? `**${name}${folder ? '/' : ''}**` : `${name}${folder ? '/' : ''}`
      const kids = folder ? treeList(c.inner, h, `${pad}  `) : ''
      return `${pad}- ${marked}${kids ? `\n${kids}` : ''}`
    })
    .join('\n')
}

/** Text indented as a whole (tabs or spaces) brought to the left, so it isn't read as code */
const dedentAll = (text: string) => dedent(text.replace(/^\t+/gm, (tabs) => '  '.repeat(tabs.length)))

/** A cards block linking to pages */
export const cardsBlock = (list: { title: string; wiki: string }[]) =>
  `\`\`\`cards\ncols: 3\nitems:\n${list.map((w) => `  - title: ${yamlText(w.title)}\n    link: "[[${w.wiki}]]"`).join('\n')}\n\`\`\``

interface Placed {
  to: string
  order: number
  title: string
  unlisted?: boolean
}

/** What a section holds, for its index page: its pages and each subfolder (its own page, or its first under the folder's name), in their order */
export function sectionPages<T extends Placed>(own: T, all: T[]): T[] {
  const dir = dirname(own.to)
  const byOrder = (a: T, b: T) => a.order - b.order || a.title.localeCompare(b.title)
  const pages = all.filter((o) => o !== own && !o.unlisted && dirname(o.to) === dir).toSorted(byOrder)
  const subs = new Map<string, T[]>()
  for (const o of all) {
    if (o.unlisted || !o.to.startsWith(`${dir}/`) || dirname(o.to) === dir) continue
    const sub = o.to.slice(dir.length + 1).split('/')[0]!
    subs.set(sub, [...(subs.get(sub) ?? []), o])
  }
  // Folders are named with their place first ("2 Routing"), which matches how pages beside them are numbered
  const place = (name: string) => Number(/^(\d+) /.exec(name)?.[1] ?? 1000)
  const firsts = [...subs].map(([sub, list]) => ({
    at: place(sub),
    o: list.find((o) => o.to === `${dir}/${sub}/index.md`) ?? {
      ...(list.filter((o) => dirname(o.to) === `${dir}/${sub}`).toSorted(byOrder)[0] ?? list.toSorted(byOrder)[0]!),
      title: sub.replace(/^\d+ /, ''),
    },
  }))
  return [...firsts, ...pages.map((o) => ({ at: o.order + 0.5, o }))].toSorted((a, b) => a.at - b.at || a.o.title.localeCompare(b.o.title)).map((x) => x.o)
}

/**
 * Tabs that only hold one install command in each package manager: the npm one alone, since
 * published code blocks already offer every package manager for it
 */
export function installTab(parts: string[]): string | null {
  const tabs = parts.map((p) => /^tab: (\S+)\n([\s\S]*)$/.exec(p.trim()))
  if (tabs.length < 2 || tabs.some((t) => !t || !/^(npm|pnpm|yarn|bun)$/i.test(t[1]!))) return null
  const npm = tabs.find((t) => t![1]!.toLowerCase() === 'npm')?.[2]?.trim()
  return npm && /^```(bash|sh|shell|zsh|console|terminal)?\n(npm|npx) [^\n]+\n```$/.test(npm) ? npm : null
}

/**
 * Next.js lists related pages in frontmatter (related: title, links) and shows them as cards
 * at the end of the page. They come in the same way, as Card tags the page's links resolve
 */
export function withRelated(raw: string, body: string, titleOf: (route: string) => string | undefined): string {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw)?.[1] ?? ''
  const block = /^related:[ \t]*\n((?:[ \t]+.*(?:\n|$))+)/m.exec(fm)?.[1]
  if (!block) return body
  const title = /^\s+title:\s*["']?(.*?)["']?\s*$/m.exec(block)?.[1] || 'Related'
  const links = [...block.matchAll(/^\s+-\s*["']?([^"'\s]+)["']?\s*$/gm)].map((m) => m[1]!.replace(/^\/?(docs\/)?/, ''))
  const cards = links.flatMap((l) => {
    const t = titleOf(l)
    return t ? [`<Card title="${t.replace(/"/g, '&quot;')}" href="/${l}" />`] : []
  })
  return cards.length ? `${body.trimEnd()}\n\n## ${title}\n\n<Cards cols={2}>\n${cards.join('\n')}\n</Cards>\n` : body
}

/**
 * Code blocks that belong together: Next.js writes a TypeScript and a JavaScript version
 * (switcher), and one command per package manager (package="pnpm"). A pair becomes TypeScript
 * and JavaScript tabs. Install commands become the npm one alone, since published code blocks
 * offer every package manager for it, and other package groups become tabs
 */
export function groupFences(text: string): string {
  const lines = text.split('\n')
  const fences: { start: number; end: number; ind: string; lang: string; meta: string }[] = []
  for (let i = 0; i < lines.length; i++) {
    const m = /^([ \t]*)(`{3,})(\w[\w+#-]*)?(.*)$/.exec(lines[i]!)
    if (!m) continue
    let j = i + 1
    while (j < lines.length && !(lines[j]!.startsWith(`${m[1]}${m[2]}`) && !lines[j]!.trim().replace(/^`+/, '').trim())) j++
    if (j >= lines.length) break
    fences.push({ start: i, end: j, ind: m[1]!, lang: m[3] ?? '', meta: m[4]! })
    i = j
  }
  const kind = (f: (typeof fences)[number]) =>
    /(^|\s)switcher(\s|$)/.test(f.meta) ? 'switcher' : /(^|\s)tab=["']/.test(f.meta) ? 'tab' : /\bpackage=["']?(npm|pnpm|yarn|bun)\b/.test(f.meta) ? 'package' : ''
  const out = [...lines]
  const edits: { start: number; end: number; lines: string[] }[] = []
  for (let a = 0; a < fences.length;) {
    let b = a
    const k = kind(fences[a]!)
    // A run: same kind and indent, with only blank lines between. A language seen already starts the next run: two TypeScript/JavaScript pairs in a row are two switchers
    const lang = (f: (typeof fences)[number]) => f.lang.replace(/x$/, '') // tsx and ts are both TypeScript
    const seen = new Set([lang(fences[a]!)])
    while (
      k &&
      b + 1 < fences.length &&
      kind(fences[b + 1]!) === k &&
      fences[b + 1]!.ind === fences[a]!.ind &&
      lines.slice(fences[b]!.end + 1, fences[b + 1]!.start).every((l) => !l.trim()) &&
      (k !== 'switcher' || !seen.has(lang(fences[b + 1]!)))
    )
      seen.add(lang(fences[++b]!))
    if (b === a) {
      a++
      continue
    }
    const run = fences.slice(a, b + 1)
    const ind = run[0]!.ind
    const body = (f: (typeof run)[number]) =>
      lines
        .slice(f.start, f.end + 1)
        .map((l) => l.slice(ind.length))
        .join('\n')
    const npm = run.find((f) => /package=["']?npm\b/.test(f.meta))
    const npmBody = npm
      ? lines
          .slice(npm.start + 1, npm.end)
          .join('\n')
          .trim()
      : ''
    let md: string
    if (k === 'package' && npm && /^(npm|npx) [^\n]+$/.test(npmBody)) md = body(npm)
    else {
      const label = (f: (typeof run)[number]) =>
        k === 'package' ? /package=["']?(\w+)/.exec(f.meta)![1]! : /^tsx?$/.test(f.lang) ? 'TypeScript' : /^jsx?$/.test(f.lang) ? 'JavaScript' : f.lang || 'Code'
      // Fumadocs' tab="Before": blocks named alike share one tab
      const named =
        k === 'tab'
          ? (f: (typeof run)[number]) =>
              /tab=(?:"([^"]*)"|'([^']*)')/
                .exec(f.meta)!
                .slice(1)
                .find((x) => x !== undefined)!
          : label
      const tabs = new Map<string, string[]>()
      for (const f of run) tabs.set(named(f), [...(tabs.get(named(f)) ?? []), body(f)])
      const inner = [...tabs].map(([t, b]) => `tab: ${t}\n${b.join('\n\n')}`).join('\n\n')
      const ticks = '`'.repeat(Math.max(3, ...[...inner.matchAll(/^`{3,}/gm)].map((m) => m[0].length)) + 1)
      md = `${ticks}tabs\n${inner}\n${ticks}`
    }
    edits.push({ start: run[0]!.start, end: run.at(-1)!.end, lines: md.split('\n').map((l) => (l ? ind + l : l)) })
    a = b + 1
  }
  // From the end, so earlier line numbers stay right
  for (const e of edits.toReversed()) out.splice(e.start, e.end - e.start + 1, ...e.lines)
  return out.join('\n')
}

/**
 * Headings that name their own anchor ({#id} or [#id]) lose it on import, and their address
 * becomes the one Hatch gives the heading's text. This maps each written id to that address,
 * so links to page#id still land
 */
export function explicitIds(body: string): Map<string, string> {
  const ids = new Map<string, string>()
  for (const m of body.matchAll(/^\s*#{1,6}\s+(.*?)\s*(?:\{#([^\s{}]+)\}|\[#([^\s\]]+)\])\s*$/gm)) {
    const text = m[1]!.replace(/(`+)([^`]*?)\1|<[^>]*>/g, (t, _: string, code: string | undefined) => code ?? '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    ids.set((m[2] ?? m[3])!, headingId(text))
  }
  return ids
}

/**
 * The page's address on the original site, as a `slug` that keeps it, when Hatch's own address
 * from the note's place would differ: imported docs keep their inbound links and search ranking.
 * `route` is the source path under the docs root, `to` the note's vault path, `index` whether the
 * source was a folder's index page. `own` is the page's own slug: "/x" or "x" for the whole
 * address, or "./x" for the last part only (a Docusaurus slug or id)
 */
export function sourceSlug(route: string, to: string, index = false, own?: string): string | undefined {
  // Next.js orders with numbers that aren't in the address (01-app). A dated name (2024-01) keeps them
  const plain = route.replace(/(^|\/)\d{1,3}[-_.](?=[a-z])/gi, '$1')
  const dir = index ? plain : dirname(plain)
  const at = own?.startsWith('./') ? `${dir ? `${dir}/` : ''}${own.slice(2)}` : own ? own.replace(/^\/+/, '') : plain
  // Template segments ([slug], :id) and the home have no one address to keep
  if (!at || /[[\]:*?#\s]|(^|\/)\.\.?(\/|$)/.test(at)) return undefined
  const seg = (s: string) =>
    s
      .replace(/^\d{1,2}[\s._-]+(?=\S)/, '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
  const mine = to
    .replace(/\.md$/, '')
    .replace(/(^|\/)index$/i, '')
    .split('/')
    .map(seg)
    .join('/')
  const theirs = at.replace(/\/+$/, '').split('/').map(seg).join('/')
  return theirs && theirs !== mine ? `/${at.replace(/\/+$/, '')}` : undefined
}

/**
 * A page's own address from its frontmatter, for sourceSlug. Docusaurus: an id or a relative slug
 * names the last part, and "/x" is under the docs' base. Elsewhere `slug` is the whole address
 */
export function ownSlug(fields: Record<string, string>, docusaurus: boolean, base: string): string | undefined {
  if (!docusaurus) return fields.slug || undefined
  if (fields.slug?.startsWith('/')) return base ? `/${base}${fields.slug.replace(/\/$/, '')}` : fields.slug
  const name = fields.slug ?? (/^[\w.-]+$/.test(fields.id ?? '') ? fields.id : '')
  return name ? `./${name}` : undefined
}

/** The deepest folder that holds every path */
export function commonDir(paths: string[]): string {
  if (!paths.length) return ''
  const parts = paths.map((p) => dirname(p).split('/'))
  const first = parts[0]!
  let n = first.length
  for (const p of parts) {
    let i = 0
    while (i < n && p[i] === first[i]) i++
    n = i
  }
  return first.slice(0, n).join('/')
}

/**
 * A page's frontmatter and text. A Next.js page with only `source: app/…` (and comments) is a shared
 * page: its text comes from that page, and on a Pages Router page the <PagesOnly> parts show
 * instead of the <AppOnly> ones. `read` gives a page's file by its route, or null
 */
export function sharedPage(text: string, route: string, read: (route: string) => string | null | undefined): { fields: Record<string, string>; body: string; raw: string } {
  const own = frontmatter(text)
  const from = own.fields.source && !own.body.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').trim() ? read(own.fields.source.replace(/^\/+|\/+$/g, '')) : null
  if (!from) return { ...own, raw: text }
  const pages = /^(\d+[-_.])?pages(\/|$)/.test(route)
  const raw = pages ? from.replace(/<AppOnly>[\s\S]*?<\/AppOnly>/g, '').replace(/<(\/?)PagesOnly>/g, '<$1AppOnly>') : from
  return { fields: own.fields, body: frontmatter(raw).body, raw }
}

/** joinPath, or null for a path that leaves the folder */
export function joinSafe(dir: string, rel: string): string | null {
  try {
    return joinPath(dir, rel)
  } catch {
    return null
  }
}

/** Components with no Hatch match, most used first: "Price (571 uses on 40 pages, like Pricing and Compute)" */
export function unknownList(unknown: Map<string, Map<string, number>>): string {
  return [...unknown]
    .map(([name, pages]) => ({ name, pages, uses: [...pages.values()].reduce((a, b) => a + b, 0) }))
    .toSorted((a, b) => b.uses - a.uses || a.name.localeCompare(b.name))
    .map(
      ({ name, pages, uses }) =>
        `${name} (${uses === 1 ? 'once' : `${uses} uses`}${pages.size > 1 ? ` on ${pages.size} pages, like ${[...pages.keys()].slice(0, 2).join(' and ')}` : ` on ${[...pages.keys()][0]}`})`,
    )
    .join(', ')
}

/**
 * Fumadocs: the place of each page and folder in a folder whose meta lists its pages. "..." stands
 * for the rest, pages by file name and then folders; "!name" leaves one out of the rest. Numbers start at 1
 */
export function metaSequence(listed: unknown, pages: string[], folders: string[]): Map<string, number> {
  const out = new Map<string, number>()
  if (!Array.isArray(listed)) return out
  const items = listed.filter((x): x is string => typeof x === 'string' && !x.startsWith('---') && !x.startsWith('['))
  const named = new Set(items.flatMap((x) => (x.startsWith('!') ? [x.slice(1)] : x.startsWith('...') && x.length > 3 ? [x.slice(3)] : x.includes('...') ? [] : [x])))
  const sort = (xs: string[]) => xs.filter((x) => !named.has(x)).toSorted((a, b) => a.localeCompare(b))
  const rest = [...sort(pages), ...sort(folders)]
  for (const x of items) {
    if (x === '...' || x === 'z...a') for (const r of x === '...' ? rest : rest.toReversed()) out.has(r) || out.set(r, out.size + 1)
    else if (!x.startsWith('!')) {
      const name = x.startsWith('...') ? x.slice(3) : x
      if (!out.has(name)) out.set(name, out.size + 1)
    }
  }
  return out
}

export interface Hero {
  /** A page made to open the site (VitePress layout: home, Starlight template: splash, a hero, or nothing but components), not one to read in the sidebar */
  splash: boolean
  title: string
  tagline: string
  actions: { text: string; link: string }[]
  /** The picture beside the hero's title, as the page wrote its path (Starlight image.file, VitePress image.src) */
  image: string
}

/** What a home page's hero says */
export function heroOf(raw: string): Hero {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw)
  const fm = m?.[1] ?? ''
  const lines = fm.split(/\r?\n/)
  const at = lines.findIndex((l) => /^hero:\s*$/.test(l))
  const hero: string[] = []
  for (let i = at + 1; at >= 0 && i < lines.length && (/^\s/.test(lines[i]!) || !lines[i]!.trim()); i++) hero.push(lines[i]!)
  const actions: { text: string; link: string }[] = []
  let inActions = false
  for (const l of hero) {
    if (/^\s+actions:\s*$/.test(l)) inActions = true
    else if (/^ {0,2}\S/.test(l)) inActions = false
    const item = inActions ? /^\s*-\s+(\w+):\s*(.*)$/.exec(l) : null
    if (item) actions.push({ text: '', link: '' })
    const kv = inActions ? (item ?? /^\s+(\w+):\s*(.*)$/.exec(l)) : null
    const last = actions.at(-1)
    if (kv && last && (kv[1] === 'text' || kv[1] === 'link')) last[kv[1]] = kv[2]!.trim().replace(/^(["'])(.*)\1$/, '$2')
  }
  const field = (k: string) =>
    hero
      .map((l) => new RegExp(`^ {1,4}${k}:\\s*(.+)$`).exec(l)?.[1])
      .find(Boolean)
      ?.trim()
      .replace(/^(["'])(.*)\1$/, '$2') ?? ''
  const [title, tagline] = [field('title'), field('tagline')]
  // Nothing to read once imports, scripts and lone components are gone: Vue's <Home />
  const body = raw
    .slice(m?.[0].length ?? 0)
    .replace(/^import\s.*$/gm, '')
    .replace(/<script\b[\s\S]*?<\/script>/g, '')
    .replace(/<[A-Z][\w.]*\b[^>]*\/>/g, '')
    .trim()
  const inline = field('image')
  const image = (inline && !inline.startsWith('{') ? inline : (/\bsrc:\s*['"]?([^'",}\s]+)/.exec(inline)?.[1] ?? '')) || field('file') || field('src') || field('light')
  return { splash: at >= 0 || /^(?:template:\s*splash|layout:\s*home)\s*$/m.test(fm) || !body, title, tagline, actions: actions.filter((a) => a.text && a.link), image }
}

/** The page to start reading at: one called Getting started, Introduction, Overview or Quick start, nearest the top, else the first page */
export function startPage<T extends { to: string; title: string; order: number }>(pages: T[]): T | undefined {
  const depth = (p: T) => p.to.split('/').length
  const named = pages
    .filter((p) => /^(get(ting)? started|introduction|intro|overview|quick ?start)$/i.test(p.title.trim()))
    .toSorted((a, b) => depth(a) - depth(b) || a.to.localeCompare(b.to, 'en', { numeric: true }))[0]
  return named ?? pages.filter((p) => depth(p) === 1).toSorted((a, b) => a.order - b.order)[0] ?? pages.toSorted((a, b) => a.to.localeCompare(b.to, 'en', { numeric: true }))[0]
}

/**
 * The landing note: layout home, the hero's heading, what the site is, up to three ways in, then the
 * splash page's own text (its feature cards). `link` turns a hero's address into a note, or null
 */
/** Copies a picture the site keeps outside its pages (~/assets/hero.webp, /logo.png in public/) into assets/, and gives its new path, or '' when the import doesn't have it */
export function bringAsset(path: string, files: { path: string; data: Uint8Array }[], out: Map<string, Uint8Array>): string {
  const tail = path.replace(/^(?:[~@]\/|(?:\.{0,2}\/)+)/, '')
  const f = files.find((x) => x.path.endsWith(`public/${tail}`)) ?? files.find((x) => x.path === tail || x.path.endsWith(`/${tail}`))
  if (!tail || !f) return ''
  const to = `assets/${tail.split('/').pop()}`
  if (!out.has(to)) out.set(to, f.data)
  return to
}

export function landingNote(hero: Hero | null, description: string | undefined, link: (href: string) => string | null, start: string | null, splash = '', image = ''): string | null {
  const ways = (hero?.actions ?? []).flatMap((a) => {
    if (/^https?:\/\//.test(a.link)) return [`"[${a.text.replace(/[[\]]/g, '')}](${a.link})"`]
    const to = link(a.link)
    return to ? [`"[[${to}|${a.text.replace(/[[\]|]/g, '')}]]"`] : []
  })
  if (!ways.some((w) => w.startsWith('"[['))) {
    if (!start) return null
    ways.unshift(`"[[${start}|Get started]]"`)
  }
  const d = hero?.tagline || description
  const body = frontmatter(splash)
    .body.replace(/^\s*#\s.*\n/, '')
    .trim()
  return `---\nlayout: home\n${hero?.title ? `title: ${yamlText(hero.title)}\n` : ''}${d ? `description: ${yamlText(d)}\n` : ''}${image ? `cover: ${yamlText(image)}\n` : ''}actions:\n${ways
    .slice(0, 3)
    .map((w) => `  - ${w}\n`)
    .join('')}---\n${body ? `\n${body}\n` : ''}`
}

interface TypeProp {
  type?: string
  isRequired?: boolean
  defaultValue?: string
  description?: string
}

const cell = (v: string) => v.replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|')
const code = (v: string) => (v.includes('`') ? `\`\` ${cell(v)} \`\`` : `\`${cell(v)}\``)

/** Props of a component's parts, read from Ark's generated types file: a heading, the element it renders and a table each, Root first */
function typesTables(json: string): string {
  let parts: Record<string, { props?: Record<string, TypeProp>; tag?: string }>
  try {
    parts = JSON.parse(json) as typeof parts
  } catch {
    return ''
  }
  if (!parts || typeof parts !== 'object') return ''
  return Object.entries(parts)
    .toSorted(([a], [b]) => Number(b === 'Root') - Number(a === 'Root'))
    .map(([name, part]) => {
      const rows = Object.entries(part.props ?? {}).map(
        ([prop, t]) =>
          `| ${code(prop)}${t.isRequired ? ' (required)' : ''} | ${t.defaultValue ? code(t.defaultValue.replaceAll('"', "'")) : ''} | ${t.type ? code(t.type) : ''}${t.description ? `<br>${cell(t.description)}` : ''} |`,
      )
      const renders = part.tag ? `\n\nRenders a \`<${part.tag}>\` element.` : ''
      return `#### ${name}${renders}${rows.length ? `\n\n| Prop | Default | Type |\n| --- | --- | --- |\n${rows.join('\n')}` : ''}`
    })
    .join('\n\n')
}

/** Vue's live demos (<div class="demo"> with {{ bindings }} or v-model) can't run on a static page, and the code beside them shows the same: they go */
export function dropLiveDemos(text: string): string {
  let out = text
  for (let at = out.search(/<div class="demo">/); at >= 0;) {
    const tags = /<div\b|<\/div>/g
    tags.lastIndex = at + 1
    let depth = 1,
      end = -1
    for (let m = tags.exec(out); m; m = tags.exec(out))
      if ((depth += m[0] === '</div>' ? -1 : 1) === 0) {
        end = m.index + 6
        break
      }
    if (end < 0) break
    const live = /\{\{[\s\S]*?\}\}|\sv-[\w:.-]+=|\s[@:][\w.-]+="/.test(out.slice(at, end))
    if (live) out = out.slice(0, at) + out.slice(end)
    const next = out.slice(live ? at : end).search(/<div class="demo">/)
    at = next < 0 ? -1 : (live ? at : end) + next
  }
  return out
}
