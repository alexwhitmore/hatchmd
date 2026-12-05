import { basename, dirname, extname, sanitizeName, stripExt } from '@hatch/vault'
import { arr, json, mintlifyNav, mintlifySettings, obj, readConfig, s, safeNormalize, siteName, translations } from './docsConfig.ts'
import { configBrand, docusaurusNav, exportDefault, findValue, type Nav as JsNav, starlightNav, vitepressNav } from './docsJsNav.ts'
import { ALIASES, bringAsset, CALLOUT_TYPES, CARD_NAMES, cardsBlock, dropLiveDemos, explicitIds, groupFences, heroOf, installTab, landingNote, metaSequence, moreElement, startPage, commonDir, joinSafe, ownSlug, unknownList, sectionPages, sharedPage, sourceSlug, withPartials, withRelated } from './docsMore.ts'
import { previewFinder } from './docsPreviews.ts'
import { admonitions, attr, eitherOr, goodToKnow, cleanSyntax, headingText, labelOf, codeRanges, dedent, dropEmptySections, dropModuleLines, fenceFor, htmlBlockPictures, frontmatter, jsxAttrs, mapProse, quote, variantFolders, yamlText } from './mdxText.ts'
import { fillApiPages } from './openapi.ts'

/*
 * Docs sites from Mintlify, Fumadocs and Docusaurus: their MDX pages become
 * Markdown notes with Hatch components (callouts, steps, tabs, cards), their
 * navigation becomes folders and `order`, and their settings (logo, color,
 * header links, tabs) become the site's settings. What can't be carried over
 * is listed, never dropped quietly.
 */

export interface DocsSiteSettings {
  title?: string
  logo?: string
  logoDark?: string
  accent?: string
  tabs?: boolean
  variants?: string[]
  links?: { label: string; url: string; primary?: boolean }[]
  redirects?: { from: string; to: string }[]
  favicon?: string
  footer?: { links: { label: string; url: string }[] }
}

interface InputFile {
  path: string
  data: Uint8Array
}

const dec = new TextDecoder()
const enc = new TextEncoder()
const PAGE = /\.(mdx?|markdown)$/i
const SKIP = /(^|\/)(node_modules|\.git|\.next|\.docusaurus|build|dist|out|\.vercel|\.source)(\/|$)/
/** VitePress and Starlight settings, written in JavaScript */
const JS_CONFIG = /(^|\/)(\.vitepress\/config|astro\.config)\.[cm]?[jt]s$/
const ASSET = /\.(png|jpe?g|gif|webp|svg|avif|ico|pdf|mp4|webm|mov)$/i

/** Whether these files look like a docs site from one of the tools we know */
export function looksLikeDocsSite(paths: string[]): boolean {
  const names = paths.map((p) => basename(p).toLowerCase())
  const pages = paths.filter((p) => PAGE.test(p))
  if (!pages.length) return false
  if (names.includes('docs.json') || names.includes('mint.json')) return true
  if (names.some((n) => /^docusaurus\.config\.(js|ts|mjs)$/.test(n))) return true
  if (paths.some((p) => JS_CONFIG.test(p))) return true
  if (paths.some((p) => /(^|\/)content\/docs\/(.*\/)?meta\.json$/.test(p))) return true
  // Otherwise only when most pages are MDX: a notes folder with one .mdx file in it stays a notes folder
  return pages.filter((p) => extname(p).toLowerCase() === 'mdx').length * 2 > pages.length
}

// -- small readers ------------------------------------------------------------------------


interface Element {
  name: string
  attrs: Record<string, string | string[] | true>
  inner: string
  start: number
  end: number
}

/** What sits between a tag's name and its >: text and {expressions} with one level of braces inside */
const ATTRS = String.raw`(?:[^>{}]|\{(?:[^{}]|\{[^{}]*\})*\})*`

/** Code ranges of the text last asked about, since one text is walked many times */
let rangesOf: { text: string; ranges: [number, number][] } = { text: '', ranges: [] }

/** The first component (a capitalized tag) in the text, with what's inside it */
function nextElement(text: string, from: number, only?: string[]): Element | null {
  if (rangesOf.text !== text) rangesOf = { text, ranges: codeRanges(text) }
  const code = rangesOf.ranges
  // One way to match each tag, so a tag that never closes can't backtrack. Attributes skip over {expressions}, which can hold a tag of their own: <Callout icon={<InfoIcon />}>
  const open = new RegExp(`<([A-Z][\\w.]*)(\\s${ATTRS})?>`, 'g')
  open.lastIndex = from
  for (let m = open.exec(text); m; m = open.exec(text)) {
    if (code.some(([a, b]) => m.index >= a && m.index < b)) continue
    const name = m[1]!
    if (only && !only.includes(name)) continue
    const rawAttrs = m[2] ?? ''
    const selfClosing = /\/\s*$/.test(rawAttrs)
    const attrs = jsxAttrs(rawAttrs.replace(/\/\s*$/, ''))
    if (selfClosing) return { name, attrs, inner: '', start: m.index, end: m.index + m[0].length }
    // The matching close, counting the same tag opened inside
    const tag = new RegExp(`<(/?)${name.replace('.', '\\.')}\\b${ATTRS}?(/?)>`, 'g')
    tag.lastIndex = m.index + m[0].length
    let depth = 1
    for (let t = tag.exec(text); t; t = tag.exec(text)) {
      if (code.some(([a, b]) => t.index >= a && t.index < b)) continue
      if (t[1]) depth--
      else if (!t[2]) depth++
      if (depth === 0) return { name, attrs, inner: text.slice(m.index + m[0].length, t.index), start: m.index, end: t.index + t[0].length }
    }
    return { name, attrs, inner: text.slice(m.index + m[0].length), start: m.index, end: text.length }
  }
  return null
}

const children = (inner: string, ...names: string[]): Element[] => {
  const out: Element[] = []
  for (let e = nextElement(inner, 0, names); e; e = nextElement(inner, e.end, names)) out.push(e)
  return out
}

const CALLOUTS: Record<string, string> = { Note: 'note', Info: 'info', Tip: 'tip', Warning: 'warning', Check: 'success', Danger: 'danger', Error: 'danger', Caution: 'warning', Important: 'important' }

interface MdxContext {
  /** A link written in the page: the [[note]] it now points to, or the link unchanged */
  link(href: string): { wiki: string } | { href: string }
  /** Note a component we couldn't carry over */
  unknown(name: string): void
  /** The pages a listing like <ComponentsList /> shows: the ones beside the page, or in its biggest subfolder */
  listing?(): { title: string; wiki: string }[]
  /** A built preview of an example, previews/<name>/index.html in the import: its path in the vault */
  preview?(name: string): string | null
  /** Text another file shares with the page, without its frontmatter, by the path the page wrote */
  partial?(ref: string): string | null
  sample?(path: string): string | null // Supabase's $CodeSample: an example file by its path
  /** A source file the page shows by name, like <ComponentSource name="button" /> */
  source?(name: string, src: string, example?: boolean, near?: string): { path: string; code: string } | null
}

/** MDX to Hatch Markdown */
export function mdxToMarkdown(src: string, ctx: MdxContext): string {
  let text = src.replace(/\r\n/g, '\n')
  if (ctx.partial) text = withPartials(text, ctx.partial.bind(ctx), 0, ctx.sample?.bind(ctx))
  // Docusaurus wraps JSX meant to run in ```mdx-code-block fences: it's page content, not code
  text = text.replace(/^(`{3,})mdx-code-block[ \t]*\n([\s\S]*?)^\1[ \t]*$/gm, '$2')
  text = mapProse(cleanSyntax(dropModuleLines(mapProse(text, dropLiveDemos))), (t) => t.replace(/\{\/\*[\s\S]*?\*\/\}/g, '')) // JSX comments go, but not ones shown as code: add `{/* truncate */}`
  text = mapProse(admonitions(text), goodToKnow)
  text = eitherOr(components(text, ctx))
  // Wrappers like <div className="grid"> or a lone <h1> go. What's in them stays, out of their indent (MDX has no indented code). Cards in a grid keep its column count
  const grids: { cols: number | null; pad: number }[] = []
  let fence = ''
  let cards = false
  text = text
    .split('\n')
    .flatMap((line) => {
      const f = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]
      if (f && (!fence || (f[0] === fence[0] && f.length >= fence.length && !line.trim().slice(f.length).trim()))) {
        fence = fence ? '' : f
        cards = !!fence && line.trim() === '```cards'
        return [line]
      }
      const cols = grids.at(-1)?.cols
      const first = cards
      cards = false
      if (fence) return [first && cols && /^cols: \d$/.test(line) ? `cols: ${cols}` : line]
      const ind = /^ */.exec(line)![0].length
      if (/^\s*<\/(div|section|header|main|article|center|p|span|h[1-6])>\s*$/.test(line)) grids.pop()
      else if (/^\s*<(div|section|header|main|article|center|p|span|h[1-6])\b[^>]*>\s*$/.test(line)) grids.push({ cols: Math.max(0, ...[...line.matchAll(/\bgrid-cols-([1-4])\b/g)].map((m) => Number(m[1]))) || (cols ?? null), pad: ind + 2 })
      else return [line.slice(Math.min(ind, grids.at(-1)?.pad ?? 0))]
      return []
    })
    .join('\n')
  // Cards side by side become one grid
  for (let prev = ''; prev !== text; ) {
    prev = text
    text = text.replace(/(```cards\ncols: (\d)\nitems:\n(?: {2}.*\n)+)```\n\s*```cards\ncols: \2\nitems:\n/g, '$1')
  }
  // After grouping related blocks, fence extras (highlight={1-3}, 'text' to mark, flags like switcher or SQL_EDITOR) go. A file name stays: title=, filename=, name=, [label]
  text = groupFences(text).replace(/^([ \t]*)(`{3,}|~{3,})(\w[\w+#-]*)?([^\n]*)$/gm, (all, ind: string, fence: string, lang: string | undefined, meta: string) => {
    if (!lang) return all
    const title = /\b(?:title|filename|name)=(?:"([^"]*)"|'([^']*)'|([^\s"']+))/.exec(meta.replace(/(?<=^|\s)'[^']*'(?=\s|$)/g, '')) ?? /^\s*\[([^\]]+)\]/.exec(meta)
    const bare = meta.replace(/\{[^}]*\}|\[[^\]]*\]|(?<=^|\s)\/(?:\\.|[^/\n])+\/\S*|(?<=^|\s)(?:"[^"]*"|'[^']*')(?=\s|$)|\w+=(?:"[^"]*"|'[^']*'|\S+)|(?<![\w-])(lines|wrap|expandable|twoslash|showLineNumbers|hideLineNumbers|collapse|switcher|copy|no-copy|noCopy|npm2yarn|live)(?![\w-])|\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/g, '').trim()
    const name = title ? (title[1] ?? title[2] ?? title[3] ?? '') : bare
    const flags = [/(?<=^|\s)(collapse|expandable)(?=\s|$)/.test(meta) && 'collapse', /\b(showLineNumbers|lines)\b/.test(meta) && 'lines', /\bwrap\b/.test(meta) && 'wrap'].filter(Boolean).join(' ') // collapse folds long code
    const marked = (/\{([\d,\s-]+)\}/.exec(meta) ?? /highlight=["'{]*([\d,\s-]+)/.exec(meta))?.[1]!.replace(/\s/g, '') // lines to mark, {1,3-5}
    // Fumadocs' ```npm block is one command for every package manager, as Hatch makes of npm commands in shell code
    return `${ind}${fence}${lang === 'npm' ? 'bash' : lang}${flags ? ` ${flags}` : ''}${name ? ` ${name}` : ''}${marked ? ` {${marked}}` : ''}`
  })
  // Links and images
  text = mapProse(text, (t) =>
    t.replace(/<a\b[^>]*?\bhref=\{[^>]*>([\s\S]*?)<\/a>/g, '$1').replace(/<[a-z]\w*\.[A-Z][\w.]*\b[^>]*\/>/g, '') // A link whose address is built in code keeps its words, and an imported story (<docs.WithControl />) goes
      .replace(/<img\b([^>]*?)\/?>/g, (_, a: string) => {
        const at = jsxAttrs(a), cls = attr(at, 'className', 'class') // Tailwind's dark:hidden and dark:block pick a mode. A decorative background stays out, a decorative illustration stays with no alt
        return /^decorative\b.*\bbackground\b/i.test(attr(at, 'alt')) ? '' : `![${/^decorative\b/i.test(attr(at, 'alt')) ? '' : attr(at, 'alt')}](${attr(at, 'src')}${/(^|\s)dark:hidden\b/.test(cls) ? '#gh-light-mode-only' : /(^|\s)hidden\b/.test(cls) && /\bdark:(block|inline)/.test(cls) ? '#gh-dark-mode-only' : ''})`
      })
      // Video files play in place, and YouTube, Vimeo and Loom frames become their players
      .replace(/<(video|iframe)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/g, (all, _t: string, a: string, kids?: string) => ((src) => (src ? `![${attr(jsxAttrs(a), 'title')}](${src})` : all))(attr(jsxAttrs(a), 'src') || attr(jsxAttrs(/<source\b([^>]*)>/.exec(kids ?? '')?.[1] ?? ''), 'src')))
      .replace(/(!?)\[([^\]\n]*)\]\(([^)\s]+)(\s+"[^"]*")?\)/g, (all, bang: string, label: string, href: string) => {
        const mode = bang ? (/#gh-(light|dark)-mode-only$/.exec(href)?.[0] ?? '') : ''
        const r = ((x) => (mode && 'href' in x ? { href: x.href + mode } : x))(ctx.link(href.slice(0, href.length - mode.length)))
        if (bang && 'wiki' in r) return `![[${r.wiki}]]`
        if ('wiki' in r) {
          // A link's label is plain text: emphasis around all of it moves outside, **[[Trace]]**
          const m = /^(\*\*|__|\*|_|`)((?:(?!\1).)+)\1$/.exec(label)
          const text = m ? m[2]! : label
          const wiki = text && text !== r.wiki ? `[[${r.wiki}|${text}]]` : `[[${r.wiki}]]`
          return m && m[1] !== '`' ? `${m[1]}${wiki}${m[1]}` : wiki
        }
        return r.href === href ? all : `${bang}[${label}](${r.href.replace(/ /g, '%20')})`
      }),
  )
  return `${dropEmptySections(mapProse(text, htmlBlockPictures)).replace(/\n{3,}/g, '\n\n').trim()}\n`
}

/** How deep components sit inside each other. Past MAX_DEPTH the rest stays as written */
let nesting = 0
const MAX_DEPTH = 40

function components(text: string, ctx: MdxContext): string {
  if (nesting >= MAX_DEPTH) return text
  nesting++
  try {
    let out = ''
    let at = 0
    for (let e = nextElement(text, 0); e; e = nextElement(text, at)) {
      out += text.slice(at, e.start)
      out += element(e, ctx)
      at = e.end
    }
    return out + text.slice(at)
  } finally {
    nesting--
  }
}

/** The text in some markup, without its tags */
const textOf = (html: string) => html.replace(/<svg[\s\S]*?<\/svg>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
const CODE_LANG: Record<string, string> = { tsx: 'tsx', jsx: 'jsx', ts: 'ts', js: 'js', vue: 'vue', svelte: 'svelte', astro: 'astro', css: 'css', json: 'json' }

const block = (md: string) => `\n\n${md}\n\n`

function element(el: Element, ctx: MdxContext): string {
  const e = ALIASES[el.name] ? { ...el, name: ALIASES[el.name]! } : el
  const inner = () => components(dedent(e.inner), ctx).trim()
  if (CALLOUTS[e.name] && e.inner.trim()) return block(quote(CALLOUTS[e.name]!, attr(e.attrs, 'title'), inner()))
  switch (e.name) {
    case 'Callout':
      return block(quote(CALLOUT_TYPES[attr(e.attrs, 'type')] ?? 'note', attr(e.attrs, 'title'), inner()))
    case 'Accordion': {
      // Radix and shadcn: items, each with a trigger and content
      const items = children(e.inner, 'AccordionItem')
      if (items.length)
        return block(
          items
            .map((it) => {
              const trigger = children(it.inner, 'AccordionTrigger')[0]
              const content = children(it.inner, 'AccordionContent')[0]
              return quote('faq', trigger ? textOf(trigger.inner) : 'More', content ? components(dedent(content.inner), ctx).trim() : '', '-')
            })
            .join('\n\n'),
        )
      return block(quote('faq', attr(e.attrs, 'title') || 'More', inner(), '-'))
    }
    case 'Link':
    case 'Button': {
      // A link keeps its text and address. A button around one is just the link
      const href = attr(e.attrs, 'href')
      // <Button asChild><Link href>Text</Link></Button> is a button that goes somewhere
      const wrapped = e.name === 'Button' && !href ? /^\s*<(?:Link|a)\b([^>]*)>([^<]*)<\/(?:Link|a)>\s*$/.exec(e.inner) : null
      const to = wrapped ? attr(jsxAttrs(wrapped[1]!), 'href') : ''
      const r = to ? ctx.link(to) : null
      if (r) return block(`\`\`\`button\ntext: ${yamlText(wrapped![2]!.trim() || to)}\nlink: ${'wiki' in r ? `"[[${r.wiki}]]"` : yamlText(r.href)}\nstyle: secondary\n\`\`\``)
      if (e.name === 'Button' && !href) return inner()
      const text = textOf(e.inner) || href
      return href ? `[${text}](${href})` : text
    }
    case 'Kbd':
      return `\`${textOf(e.inner)}\``
    case 'Image': {
      // Next.js: srcLight and srcDark, one picture for each mode
      const [light, dark] = [attr(e.attrs, 'srcLight'), attr(e.attrs, 'srcDark')], alt = attr(e.attrs, 'alt')
      return light && dark ? `![${alt}](${light}#gh-light-mode-only)![${alt}](${dark}#gh-dark-mode-only)` : `![${alt}](${attr(e.attrs, 'src') || light || dark})`
    }
    case 'AccordionGroup':
    case 'Accordions':
    case 'Frame':
    case 'Expandable':
    case 'Update':
    case 'Fragment':
    case 'RequestExample':
    case 'ResponseExample': {
      const caption = attr(e.attrs, 'caption')
      const label = e.name === 'Update' ? attr(e.attrs, 'label') : ''
      return block(`${label ? `## ${label}\n\n` : ''}${inner()}${caption ? `\n\n*${caption}*` : ''}`)
    }
    case 'Steps': {
      const steps = children(e.inner, 'Step')
      if (!steps.length) {
        // Fumadocs also writes steps as headings inside <Steps>: each heading starts one
        const body = inner()
        // The top level of heading starts a step, a lower one (#### Option A) stays inside it. A # line in code is no heading
        const all = [...body.matchAll(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$|^(#{2,4})\s+(.+)$/gm)].filter((m) => m[2]), top = Math.min(...all.map((m) => m[2]!.length)), heads = all.filter((m) => m[2]!.length === top).map((m) => Object.assign([m[0], m[3]!], { index: m.index }))
        if (!heads.length || /\S/.test(body.slice(0, heads[0]!.index))) return block(body)
        const parts = heads.map((h, i) => `step: ${h[1]!.trim()}\n${body.slice(h.index + h[0]!.length, heads[i + 1]?.index ?? body.length).trim()}`)
        const text = parts.join('\n\n'), f = fenceFor(text)
        return block(`${f}steps\n${text}\n${f}`)
      }
      const parts = steps.map((st, i) => {
        let body = components(dedent(st.inner), ctx).trim()
        let title = attr(st.attrs, 'title')
        // What follows a step up to the next one is part of it, as in <Step>Install</Step> then a code block
        const after = components(dedent(e.inner.slice(st.end, steps[i + 1]?.start ?? e.inner.length)), ctx).trim()
        if (!title) {
          // Fumadocs: the step's first heading is its title. shadcn: the step tag holds only its title
          const h = /^#{1,6}\s+(.+)\n?/.exec(body)
          if (h) [title, body] = [h[1]!.trim(), body.slice(h[0].length).trim()]
          else if (body && !body.includes('\n')) [title, body] = [body.replace(/[:.]$/, ''), '']
        }
        return `step: ${title.replace(/\s+/g, ' ') || `Step ${i + 1}`}\n${[body, after].filter(Boolean).join('\n\n')}`
      })
      const bodyText = parts.join('\n\n')
      const f = fenceFor(bodyText)
      return block(`${f}steps\n${bodyText}\n${f}`)
    }
    case 'Tabs':
    case 'CodeTabs': {
      // Mintlify and Fumadocs write Tab, Docusaurus TabItem, Radix and shadcn TabsContent with its label in a TabsTrigger
      let tabs = children(e.inner, 'Tab', 'TabItem', 'TabPanel')
      const labels = new Map<string, string>()
      if (!tabs.length) {
        tabs = children(e.inner, 'TabsContent')
        for (const t of children(e.inner, 'TabsTrigger')) labels.set(attr(t.attrs, 'value'), textOf(t.inner))
      }
      if (!tabs.length) return block(inner())
      const items = Array.isArray(e.attrs.items) ? e.attrs.items : []
      const parts = tabs.map((t, i) => `tab: ${labels.get(attr(t.attrs, 'value')) || attr(t.attrs, 'title', 'label', 'value') || items[i] || `Tab ${i + 1}`}\n${components(dedent(t.inner), ctx).trim()}`)
      const bodyText = parts.join('\n\n')
      return block(installTab(parts) ?? `${fenceFor(bodyText)}tabs\n${bodyText}\n${fenceFor(bodyText)}`)
    }
    case 'CodeGroup': {
      // Each code block is a tab, named by its file name or language
      const fences = [...dedent(e.inner).matchAll(/^(`{3,}|~{3,})(\w[\w+#-]*)?([^\n]*)\n([\s\S]*?)^\1[ \t]*$/gm)]
      if (fences.length < 2) return block(inner()) // one block needs no tabs: it keeps its file name
      const parts = fences.map((m) => {
        const meta = m[3]!.replace(/\{[^}]*\}|\w+=(?:"[^"]*"|'[^']*'|\S+)/g, '').trim()
        const title = /title=(?:"([^"]*)"|'([^']*)')/.exec(m[3]!)
        return `tab: ${(title ? (title[1] ?? title[2]) : meta) || m[2] || 'Code'}\n\`\`\`${m[2] ?? ''}\n${m[4]!.replace(/\n$/, '')}\n\`\`\``
      })
      return block(installTab(parts) ?? `\`\`\`\`tabs\n${parts.join('\n')}\n\`\`\`\``)
    }
    case 'CardGroup':
    case 'Columns': // Mintlify: cards side by side, cols={2}. Other things in it just follow each other
    case 'Cards':
    case 'Card': {
      const cards = e.name === 'Card' ? [e] : children(e.inner, ...CARD_NAMES)
      if (!cards.length || (e.name === 'Columns' && cards.reduce((t, c) => t.replace(e.inner.slice(c.start, c.end), ''), e.inner).trim())) return block(inner())
      const cols = Number(attr(e.attrs, 'cols')) || (e.name === 'Card' ? 1 : 2)
      const items = cards.map((c) => {
        const title = attr(c.attrs, 'title') || 'Untitled'
        const href = attr(c.attrs, 'href')
        const body = components(dedent(c.inner), ctx).replace(/\s+/g, ' ').trim() || attr(c.attrs, 'description')
        const r = href ? ctx.link(href) : null
        const link = r ? ('wiki' in r ? `"[[${r.wiki}]]"` : yamlText(r.href)) : ''
        return `  - title: ${yamlText(title)}${body ? `\n    text: ${yamlText(body)}` : ''}${link ? `\n    link: ${link}` : ''}`
      })
      return block(`\`\`\`cards\ncols: ${Math.max(1, Math.min(4, cols))}\nitems:\n${items.join('\n')}\n\`\`\``)
    }
    case 'LinkedCard': {
      // A card that is all link: its text is the title. Cards side by side join up afterwards
      const href = attr(e.attrs, 'href')
      const r = href ? ctx.link(href) : null
      const link = r ? ('wiki' in r ? `"[[${r.wiki}]]"` : yamlText(r.href)) : ''
      // Its first block of text is the title, the rest the description
      const pieces = [...e.inner.matchAll(/<(div|p|h[1-6]|span)\b[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => textOf(m[2]!)).filter(Boolean)
      const [title = textOf(e.inner) || 'Untitled', ...rest] = pieces.length > 1 ? pieces : [textOf(e.inner)]
      const desc = rest.join(' ')
      return block(`\`\`\`cards\ncols: 2\nitems:\n  - title: ${yamlText(title || 'Untitled')}${desc ? `\n    text: ${yamlText(desc)}` : ''}${link ? `\n    link: ${link}` : ''}\n\`\`\``)
    }
    case 'ComponentPreview':
    case 'ComponentSource': {
      // A preview runs when the import holds it built (previews/<name>/index.html), and its source comes along when the import has it
      const name = attr(e.attrs, 'name', 'id')
      const built = e.name === 'ComponentPreview' && name ? ctx.preview?.(name) : null
      const live = built ? block(`\`\`\`demo\nsrc: "[[${built}]]"\nheight: 320\ntitle: ${yamlText(attr(e.attrs, 'title') || name)}\n\`\`\``) : ''
      const found = ctx.source?.(name, attr(e.attrs, 'src'), e.name === 'ComponentPreview', attr(e.attrs, 'component'))
      if (!found) {
        if (!live) ctx.unknown(e.name)
        return live
      }
      const title = attr(e.attrs, 'title') || basename(found.path)
      const f = fenceFor(found.code)
      // Folded under View code, the way the original shows it
      return live + block(`${f}${CODE_LANG[extname(found.path)] ?? ''} collapse ${title}\n${found.code.replace(/\s+$/, '')}\n${f}`)
    }
    case 'ComponentsList':
    case 'PagesList': {
      // A list of the pages in a folder. One limited to "new" pages can't be told apart, so it goes
      // A page tree that follows the folder, drawn as cards like the original
      return attr(e.attrs, 'variant') === 'new' || !ctx.listing?.().length ? '' : block('```pages\nlook: cards\ndepth: 1\n```')
    }
    case 'TabsList':
    case 'TabsTrigger':
      return ''
    case 'ParamField':
    case 'ResponseField':
    case 'Field': {
      const name = attr(e.attrs, 'path', 'query', 'body', 'header', 'name') || attr(e.attrs, 'param')
      const type = attr(e.attrs, 'type')
      const req = e.attrs.required === true || e.attrs.required === 'true'
      const def = attr(e.attrs, 'default')
      return block(`- **${name}**${type ? ` \`${type}\`` : ''}${req ? ' (required)' : ''}${def ? `, default \`${def}\`` : ''}${inner() ? `: ${inner().replace(/\n+/g, ' ')}` : ''}`)
    }
    case 'Icon':
    case 'Snippet':
    case 'Badge':
    case 'Tooltip':
      // Inline bits: keep their text
      return e.name === 'Badge' || e.name === 'Tooltip' ? inner() : ''
    default: {
      // A site's own component that links somewhere with a title, like Mintlify's HeroCard, is a card
      const more = moreElement(e, { sub: (t) => components(t, ctx), children, link: (href) => ctx.link(href), block, quote, fence: fenceFor, yaml: yamlText, textOf, file: (path) => ctx.sample?.(path) ?? null }) ?? (attr(e.attrs, 'title') && attr(e.attrs, 'href') ? element({ ...e, name: 'Card' }, ctx) : undefined)
      if (more !== undefined) return more
      ctx.unknown(e.name)
      return e.inner ? block(inner()) : ''
    }
  }
}

// -- the whole site ------------------------------------------------------------------------

interface Planned {
  from: InputFile
  /** Path in the new folder */
  to: string
  order: number
  title: string
  unlisted?: boolean
}

/** A folder named with its place in the navigation: "2 Guides" */
const folderName = (i: number, label: string) => `${i + 1} ${sanitizeName(label) || 'Pages'}`
/** A folder's own index page (not the home page) */
const isIndex = (rel: string) => /^index$/i.test(basename(stripExt(rel))) && !!dirname(rel)

/** Turn a docs site's files into notes. `null` when they don't look like one */
export function importDocsSite(all: InputFile[]): { files: Map<string, Uint8Array>; notes: number; attachments: number; warnings: string[]; site: DocsSiteSettings } | null {
  // Paths that would leave the folder are skipped, not fatal
  const files = all.flatMap((f) => {
    const path = safeNormalize(f.path)
    return path && !SKIP.test(path) ? [{ ...f, path }] : []
  })
  if (!looksLikeDocsSite(files.map((f) => f.path))) return null
  const api = fillApiPages(files) // API pages written out from the site's OpenAPI spec (openapi.ts)
  const warnings: string[] = [], site: DocsSiteSettings = {}

  // Where the docs live: beside docs.json or mint.json, in content/docs (Fumadocs), or docs/ (Docusaurus)
  const config = files.find((f) => /(^|\/)(docs|mint)\.json$/i.test(f.path))
  const jsConfig = config ? undefined : files.find((f) => JS_CONFIG.test(f.path) && (f.path.includes('.vitepress') || dec.decode(f.data).includes('starlight')))
  // Docusaurus: sidebars.js beside docusaurus.config, and the site's title from that
  const docusaurus = config || jsConfig ? undefined : files.find((f) => /(^|\/)docusaurus\.config\.[cm]?[jt]s$/.test(f.path))
  const sidebars = docusaurus && files.find((f) => dirname(f.path) === dirname(docusaurus.path) && /^sidebars\.[cm]?[jt]s$/.test(basename(f.path)))
  if (docusaurus) site.title = s(findValue(dec.decode(docusaurus.data), 'title')) || undefined
  const jsText = jsConfig ? dec.decode(jsConfig.data) : ''
  const vitepress = !!jsConfig?.path.includes('.vitepress/')
  const root = config
    ? dirname(config.path)
    : jsConfig
      ? (safeNormalize(vitepress ? `${dirname(dirname(jsConfig.path))}/${s(findValue(jsText, 'srcDir')) || '.'}` : `${dirname(jsConfig.path)}/src/content/docs`) ?? '')
      : (files.find((f) => /(^|\/)content\/docs\//.test(f.path))?.path.replace(/(^|.*\/)content\/docs\/.*$/, '$1content/docs') ??
      files.find((f) => /(^|\/)docs\/[^/]+\.mdx?$/.test(f.path) && files.some((g) => /docusaurus\.config/.test(g.path)))?.path.replace(/(^|.*\/)docs\/.*$/, '$1docs') ??
      // A blog beside the docs isn't where they live
      commonDir(files.filter((f) => PAGE.test(f.path) && !/(^|\/)(blog|changelog|posts|_[^/]*)\/|(^|\/)(README|CHANGELOG|LICENSE|CONTRIBUTING)\.md$/i.test(f.path)).map((f) => f.path)))
  const base = config || jsConfig ? '' : (/(?:^|\/)(?:content|pages)\/(.+)$/.exec(root)?.[1]?.replace(/^pages(\/|$)/, '') || (/^(docs|guides)$/.test(basename(root)) ? basename(root) : '')) // served under /docs/ (content/docs, docs/, pages/docs) or /guides/ (Supabase)
  const under = (p: string) => (root ? (p.startsWith(`${root}/`) ? p.slice(root.length + 1) : null) : p)
  let pages = files.filter((f) => PAGE.test(f.path) && under(f.path) !== null && !/(^|\/)(README|CHANGELOG|LICENSE)\.md$/i.test(f.path) && !/(^|\/)(snippets\/|_)/.test(under(f.path)!)) // shared text, and drafts or templates named with _ (_template.mdx)
  // Translations sit in folders named for their language (fr/) or carry it in their name (page.ja.mdx): one language comes in
  const translated = translations(pages.map((f) => stripExt(under(f.path)!)))
  const skipped = new Set(pages.filter((f) => translated.has(stripExt(under(f.path)!))))
  if (skipped.size) pages = pages.filter((f) => !skipped.has(f))
  // Fumadocs route groups like (root)/ aren't part of the address, nor are Next.js file numbers (01-app/02-guides)
  const route = (p: string) => stripExt(under(p)!).replace(/(^|\/)\([^/]+\)(?=\/)/g, '').replace(/^\//, '').replace(/(^|\/)index$/, '')
  const byRoute = new Map([...pages.map((f) => [route(f.path).replace(/(^|\/)\d+[-_.]/g, '$1'), f] as const), ...pages.map((f) => [route(f.path), f] as const)])
  // Docusaurus names a page by its own id: guides/intro with id: start is guides/start
  for (const f of pages) {
    const id = frontmatter(dec.decode(f.data)).fields.id
    const at = `${dirname(stripExt(under(f.path)!)) ? `${dirname(stripExt(under(f.path)!))}/` : ''}${id}`
    if (id && /^[\w.-]+$/.test(id) && !byRoute.has(at)) byRoute.set(at, f)
  }
  const titleOf = (f: InputFile) => {
    const fm = frontmatter(dec.decode(f.data)).fields
    const h1 = /^#\s+(.+)$/m.exec(frontmatter(dec.decode(f.data)).body)?.[1]
    return fm.title || fm.sidebar_label || (h1 && headingText(h1)) || labelOf(basename(stripExt(f.path)))
  }

  const plan = new Map<InputFile, Planned>()
  // The home page becomes index.md, so no other page takes that name
  const home = byRoute.get('') ?? byRoute.get('introduction') ?? byRoute.get('overview')
  const taken = new Set<string>(home ? ['index.md'] : [])
  const place = (f: InputFile, folder: string, order: number, unlisted = false) => {
    if (plan.has(f)) return
    const title = titleOf(f)
    const name = sanitizeName(title) || 'Untitled'
    let to = folder ? `${folder}/${name}.md` : `${name}.md`
    for (let i = 2; taken.has(to.toLowerCase()); i++) to = folder ? `${folder}/${name} ${i}.md` : `${name} ${i}.md`
    taken.add(to.toLowerCase())
    plan.set(f, { from: f, to, order, title, unlisted })
  }

  // VitePress, Starlight and Docusaurus: the sidebar in their JavaScript settings
  const jsNav = () => {
    const sidebar = jsConfig ? findValue(jsText, 'sidebar') : null
    if (vitepress) return vitepressNav(sidebar)
    const orderOf = (f: InputFile) => Number(/^(?:sidebar:[ \t]*\n(?:[ \t]+.*\n)*?[ \t]+order|sidebar_position):[ \t]*(-?\d+)/m.exec(dec.decode(f.data))?.[1] ?? 1000)
    // A folder's pages, by sidebar order then title, subfolders after. '' is the docs folder itself (Docusaurus's dirName: '.')
    const folder = (dir: string): JsNav[] => {
      const pre = dir ? `${dir}/` : '', inside = pages.filter((f) => route(f.path).startsWith(pre) && route(f.path) !== '')
      const direct = inside.filter((f) => !route(f.path).slice(pre.length).includes('/')).toSorted((a, b) => orderOf(a) - orderOf(b) || titleOf(a).localeCompare(titleOf(b)))
      const subs = [...new Set(inside.map((f) => route(f.path).slice(pre.length).split('/')).filter((x) => x.length > 1).map((x) => x[0]!))].toSorted()
      return [...(dir && byRoute.has(dir) ? [dir] : []), ...direct.map((f) => route(f.path)), ...subs.map((d) => ({ group: labelOf(d), pages: folder(`${pre}${d}`) }))]
    }
    return sidebars ? docusaurusNav(dec.decode(sidebars.data), folder) : starlightNav(sidebar, folder)
  }
  const refs = new Set<string>()
  const conf = jsConfig || sidebars ? { name: site.title ?? s(findValue(jsText, 'title')), navigation: jsNav() } : readConfig(files, config, refs)
  if (config || jsConfig || sidebars) {
    // Mintlify: docs.json (navigation.tabs / groups / pages) or mint.json (navigation: groups)
    Object.assign(site, mintlifySettings(conf))

    const nav = conf.navigation
    const picked = mintlifyNav(nav), navObj = picked.nav
    for (const f of pages) if (picked.languages.some((l) => route(f.path).startsWith(`${l}/`))) skipped.add(f)
    for (const f of picked.others.map((r) => byRoute.get(r.replace(/^\//, '').replace(/(^|\/)index$/, '')))) if (f) skipped.add(f)
    const tabs = arr(navObj.tabs)
    const walkPages = (list: unknown[], folder: string) => {
      let n = 0
      for (const item of list) {
        if (typeof item === 'string') {
          const f = byRoute.get(item.replace(/^\//, '').replace(/(^|\/)index$/, ''))
          if (f) place(f, folder, ++n)
          continue
        }
        const g = obj(item)
        if (s(g.group)) {
          // A group inside a group folds in the sidebar: a folder inside the folder
          walkPages(arr(g.pages), `${folder ? `${folder}/` : ''}${folderName(n++, s(g.group))}`)
        }
      }
    }
    const walkGroups = (groups: unknown[], folder: string) =>
      groups.forEach((g, i) => {
        const o = obj(g)
        if (typeof g === 'string') return walkPages([g], folder)
        walkPages(arr(o.pages), `${folder ? `${folder}/` : ''}${folderName(i, s(o.group) || 'Pages')}`)
      })
    if (tabs.length) {
      site.tabs = tabs.length > 1
      tabs.forEach((t, i) => {
        const o = obj(t)
        const folder = folderName(i, s(o.tab) || 'Docs')
        if (arr(o.groups).length) walkGroups(arr(o.groups), folder)
        else walkPages(arr(o.pages), folder)
      })
    } else if (arr(navObj.groups).length) walkGroups(arr(navObj.groups), '')
    else if (Array.isArray(nav)) walkGroups(nav, '')
    else if (arr(navObj.pages).length) walkPages(arr(navObj.pages), '')
    if (arr(navObj.anchors).length || arr(navObj.versions).length || arr(navObj.languages).length || arr(navObj.dropdowns).length) {
      warnings.push('Anchors, versions, languages and dropdowns in the navigation were left out. Their pages come in as folders where Hatch could place them.')
      for (const a of [...arr(navObj.anchors), ...arr(navObj.dropdowns)]) {
        const o = obj(a)
        if (arr(o.groups).length) walkGroups(arr(o.groups), folderName(plan.size, s(o.anchor) || s(o.dropdown) || 'More'))
      }
    }
    if ((conf.openapi || obj(conf.api).openapi) && !api.filled) warnings.push('API reference pages from OpenAPI are not imported yet. Their files stay in your repository.')
  } else {
    // Fumadocs (meta.json or meta.ts in each folder) and Docusaurus (_category_.json, sidebar_position)
    const metaOf = (dir: string) => {
      const at = `${root ? `${root}/` : ''}${dir ? `${dir}/` : ''}meta`
      const f = files.find((x) => x.path === `${at}.json`)
      if (f) return obj(json(f))
      const ts = files.find((x) => /^\.[cm]?[jt]s$/.test(x.path.slice(at.length)) && x.path.startsWith(at))
      return obj(ts ? exportDefault(dec.decode(ts.data)) : null)
    }
    const catOf = (dir: string) => obj(json(files.find((f) => f.path === `${root ? `${root}/` : ''}${dir}/_category_.json`))), seqs = new Map<string, Map<string, number>>()
    const dirs = new Set<string>()
    for (const f of pages) for (let d = dirname(under(f.path)!); d; d = dirname(d)) dirs.add(d)
    const seqOf = (dir: string) => seqs.get(dir) ?? seqs.set(dir, metaSequence(metaOf(dir).pages, pages.map((f) => under(f.path)!).filter((r) => dirname(r) === dir && !isIndex(r)).map((r) => basename(stripExt(r))), [...dirs].filter((x) => dirname(x) === dir).map((x) => basename(x)))).get(dir)!
    // A page beside a folder of the same name (cron.mdx by cron/) is the folder's own page and names it, unless it has an index
    const hasIndex = new Set(pages.map((f) => under(f.path)!).filter(isIndex).map(dirname))
    const ownDir = (rel: string) => (isIndex(rel) ? dirname(rel) : dirs.has(stripExt(rel)) && !hasIndex.has(stripExt(rel)) ? stripExt(rel) : '')
    const ownPage = new Map(pages.flatMap((f) => (ownDir(under(f.path)!) ? [[ownDir(under(f.path)!), f] as const] : [])))
    const dirLabel = new Map<string, string>()
    const dirOrder = new Map<string, number>()
    for (const d of dirs) {
      const meta = metaOf(d)
      const cat = catOf(d)
      // Next.js numbers its folders (01-app): the number orders them and the label goes without it
      const num = /^(\d+)[-_.]\s*/.exec(basename(d))
      dirLabel.set(d, s(meta.title) || s(cat.label) || (ownPage.has(d) ? titleOf(ownPage.get(d)!) : '') || labelOf(basename(d)))
      const listed = (seqOf(dirname(d)).get(basename(d)) ?? 0) - 1
      dirOrder.set(d, listed >= 0 ? listed : Number(s(cat.position)) || (num ? Number(num[1]) : /^(get(ting)?[-_ ]started|quick[-_ ]?start|introduction|overview)$/i.test(basename(d)) ? -1 : 1000))
    }
    // Fumadocs: a folder marked root is its own section, a tab here
    if ([...dirs].some((d) => !d.includes('/') && metaOf(d).root === true)) site.tabs = true
    // Folders are renamed with their order in front, so the sidebar keeps it
    const newDir = (d: string): string => {
      if (!d) return ''
      const parent = newDir(dirname(d))
      const siblings = [...dirs].filter((x) => dirname(x) === dirname(d)).toSorted((a, b) => dirOrder.get(a)! - dirOrder.get(b)! || a.localeCompare(b))
      return `${parent ? `${parent}/` : ''}${folderName(seqOf(dirname(d)).has(basename(d)) ? dirOrder.get(d)! : siblings.indexOf(d), dirLabel.get(d)!)}` // a listed folder keeps its place among the pages
    }
    // A folder's index page keeps index.md, so other pages there don't take the name
    for (const f of pages) if (ownDir(under(f.path)!)) taken.add(`${newDir(ownDir(under(f.path)!))}/index.md`.toLowerCase())
    for (const f of pages) {
      const rel = under(f.path)!
      const dir = dirname(rel)
      const fm = frontmatter(dec.decode(f.data)).fields
      const listed = (seqOf(dir).get(basename(stripExt(rel))) ?? 0) - 1
      const position = fm.sidebar_position?.trim() ? Number(fm.sidebar_position) : Number.NaN
      const num = /^(\d+)[-_.]/.exec(basename(rel))
      const order = listed >= 0 ? listed + 1 : Number.isFinite(position) ? position : num ? Number(num[1]) : 1000
      // index pages are the folder's own note
      if (ownDir(rel)) {
        const to = `${newDir(ownDir(rel))}/index.md`
        plan.set(f, { from: f, to, order: 0, title: titleOf(f) })
      } else place(f, newDir(dir), order)
    }
  }
  if (skipped.size) warnings.push(skipped.size === 1 ? '1 page for another language or version was left out.' : `${skipped.size} pages for other languages or versions were left out.`)
  // The home page comes in as the home page, named in the navigation or not. Pages it didn't name still come in, at the end
  if (home && !plan.has(home) && (config || jsConfig || sidebars)) place(home, '', 0)
  const left = pages.filter((f) => !plan.has(f) && !skipped.has(f))
  if ((config || jsConfig || sidebars) && left.length) {
    // Published at their address, as on the original site, but not listed in the sidebar
    for (const f of left) place(f, 'Not in the navigation', 1000, true)
    warnings.push(`${left.length} ${left.length === 1 ? 'page isn’t' : 'pages aren’t'} in the navigation. ${left.length === 1 ? 'It is' : 'They are'} in the "Not in the navigation" folder, published but left out of the sidebar (unlisted: true).`)
  }
  // The home page stays a page, first in its group. index.md is a landing page that leads to it
  const homePlan = home && plan.get(home), hero = homePlan ? heroOf(dec.decode(homePlan.from.data)) : null
  if (homePlan) {
    Object.assign(homePlan, { order: 0, unlisted: homePlan.unlisted || !!hero?.splash }) // a page made to open the site is left out of the sidebar: the landing takes its place
    // Not as a folder's own note, which would make it that folder's page
    if (/^(index|readme)\.md$/i.test(basename(homePlan.to))) {
      const dir = dirname(homePlan.to)
      const name = sanitizeName(homePlan.title) || 'Introduction'
      let to = dir ? `${dir}/${name}.md` : `${name}.md`
      for (let i = 2; taken.has(to.toLowerCase()); i++) to = dir ? `${dir}/${name} ${i}.md` : `${name} ${i}.md`
      taken.add(to.toLowerCase())
      homePlan.to = to
    }
  }
  // A link names the note alone, or its path when another note has the same name
  const nameCount = new Map<string, number>()
  for (const p of plan.values()) nameCount.set(basename(p.to).toLowerCase(), (nameCount.get(basename(p.to).toLowerCase()) ?? 0) + 1)
  // The landing page is index.md too
  if (homePlan) nameCount.set('index.md', (nameCount.get('index.md') ?? 0) + 1)

  // Pictures and files, kept at their paths
  const out = new Map<string, Uint8Array>()
  let attachments = 0
  const assetPath = new Map<string, string>()
  for (const f of files) {
    const rel = under(f.path)
    if (rel === null || !ASSET.test(f.path)) continue
    assetPath.set(rel, rel)
    out.set(rel, f.data)
    attachments++
  }
  // Pictures a page shows from the public folder come along into assets/
  const publicFile = (sitePath: string): string | null => {
    const hit = files.find((f) => f.path.endsWith(`public${sitePath}`) && ASSET.test(f.path))
    if (!hit) return null
    const to = `assets/${sitePath.replace(/^\//, '')}`
    if (!out.has(to)) {
      out.set(to, hit.data)
      attachments++
    }
    return to
  }
  configBrand(site, out, assetPath, jsText || (docusaurus ? dec.decode(docusaurus.data) : ''), files) // the logo and color a VitePress, Starlight or Docusaurus site sets
  for (const k of ['logo', 'logoDark'] as const) if (site[k] && !assetPath.has(site[k])) delete site[k]

  // Source files by name, for pages that show a component's code
  const sources = new Map<string, InputFile[]>()
  for (const f of files) {
    const ext = extname(f.path)
    if (!CODE_LANG[ext] || ext === 'json' || ext === 'css' || f.path.endsWith('.d.ts')) continue
    const key = basename(stripExt(f.path)).toLowerCase()
    sources.set(key, [...(sources.get(key) ?? []), f])
  }
  const builtPreview = previewFinder(files, out)
  const unknown = new Map<string, Map<string, number>>(), unreadable: string[] = [], blank: string[] = [] // component -> page -> uses
  const anchors = new Map<InputFile, Map<string, string>>(), anchorsOf = (f: InputFile) => anchors.get(f) ?? anchors.set(f, explicitIds(dec.decode(f.data))).get(f)!
  for (const p of plan.values()) {
    const fromRoute = route(p.from.path)
    // Next.js shared pages: an empty page with `source:` shows that page's text, with what's only for its own router
    const { fields, body, raw } = sharedPage(dec.decode(p.from.data), fromRoute, (r) => ((f) => f && dec.decode(f.data))(byRoute.get(r)))
    const relTo = (target: string) => {
      const a = dirname(p.to).split('/').filter(Boolean), b = target.split('/')
      let i = 0
      while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++
      return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/')
    }
    const wikiOf = (to: string) => stripExt(nameCount.get(basename(to).toLowerCase())! > 1 ? relTo(to) : basename(to))
    const convert = () => mdxToMarkdown(withRelated(raw, body, (r) => ((f) => f && plan.get(f)?.title)(byRoute.get(r))), {
      link: (href) => {
        if (/^[a-z][\w+.-]*:/i.test(href) || href.startsWith('#')) return { href: href.startsWith('#') ? `#${anchorsOf(p.from).get(href.slice(1)) ?? href.slice(1)}` : href }
        const [pathPart, hash] = href.split('#') as [string, string | undefined]
        const clean = pathPart.split('?')[0]!
        // Absolute routes (/quickstart) and relative files (../guide.mdx, ./setup). Fumadocs and Docusaurus serve docs under /docs
        const abs = [clean.slice(1), clean.replace(/^\/docs\//, '')] // also served under the docs' folder: /docs/guides/x for content/guides/x.mdx
        const candidates = clean.startsWith('/') ? [...abs, ...root.split('/').map((_, i, a) => a.slice(i).join('/')).flatMap((t) => abs.filter((c) => t && c.startsWith(`${t}/`)).map((c) => c.slice(t.length + 1)))] : [joinSafe(dirname(fromRoute + (fromRoute ? '/x' : 'x')), clean), joinSafe(dirname(stripExt(under(p.from.path)!)), clean)]
        for (const c of candidates) {
          if (c === null) continue
          const key = stripExt(c).replace(/(^|\/)index$/, '').replace(/\/$/, '')
          const f = byRoute.get(key)
          const hit = f ? plan.get(f) : undefined
          if (hit) return { wiki: `${wikiOf(hit.to)}${hash ? `#${anchorsOf(f!).get(hash) ?? hash}` : ''}` }
          const asset = assetPath.get(c)
          if (asset) return { href: relTo(asset) }
        }
        // A site path like /images/x.png is served from the project's public folder
        if (clean.startsWith('/') && ASSET.test(clean)) {
          const pub = publicFile(clean)
          if (pub) return { href: relTo(pub) }
        }
        return { href }
      },
      unknown: (name) => ((m) => m.set(p.title, (m.get(p.title) ?? 0) + 1))(unknown.get(name) ?? unknown.set(name, new Map()).get(name)!),
      partial: (ref) => {
        const want = ref.startsWith('/') ? safeNormalize(`${root}/${ref}`) : safeNormalize(`${dirname(p.from.path)}/${ref}`)
        const tail = `/${ref.replace(/^\.{0,2}\//, '')}`
        const f = files.find((x) => x.path === want) ?? files.find((x) => /(^|\/)(_partials|snippets|_snippets)\//.test(x.path) && `/${x.path}`.endsWith(tail))
        return f ? frontmatter(dec.decode(f.data)).body : null
      },
      sample: (path) => ((f) => (f ? dec.decode(f.data) : null))(files.find((x) => /^\.\.?\//.test(path) && x.path === joinSafe(dirname(p.from.path), path)) ?? files.find((x) => x.path.endsWith(`examples${path}`)) ?? files.find((x) => (path.includes('/') || path.startsWith('./')) && `/${x.path}`.endsWith(`/${path.replace(/^(?:\.{1,2}\/)+|^\//g, '')}`))),
      preview: (name) => {
        const to = builtPreview(name, [...dirname(under(p.from.path)!).split('/'), fields.base ?? ''])
        return to ? relTo(to) : null
      },
      listing: () => {
        const here = dirname(p.from.path)
        const kids = [...plan.values()].filter((o) => o !== p && (here === '' || dirname(o.from.path) === here || dirname(o.from.path).startsWith(`${here}/`)))
        const direct = kids.filter((o) => dirname(o.from.path) === here)
        let pick = direct
        if (!pick.length) {
          // No pages beside it: the subfolder with the most pages, like radix/ next to base/ and aria/
          const by = new Map<string, Planned[]>()
          for (const o of kids) {
            const sub = dirname(o.from.path).slice(here.length + 1).split('/')[0]!
            by.set(sub, [...(by.get(sub) ?? []), o])
          }
          pick = [...by.values()].toSorted((a, b) => b.length - a.length)[0] ?? []
        }
        return pick.toSorted((a, b) => a.order - b.order || a.title.localeCompare(b.title)).map((o) => ({ title: o.title, wiki: wikiOf(o.to) }))
      },
      source: (name, src, example, near) => {
        const want = (src ? basename(stripExt(src)) : name).toLowerCase()
        const list = sources.get(want)?.filter((f) => !/^(?:\s*(?:export\s+(?:\*|\{[^}]*\})(?:\s+as\s+\w+)?\s+from\s+['"][^'"]+['"];?|\/\/[^\n]*))*\s*$/.test(dec.decode(f.data))) // a file that only passes another on (export * from './x') isn't the source
        if (!list?.length || (example && want === basename(stripExt(p.from.path)).toLowerCase())) return null // a preview of the page's own component is an example, not its code
        // The copy nearest the page: most folder names in common with it (radix/ for a page in radix/, accordion/ for accordion.mdx), JSX first
        const hints = new Set([...dirname(under(p.from.path)!).split('/'), basename(stripExt(p.from.path)), fields.base ?? '', near ?? ''].filter(Boolean)) // near: the component an example belongs to
        const score = (f: InputFile) => f.path.split('/').filter((seg) => hints.has(seg)).length + (/\.[jt]sx$/.test(f.path) ? 0.5 : 0)
        const best = list.toSorted((a, b) => score(b) - score(a) || a.path.length - b.path.length)[0]!
        return { path: best.path, code: dec.decode(best.data) }
      },
    })
    // One page that can't be read comes in as written, and the rest still import
    let md: string
    try {
      md = convert()
    } catch {
      md = `${body.trim()}\n`
      unreadable.push(p.title)
    }
    // A section's own page that links none of its pages lists them, as Next.js does with its short section pages
    const inSection = basename(p.to) === 'index.md' && dirname(p.to) && !/```(cards|pages)\n/.test(md) ? sectionPages(p, [...plan.values()]) : []
    if (inSection.length && !inSection.some((o) => md.includes(`[[${wikiOf(o.to)}`))) md = `${md.trim() ? `${md.trim()}\n\n` : ''}${cardsBlock(inSection.map((o) => ({ title: o.title, wiki: wikiOf(o.to) })))}\n`
    // A page with nothing under its title stays out of the sidebar, and the summary names it
    if (!md.replace(/^#.*$/gm, '').trim() && !p.unlisted) p.unlisted = blank.push(p.title) > 0
    const keep: string[] = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(fields.method ?? '') ? [`method: ${fields.method}`] : [] // an API page's, a badge in the sidebar
    if (fields.title && fields.title !== p.title) keep.push(`title: ${yamlText(fields.title)}`)
    const short = fields.nav_title || fields.sidebarTitle || fields.sidebar_label // the sidebar's shorter name
    if (short && short !== p.title) keep.push(`sidebar_title: ${yamlText(short)}`)
    const description = fields.description ?? fields.summary
    if (description) keep.push(`description: ${yamlText(description)}`)
    if (/^\d{4}-\d{2}-\d{2}$/.test(fields.date?.slice(0, 10) ?? '')) keep.push(`date: ${fields.date!.slice(0, 10)}`)
    if (p.order !== 1000) keep.push(`order: ${p.order}`)
    if (p.unlisted) keep.push('unlisted: true')
    const slug = sourceSlug(base && fromRoute ? `${base}/${fromRoute}` : fromRoute, p.to, /(^|\/)index$/.test(stripExt(under(p.from.path)!)), ownSlug(fields, !!docusaurus, base))
    if (slug) keep.push(`slug: ${yamlText(slug)}`)
    const hasH1 = /^#\s/m.test(md.split('\n').find((l) => l.trim()) ?? '')
    const text = `${keep.length ? `---\n${keep.join('\n')}\n---\n` : ''}${hasH1 ? '' : `# ${p.title}\n\n`}${md}`
    out.set(p.to, enc.encode(text))
  }
  const wiki = (x: { to: string }) => (nameCount.get(basename(x.to).toLowerCase()) === 1 ? stripExt(basename(x.to)) : stripExt(x.to))
  const start = homePlan && !homePlan.unlisted ? homePlan : startPage([...plan.values()].filter((x) => !x.unlisted)) // the landing leads to the home page, or else where reading starts
  const d = (homePlan ? frontmatter(dec.decode(homePlan.from.data)).fields.description : undefined) || s(conf.description) || /^ {0,2}(?:description|tagline):\s*(['"`])([^'"`\n]+)\1/m.exec(jsText)?.[2] // the home page's, else the site's own line
  const landing = out.has('index.md') ? null : landingNote(hero, d, (href) => ((f) => (f && plan.get(f) ? wiki(plan.get(f)!) : null))(byRoute.get(href.split(/[?#]/)[0]!.replace(/^\/(docs\/)?|\/$|\.html$/g, ''))), start ? wiki(start) : null, homePlan && hero?.splash ? dec.decode(out.get(homePlan.to) ?? new Uint8Array()) : '', hero?.image ? bringAsset(hero.image, files, out) : '')
  if (landing) out.set('index.md', enc.encode(landing))
  if (blank.length) warnings.push(`${blank.length === 1 ? 'One page has' : `${blank.length} pages have`} nothing under the title, so ${blank.length === 1 ? 'it stays' : 'they stay'} out of the sidebar: ${blank.slice(0, 5).join(', ')}${blank.length > 5 ? ` and ${blank.length - 5} more` : ''}.`)
  if (unreadable.length) warnings.push(`${unreadable.length === 1 ? 'One page' : `${unreadable.length} pages`} came in as written, because the MDX couldn't be read: ${unreadable.slice(0, 5).join(', ')}${unreadable.length > 5 ? ' and more' : ''}.`)
  // Say what was left behind, so nothing goes missing quietly
  const used = new Set([...plan.keys()].map((f) => f.path).concat([...refs]))
  const leftOut = files.filter((f) => under(f.path) !== null && !used.has(f.path) && !skipped.has(f) && !ASSET.test(f.path) && !/(^|\/)(docs|mint|meta|_category_)\.json$|(^|\/)docusaurus\.config\.\w+$/i.test(f.path))
  if (leftOut.length) warnings.push(`${leftOut.length} other ${leftOut.length === 1 ? 'file was' : 'files were'} left out, like ${leftOut.slice(0, 3).map((f) => basename(f.path)).join(', ')}.`)
  if (unknown.size) warnings.push(`Some components have no Hatch match, so only their text came in: ${unknownList(unknown)}.`)
  if (!plan.size) warnings.push('No pages found. Pick the folder with docs.json, mint.json or your .mdx files.')
  const variants = variantFolders([...plan.values()].map((p) => p.to))
  if (variants.length) site.variants = variants
  if (!site.title) site.title = siteName(home ? titleOf(home) : '', ((f) => (f ? dec.decode(f.data) : null))(files.filter((f) => /^readme\.md$/i.test(basename(f.path))).toSorted((a, b) => a.path.split('/').length - b.path.split('/').length)[0]), files.filter((f) => /(^|\/)(app\/)?layout\.[jt]sx?$/.test(f.path)).map((f) => dec.decode(f.data))) || undefined
  return { files: out, notes: plan.size, attachments, warnings, site }
}
