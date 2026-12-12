import { type BaseContext, type BaseDoc, collectionChart, findCollection, type FileInfo, displayName, EvalError, parseBase, runView, toText, vaultFiles } from '@hatch/bases'
import { fingerprint } from './fingerprint.ts'
import { BLOCKS_CSS, BLOCKS_JS, VIDEO_JS, POSTS_SLOT, customBlocksCss, loadSketch } from '@hatch/blocks'
import { componentsKey, withSiteComponents } from './siteComponents.ts'
import { liveResult, siteData } from './siteData.ts'
import { drawCached, startCache } from './renderCache.ts'
import { type Block, type Frontmatter, headingId, parseDocument, parseFrontmatter, isImage } from '@hatch/markdown'
import { builtinThemes } from '@hatch/theme'
import { basename, dirname, extname, indexNote, isHiddenPath, normalizePath, type NoteMeta, stripExt, type Vault } from '@hatch/vault'
import katex from 'katex'
import { type DocsPart, type SiteConfig, selectNotes } from './config.ts'
import { llmsTxt, robotsTxt } from './seo.ts'
import { contentApi } from './api.ts'
import { apiReference } from './apiReference.ts'
import { buildLanguages, LANG_CSS, needsLanguages, siteLanguages } from './i18n.ts'
import { emailHtml, esc, type Heading, htmlToText, renderBlocks, type RenderHooks, sectionOf, slugify } from '@hatch/text'
import { itemKey, mergeItems, ROADMAP_CSS, ROADMAP_JS, roadmapBoard, roadmapEmbed, roadmapFollow, roadmapItemHead, roadmapJson, type RoadmapItem } from './roadmap.ts'
import { FORMS_CSS, formEmbed, formEmbedPath, formHtml, formsJson, type FormSpec, parseForm } from './forms.ts'
import { CAREERS_CSS, CAREERS_JS, jobBoard, jobFrom, jobPage, jobsJson } from './careers.ts'
import { DECK_SITE_CSS, deckHtml, isDeck, SLIDES_CSS, SLIDES_JS, slideTitle, splitSlides } from './slides.ts'
import { docsNav, sitePageTree } from './docs.ts'
import { apostropheMoves, docsHomeUrl, homeNote, movedPages, pageBaseFor, redirectPath } from './addresses.ts'
import { docsMarkdown, mdPath, pageMarkdown } from './llm.ts'
import { searchText as plain } from './searchText.ts'
import { makeLandings } from './docsLanding.ts'
import { PICTURES_CSS, PICTURES_JS } from './pictures.ts'
import { accentCss, docsNotFound, feedPage, docsArticle, DOCS_CSS, DOCS_JS, DOCS_SIDE_JS, type DocsShell, pageActions } from './docsTheme.ts'
import { FRAME_JS, KEYS_JS, MODE_JS, modeJs, SIDE_HIDDEN_JS } from './mode.ts'
import { propertyProblems } from './propertyCheck.ts'
import { navIconOf } from './navIcon.ts'
import { pageFoot, siteChrome, siteSlots, sitemapDate } from './siteChrome.ts'
import type { BuildOptions, BuiltSite } from './buildTypes.ts'
import { siteLook } from './siteLook.ts'
import { pageBlocks } from './siteBlocks.ts'
import { blogExtras, publishedLinksTo, rss } from './blogPosts.ts'
import { socialCards } from './socialCards.ts'
import { autoFavicon } from './favicon.ts'
import { savedTemplatesFor } from './siteTemplates.ts'
import { ANNOUNCE_JS, DISMISSED_JS } from './announce.ts'
import { article, cards, layout, type Page, postList, SEARCH_JS, SEEN_JS, type Shell, type SiteKind, siteCss, PAGE_FADE, tagFolder, tagHref } from './templates.ts'

export type { BuildOptions, BuiltSite, Page, SiteConfig, SiteKind }


const enc = new TextEncoder()
const ASSET = /\.(png|jpe?g|gif|webp|svg|avif|pdf|mp3|mp4|m4v|mov|webm|ogv)$/i

const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
const dateOf = (n: NoteMeta) => {
  const d = str(n.frontmatter.date) || str(n.frontmatter.created) || (/^\d{4}-\d{2}-\d{2}$/.test(n.name) ? n.name : '')
  return /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : null
}

function firstParagraph(blocks: Block[]): string {
  for (const b of blocks) {
    if (b.type === 'paragraph') {
      const t = b.content
        .map((i) => (i.type === 'text' ? (i.marks.some((m) => m.type === 'raw') ? '' : i.text) : i.type === 'wikilink' ? (i.alias ?? i.target.split('/').pop()) : ''))
        .join('')
        .replace(/\s+/g, ' ')
        .trim()
      if (t) return t.length > 180 ? t.slice(0, 177).replace(/\s+\S*$/, '') + '…' : t
    }
  }
  return ''
}

/** How deep a site directory is, as a path back to the root: "projects/cabin/" -> "../../" */
/** Whether a page's HTML has parts that blocks.js runs: tabs, charts, components or code */
const needsBlocks = (html: string) => html.includes('data-hb-tabs') || html.includes('data-hb-chart') || html.includes('data-hb-custom') || html.includes('<pre')
const rootFrom = (dir: string) => '../'.repeat(dir.split('/').filter(Boolean).length)

/**
 * Build a whole site from a vault. Output is plain static files: put them on
 * any host, or publish them to a Hatch server. Only published notes and the
 * files they use are included; links to anything else become plain text.
 */
export async function buildSite(vault: Vault, config: SiteConfig, opts: BuildOptions = {}): Promise<BuiltSite> {
  await loadSketch()
  const cache = startCache(opts.cache)
  // API pages from an OpenAPI spec are notes for each build (apiReference.ts). A translated site builds once per language, a live preview the default only (i18n.ts)
  const one = (v: Vault, c: SiteConfig) => apiReference(v, c).then((ref) => withSiteComponents(ref.vault, opts.components, () => buildWith(ref.vault, c, opts, cache.parse)).then(ref.finish))
  return (opts.only || !needsLanguages(config) ? one(vault, config) : buildLanguages(vault, config, one)).finally(cache.done)
}

async function buildWith(vault: Vault, config: SiteConfig, opts: BuildOptions, parse: typeof parseDocument): Promise<BuiltSite> {
  const warnings: string[] = []
  const warnOnce = (w: string) => (warnings.includes(w) ? undefined : void warnings.push(w))
  const files = new Map<string, Uint8Array>()
  const notes = selectNotes(vault.allNotes(), config)
  // Careers sites keep hiring details in job notes' properties: no content API there
  const withApi = !!config.api && config.kind !== 'careers'
  warnings.push(...propertyProblems(notes, vault.propertyTypes()))
  if (!notes.length) warnings.push('No notes are published yet. Pick folders to publish, or add "publish: true" to a note’s properties.')

  // -- URLs -----------------------------------------------------------------
  const urls = new Map<string, string>()
  const taken = new Set<string>(['', 'assets/', 'tags/', 'posts/'])
  // Docs published from one folder leave that folder out of every address: /guides/start/, not /acme-docs/guides/start/
  const only = config.kind === 'docs' && config.folders?.length === 1 ? normalizePath(config.folders[0]!) : undefined
  const homeName = homeNote(config, notes, only) // The configured note, or the shallowest index, home or readme note
  const pageBase = pageBaseFor(config, only)
  for (const n of [...notes].sort((a, b) => a.path.localeCompare(b.path))) {
    if (n.path === homeName) {
      urls.set(n.path, '')
      continue
    }
    const base = pageBase(n.path, n.frontmatter)
    let url = base
    for (let i = 2; taken.has(url); i++) url = base.replace(/\/$/, `-${i}/`)
    taken.add(url)
    urls.set(n.path, url)
  }

  // -- assets: only files that published notes use --------------------------
  const assets = new Map<string, string>() // vault path -> site path
  const assetUrl = (vaultPath: string) => {
    let a = assets.get(vaultPath)
    if (!a) {
      const name = `${slugify(stripExt(basename(vaultPath)))}.${extname(vaultPath)}`
      a = `assets/${name}`
      for (let i = 2; [...assets.values()].includes(a); i++) a = `assets/${slugify(stripExt(basename(vaultPath)))}-${i}.${extname(vaultPath)}`
      assets.set(vaultPath, a)
    }
    return a
  }

  // -- demo frames: an HTML page a ```demo shows, published with the files beside it --
  const FRAME_FILE = /\.(html|m?js|css|json|svg|png|jpe?g|webp|gif|avif|woff2?)$/i
  const frames = new Map<string, string>() // vault folder -> site folder
  // A demo's folder holds only the built example: not the vault's top, and no notes or their files
  const skipSeg = (p: string) => p.split('/').some((s) => s.endsWith('.assets') || s === 'node_modules')
  const frameUrl = (vaultPath: string) => {
    if (!/\.html$/i.test(vaultPath) || isHiddenPath(vaultPath) || skipSeg(vaultPath)) return null
    const dir = dirname(vaultPath)
    if (!dir || vault.entries().some((e) => e.kind === 'file' && e.path.startsWith(`${dir}/`) && /\.(md|canvas|base)$/i.test(e.path))) {
      warnOnce(`A demo’s folder must hold only the built example, with no notes: ${vaultPath}`)
      return null
    }
    let site = frames.get(dir)
    if (!site) {
      const base = `frames/${slugify(dir.split('/').pop() || 'demo') || 'demo'}`
      site = `${base}/`
      for (let i = 2; [...frames.values()].includes(site); i++) site = `${base}-${i}/`
      frames.set(dir, site)
    }
    return site + basename(vaultPath)
  }

  // Collections are read up front: charts and tables built from them render without waiting
  const baseTexts = new Map<string, string>()
  for (const e of vault.entries()) if (e.kind === 'file' && e.path.endsWith('.base') && !isHiddenPath(e.path)) baseTexts.set(e.path, await vault.fs.readText(e.path).catch(() => ''))

  // -- Mermaid is async: render every diagram first --------------------------
  const parsed = new Map<string, ReturnType<typeof parseDocument>>()
  const sources = new Map<string, string>()
  const svgs = new Map<string, string>()
  // Tags written only inside a comment stay private too
  const tagsOf = new Map<string, string[]>()
  // ...and links: what a note links to once its comments are gone, for "Linked from"
  const cleanLinks = new Map<string, string[]>()
  for (const n of notes) {
    // Obsidian %% comments %% are private notes to self: never published
    const raw = await vault.read(n.path)
    const source = stripComments(raw)
    if (source !== raw) {
      const m = indexNote(n.path, source, n.mtime, 0)
      tagsOf.set(n.path, m.tags)
      cleanLinks.set(n.path, [...m.links, ...m.embeds])
    }
    if (config.kind === 'docs' || withApi) sources.set(n.path, source)
    const doc = parse(source)
    parsed.set(n.path, doc)
    if (!opts.mermaid) continue
    const walk = (bs: Block[]) => {
      for (const b of bs) {
        if (b.type === 'code' && b.lang === 'mermaid' && !svgs.has(b.text)) svgs.set(b.text, '')
        if (b.type === 'quote') walk(b.children)
        if (b.type === 'list') for (const it of b.items) walk(it.children)
      }
    }
    walk(doc.blocks.map((s) => s.block))
  }
  const live = await siteData([...parsed.values()].map((d) => d.blocks.map((s) => s.block)), opts, warnOnce) // Live components' values, read before pages are drawn so first paint has them
  for (const src of svgs.keys()) {
    try {
      svgs.set(src, await opts.mermaid!(src))
    } catch {
      warnings.push('A diagram has an error and was published as its source.')
    }
  }

  const math = (tex: string, display: boolean) => {
    try {
      // MathML: every current browser draws it, so the site needs no fonts or CSS for math
      return katex.renderToString(tex, { displayMode: display, output: 'mathml', throwOnError: false, strict: 'ignore', trust: false })
    } catch {
      return `<code>${esc(tex)}</code>`
    }
  }

  // -- render pages -----------------------------------------------------------
  // What else a drawn page depends on, for build caches (renderCache.ts). Today too: components can count days to a date
  const madeOf = componentsKey()
  const drawKey = JSON.stringify([config.kind, madeOf, !!opts.mermaid, (opts.now ?? new Date()).toDateString(), live.key])
  const pages: Page[] = []
  const forms: FormSpec[] = []
  let embedDepth = 0
  let usesTabs = false
  let usesVideo = false
  let usesPictures = false
  const statuses = new Map<string, { status: string; votes: number; id?: unknown; merged: string }>()
  /**
   * What collections on the site may see: published notes only, with their
   * links and backlinks cut down to published notes too. Views run over this,
   * so a private note can't show up as a row, a value, a count or a label.
   */
  const publishedPaths = (p: string) => urls.has(p)
  let publishedFiles: FileInfo[] | null = null
  const scope = (self: string): BaseContext => {
    publishedFiles ??= vaultFiles(vault)
      .filter((f) => publishedPaths(f.path))
      .map((f) => ({ ...f, links: f.links.filter(publishedPaths), embeds: f.embeds.filter(publishedPaths) }))
    return {
      files: publishedFiles,
      self: publishedFiles.find((f) => f.path === self) ?? null,
      resolve: (t, from) => {
        const p = vault.resolveLink(t, from)
        return p && publishedPaths(p) ? p : null
      },
      backlinks: (p) => vault.backlinks(p).map((b) => b.note.path).filter(publishedPaths),
    }
  }

  // Docs: a link that goes nowhere on the site is worth knowing about before readers find it
  const seenBroken = new Set<string>()
  const broken = (from: string, what: string) => {
    const line = `${stripExt(basename(from))} ${what}.`
    if (config.kind !== 'docs' || seenBroken.has(line)) return
    // The first 20 by name, then how many more
    if (seenBroken.add(line).size <= 20) warnings.push(line)
  }
  const treeFor = sitePageTree(notes, urls, (path) => parsed.get(path)?.frontmatter ?? '')
  /** Links to a section of a page ([[Guide#Setup]]), checked once every page is drawn */
  const sections: { from: string; to: string; hash: string }[] = []
  /** Each note's properties, read after comments are taken out */
  const frontmatters = new Map<string, Frontmatter>()
  const mtimes = new Map(notes.map((n) => [n.path, opts.changedAt?.get(n.path) ?? n.mtime]))
  for (const n of notes) {
    const doc = parsed.get(n.path)!
    const fm = parseFrontmatter(doc.frontmatter)
    frontmatters.set(n.path, fm)
    const pageUrl = urls.get(n.path)!
    const root = rootFrom(pageUrl)
    // Links and images resolve from the note they're written in (an embedded note's own folder, say)
    const linkFrom = (from: string) => (target: string) => {
      if (target.startsWith('#')) sections.push({ from, to: from, hash: target.slice(1) })
      if (target.startsWith('#')) return `${from === n.path ? '' : `${root}${urls.get(from)}`}#${headingId(target.slice(1))}`
      const [t, hash] = target.split('#') as [string, string | undefined]
      const clean = safeDecode(t.replace(/^\.\//, ''))
      const path = vault.resolveLink(clean, from) ?? vault.resolveLink(stripExt(clean), from)
      if (!path) {
        broken(from, `links to "${clean}", which isn't in the vault`)
        return null
      }
      if (urls.has(path) && hash) sections.push({ from, to: path, hash })
      if (urls.has(path)) return `${root}${urls.get(path)}${hash ? `#${headingId(hash)}` : ''}`
      if (ASSET.test(path)) return root + assetUrl(path)
      broken(from, `links to "${stripExt(basename(path))}", which isn't published`)
      return null // exists but isn't published: don't leak its name as a link
    }
    const assetFrom = (from: string) => (src: string) => {
      const clean = safeDecode(src.replace(/^\.\//, '').split('|')[0]!)
      const path = vault.resolveLink(clean, from)
      return path && ASSET.test(path) ? root + assetUrl(path) : null
    }
    const hooks: RenderHooks = {
      packageTabs: config.kind === 'docs', readers: true,
      link: linkFrom(n.path),
      asset: assetFrom(n.path),
      data: live.get, liveMarks: true, // The Pages worker and Hatch's server draw marked blocks again once their values are old
      frame: (src) => {
        const path = vault.resolveLink(safeDecode(src.replace(/^\.\//, '')), n.path)
        const url = path ? frameUrl(path) : null
        return url ? root + url : null
      },
      math,
      mermaid: (src) => svgs.get(src) || null,
      // ![[Other note]] and ![[Other note#Heading]]: that note's text, when it's published too
      embed: (target) => {
        if (embedDepth >= 2) return null
        const [t, hash] = target.split('#') as [string, string | undefined]
        const clean = safeDecode(t.replace(/^\.\//, ''))
        const path = vault.resolveLink(clean, n.path) ?? vault.resolveLink(stripExt(clean), n.path)
        const other = path ? parsed.get(path) : undefined
        if (!path || !other || !urls.has(path) || path === n.path) return null
        // A deck's speaker notes stay private here too: only what its slides show
        const otherBlocks = other.blocks.map((s) => s.block)
        const part = sectionOf(isDeck(parseFrontmatter(other.frontmatter)) ? splitSlides(otherBlocks).flatMap((sl) => sl.blocks) : otherBlocks, hash)
        if (!part) return null
        embedDepth++
        try {
          const title = hash ? hash.split('#').pop()! : basename(stripExt(path))
          // The embedded note's headings keep their text but not their ids, which would clash with this page's
          const inner = renderBlocks(part, { ...hooks, link: linkFrom(path), asset: assetFrom(path) }, [], new Map())
            .replace(/ id="[^"]*"/g, '')
            .replace(/<a class="anchor"[^>]*>#<\/a>/g, '')
          return `<p class="embed-title"><a href="${esc(`${root}${urls.get(path)}${hash ? `#${headingId(hash)}` : ''}`)}">${esc(title)}</a></p>${inner}`
        } finally {
          embedDepth--
        }
      },
      collection: (target, o) => {
        const path = findCollection(vault, target, n.path)
        const text = path ? baseTexts.get(path) : undefined
        if (text === undefined) return "This chart can't be drawn"
        try {
          const r = collectionChart(parseBase(text), scope(n.path), o)
          return typeof r === 'string' ? "This chart can't be drawn" : r
        } catch {
          return "This chart can't be drawn"
        }
      },
      pages: treeFor(n.path, root),
      base: (src) => collectionTable(src, scope(n.path), (path) => (urls.has(path) ? `${root}${urls.get(path)}` : null)),
      form: (src) => {
        const f = parseForm(src, slugify(n.title) || 'form')
        if (!f) return null
        // Ids are unique across the site
        let id = f.id
        for (let i = 2; forms.some((x) => x.id === id); i++) id = `${f.id}-${i}`
        forms.push({ ...f, id, page: `/${urls.get(n.path) ?? ''}` })
        return formHtml({ ...f, id }, root, !!config.hosted)
      },
    }
    const headings: Heading[] = []
    const blocks = doc.blocks.map((s) => s.block)
    // A deck shows its slides one at a time. Speaker notes stay in the app: they're not in the page, its search text or its description
    const slides = isDeck(fm) ? splitSlides(blocks) : null
    let deck: string | undefined
    let html: string
    if (slides?.length) {
      const ids = new Map<string, number>()
      const parts = slides.map((sl) => renderBlocks(sl.blocks, hooks, headings, ids))
      html = parts.join('\n')
      deck = deckHtml(str(fm.title) || n.title, parts, slides.map((sl) => sl.layout), slides.map((sl) => slideTitle(sl)))
      // A deck with nothing to show is an empty page, never its notes
    } else html = drawCached(madeOf === null ? undefined : opts.cache, doc, `${n.path}\n${drawKey}`, hooks, headings, (h) => renderBlocks(slides ? [] : blocks, h, headings))
    if (needsBlocks(html)) usesTabs = true
    if (html.includes('data-hb-video')) usesVideo = true
    if (html.includes('<img')) usesPictures = true
    const coverRaw = str(fm.cover) || str(fm.image)
    let cover: string | null = null
    if (coverRaw && !/^(linear|radial)-gradient|^#/.test(coverRaw)) {
      const cp = vault.resolveLink(coverRaw.replace(/^!?\[\[|\]\]$/g, ''), n.path)
      if (cp && isImage(cp)) cover = assetUrl(cp)
    }
    // The first MP4 on the page plays in link previews that support og:video (site-relative, like the cover)
    const videoSrc = /<video src="([^"]+\.(?:mp4|m4v))"/i.exec(html)?.[1]
    const video = videoSrc?.startsWith(root) && !/^[a-z]+:|^\//i.test(videoSrc.slice(root.length)) ? videoSrc.slice(root.length) : null
    const folder = dirname(n.path)
    const date = dateOf(n)
    // A note in a Work or Projects folder is a project. The site's home page and About never are,
    // even when the published folder itself is called Portfolio.
    const isProject =
      str(fm.type) === 'project' ||
      (str(fm.type) === '' && pageUrl !== '' && !/^about$/i.test(basename(stripExt(n.path))) && /^(projects?|work|portfolio)$/i.test(basename(folder)))
    // Docs: a landing page. Its buttons are [[links]] or [text](address), and without a title of its own it takes the site's
    const landing = config.kind === 'docs' && (/^(home|blank)$/.test(str(fm.layout)) || (pageUrl === '' && !!config.landing?.html))
    const title = str(fm.title) || (landing && !(blocks[0]?.type === 'heading' && blocks[0].level === 1) ? config.title : n.title)
    const job = config.kind === 'careers' ? jobFrom(fm, folder, pageUrl, title) : null
    if (config.kind === 'roadmap' && str(fm.status) && pageUrl !== '') statuses.set(n.path, { status: str(fm.status).slice(0, 60), votes: Math.max(0, Math.floor(Number(fm.votes) || 0)), id: fm.id, merged: str(fm.merged) })
    pages.push({
      ...(job ? { job } : {}),
      ...(fm.noindex === true || /noindex/i.test(str(fm.robots)) ? { noindex: true } : {}),
      path: n.path,
      url: pageUrl,
      title,
      description: (str(fm.description) || str(fm.summary)).replace(/`([^`]+)`/g, '$1') || firstParagraph(slides ? slides.flatMap((sl) => sl.blocks) : blocks),
      ...(str(fm.description) || str(fm.summary) ? { lead: str(fm.description) || str(fm.summary) } : {}),
      date,
      tags: tagsOf.get(n.path) ?? n.tags,
      folder,
      cover,
      ...(video ? { video } : {}),
      order: orderOf(fm.order ?? fm.nav_order),
      ...(str(fm.sort_title) ? { sortTitle: str(fm.sort_title) } : {}),
      html,
      headings,
      kind: isProject ? 'project' : date ? 'post' : 'page',
      ...(deck ? { deck } : {}),
      ...(landing ? { landing: landingActions(fm.actions, hooks.link), ...(str(fm.layout) === 'blank' ? { blank: true, ...(str(fm.html) ? { htmlFile: str(fm.html) } : {}) } : {}) } : {}),
      ...(fm.unlisted === true || fm.unlisted === 'true' ? { unlisted: true } : {}),
      ...(typeof fm.method === 'string' && /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/i.test(fm.method) ? { method: fm.method.toUpperCase() } : {}),
      ...(typeof fm.sidebar_title === 'string' && fm.sidebar_title.trim() ? { navLabel: fm.sidebar_title.trim() } : {}), ...(config.kind === 'docs' && fm.icon !== undefined ? ((i) => (i ? { navIcon: i } : {}))(navIconOf(fm.icon, n.path, vault, assetUrl, warnOnce)) : {}),
      ...(Array.isArray(fm.hide) || typeof fm.hide === 'string' ? { hide: [fm.hide].flat().filter((x): x is string => typeof x === 'string').flatMap((x) => x.split(',').map((y) => y.trim())) } : {}),
    })
  }

  // -- theme and shared files ------------------------------------------------
  const all = [...builtinThemes, ...(opts.themes ?? [])]
  // The look beyond colors, and the announcements (siteLook.ts). Its colors, when it has them, stand in for the themes
  const look = siteLook(config, vault, assetUrl, warnings, opts.now ?? new Date(), await savedTemplatesFor(vault, config, warnings, opts.looks))
  const { style, fontUrls, announcement, popup } = look
  const light = look.light ?? all.find((t) => t.id === config.theme?.light) ?? builtinThemes.find((t) => t.id === 'hatch-light')!
  const dark = look.dark ?? all.find((t) => t.id === config.theme?.dark) ?? builtinThemes.find((t) => t.id === 'hatch-dark')!
  const put = (path: string, text: string) => files.set(path, enc.encode(text))
  const blocks = pageBlocks(config, style, warnings)
  put('mode.js', announcement || popup || config.kind === 'docs' ? modeJs((announcement || popup ? DISMISSED_JS : '') + (config.kind === 'docs' ? SIDE_HIDDEN_JS + KEYS_JS : '')) : MODE_JS)
  if ((announcement && (announcement.dismissible !== false || announcement.until)) || popup) put('announce.js', ANNOUNCE_JS)
  // A docs home page or blank page written in HTML can hold pictures, and they open like any other
  if (!usesPictures && config.kind === 'docs' && (pages.some((p) => p.htmlFile) || (config.landing?.html && /<img\b/i.test(await vault.fs.readText(config.landing.html.replace(/^\/+/, '')).catch(() => ''))))) usesPictures = true
  put('site.css', (config.transitions ? siteCss(light, dark) : siteCss(light, dark).replace(PAGE_FADE, '')) + accentCss(config.accent) + FORMS_CSS + BLOCKS_CSS + (usesPictures ? PICTURES_CSS : '') + customBlocksCss() + (config.kind === 'docs' ? DOCS_CSS : '') + (config.kind === 'careers' ? CAREERS_CSS : '') + (config.kind === 'roadmap' ? ROADMAP_CSS : '') + (pages.some((p) => p.deck) ? SLIDES_CSS + DECK_SITE_CSS : '') + (siteLanguages(config).length ? LANG_CSS : '') + look.css + blocks.css)

  const kind = config.kind
  const posts = pages.filter((p) => p.date).sort((a, b) => (b.date! < a.date! ? -1 : 1))
  const extrasFor = blogExtras({ posts, pages, frontmatters, style, kind, linksTo: publishedLinksTo(vault, cleanLinks), postSlot: () => site.slots?.post })
  const homePage = pages.find((p) => p.url === '')
  if (opts.cards && !opts.only && config.url && config.cards !== false && (kind === 'blog' || kind === 'portfolio')) await socialCards(posts, { site: config.title, theme: light, accent: config.accent, style, raster: opts.cards, put: (path, data) => files.set(path, data), home: homePage })
  const projects = pages.filter((p) => p.kind === 'project').sort((a, b) => a.order - b.order || a.title.localeCompare(b.title))
  const about = pages.find((p) => /^about(\.md)?$/i.test(basename(stripExt(p.path))))
  const nav: Shell['site']['nav'] = []
  if (kind === 'blog') {
    if (posts.length) nav.push({ label: 'Posts', url: 'posts/' })
    if (pages.some((p) => p.tags.length)) nav.push({ label: 'Tags', url: 'tags/' })
  }
  if (kind === 'portfolio') {
    if (projects.length) nav.push({ label: 'Work', url: '#work' })
    if (posts.length) nav.push({ label: 'Writing', url: 'posts/' })
  }
  if (kind === 'roadmap' && posts.some((p) => !statuses.has(p.path))) nav.push({ label: 'Changelog', url: 'posts/' })
  if (about && kind !== 'docs') nav.push({ label: 'About', url: about.url })
  const site: Shell['site'] = { title: config.title, description: config.description ?? '', author: config.author ?? '', kind, nav, subscribe: !!(config.newsletter && config.hosted), url: config.url, languages: siteLanguages(config), hosted: !!config.hosted, seen: style?.views === 'show', ...(announcement ? { announcement } : {}), ...(popup ? { popup } : {}), ...(style ? { style, fonts: [...fontUrls.values()].filter((u): u is string => !!u && /\.woff2$/i.test(u)) } : {}) }
  // Grouped by year needs newest first everywhere, tag pages too
  const listed = (ps: Page[], root: string) => blocks.posts(ps, root) ?? postList(style?.posts === 'years' ? [...ps].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '')) : ps, root, style?.posts, style?.views === 'show')
  const slotted = (html: string) => (kind === 'blog' || kind === 'portfolio') && new RegExp(POSTS_SLOT.source).test(html)
  const latest = (fallback: string) => esc(style?.postsLabel || fallback)
  const search = kind !== 'portfolio' && kind !== 'careers' && pages.length > 1
  const jobs = pages.filter((p) => p.job).map((p) => ({ job: p.job!, page: p }))
  const hosted = !!config.hosted
  // Roadmap: items with a status, and the ideas form
  const items: RoadmapItem[] = []
  for (const p of pages) {
    const st = statuses.get(p.path)
    if (st) items.push({ key: await itemKey(p.path, st.id), page: p, status: st.status, votes: st.votes })
  }
  mergeItems(items, (it) => {
    const raw = statuses.get(it.page.path)?.merged.replace(/^\[\[|\]\]$/g, '').split('|')[0]!.split('#')[0]!.trim()
    return raw ? (vault.resolveLink(raw, it.page.path) ?? vault.resolveLink(stripExt(raw), it.page.path)) : null
  })
  const board = items.filter((i) => !i.mergedInto)
  if (kind === 'roadmap' && config.ideas) {
    const ideas = parseForm('id: ideas\ntitle: Suggest an idea\nfolder: Ideas\nfields:\n  - Idea*\n  - Details (long)\n  - Email (email)\nbutton: Send idea\nthanks: Thanks for the idea. We read every one.', 'ideas')!
    if (!forms.some((f) => f.id === ideas.id)) forms.push({ ...ideas, page: '/' })
  }
  const ideasForm = (root: string) => (kind === 'roadmap' && config.ideas ? formHtml(forms.find((f) => f.id === 'ideas')!, root, hosted) : '')
  const roadmap = (root: string) => `${roadmapBoard(board, root, hosted, config.columns)}${ideasForm(root)}<script src="${root}roadmap.js" defer></script>`
  const jobsBoard = (root: string) => `<h2 class="section-title" id="roles">Open roles</h2>${jobBoard(jobs, root)}<script src="${root}careers.js" defer></script>`

  // Docs: folders are sidebar groups (or header tabs), ordered by `order` then title
  const docNav = kind === 'docs' ? docsNav(pages, config.folders ?? [], !!config.tabs, config.variants ?? [], docsHomeUrl(config, only)) : null
  const docsOrder = docNav?.order ?? []
  // A changelog's page holds all its entries
  for (const f of docNav?.feeds ?? []) {
    if (f.made) pages.push(f.page)
    Object.assign(f.page, feedPage(f.page, f.entries))
  }
  const sidebarFor = (current: Page | null, root: string) => docNav!.sidebar(current, root)
  // Parts around a docs page: as built in, left out (false), or a component of the vault's own (its name)
  const partOf = (p: Page, part: DocsPart): boolean | string => (p.hide?.includes(part) ? false : (config.parts?.[part] ?? true))
  if (kind === 'docs' && typeof config.parts?.toc === 'string') warnings.push('On this page can be left out (false) but not swapped for a component, so the built-in one shows.')
  const landings = await makeLandings(config, vault, { pages: pages.filter((p) => p.htmlFile), sections: docNav?.sections ?? [], search, draw: (name, data) => blocks.draw(name, 'landing', data), warn: warnOnce, asset: (path) => (vault.entries().some((e) => e.path === path) ? assetUrl(path) : path) }) // Settings, parts, a blank note or an HTML file
  const docParts = (p: Page, root: string) => {
    const { prev, next } = docNav!.neighbours(p)
    const data = { prevTitle: prev?.title ?? '', prevLink: prev ? root + (prev.url || './') : '', nextTitle: next?.title ?? '', nextLink: next ? root + (next.url || './') : '', title: p.title, markdown: root + mdPath(p.url) }
    const pick = (part: DocsPart, builtIn: string | undefined) => {
      const v = partOf(p, part)
      return v === false ? '' : typeof v === 'string' ? (blocks.draw(v, part, data) ?? builtIn) : builtIn
    }
    return { actions: p.deck ? '' : (pick('copyPage', pageActions(root + mdPath(p.url))) ?? ''), steps: pick('pageSteps', undefined), pager: pick('pager', undefined) }
  }
  const logoPath = (raw: string | undefined) => {
    const t = raw?.trim().replace(/^!?\[\[|\]\]$/g, '')
    let path: string | undefined
    try {
      path = t ? (vault.resolveLink(t, '') ?? normalizePath(t)) : undefined
    } catch {
      // A path out of the vault: not a picture in it
    }
    if (!path || !isImage(path) || isHiddenPath(path)) {
      if (t) warnings.push(`The logo "${t}" isn't a picture in the vault.`)
      return null
    }
    return assetUrl(path)
  }
  const logoLight = kind === 'docs' || kind === 'blog' || kind === 'portfolio' ? logoPath(config.logo) : null
  const logoDark = logoLight ? logoPath(config.logoDark) : null
  Object.assign(site, siteChrome(config, vault, logoPath, assetUrl, { light: logoLight, dark: logoDark }, warnings))
  if (!site.icon && config.favicon !== false) Object.assign(site, await autoFavicon(config.title, config.accent ?? light.tokens.accent, opts.cards, (p, d) => files.set(p, d)))
  Object.assign(site, await siteSlots(config, vault, urls, (p) => (ASSET.test(p) && !isHiddenPath(p) ? assetUrl(p) : null), math, stripComments, warnings))
  // The slots are on every page, so their tabs, code and videos need the scripts too
  for (const html of Object.values(site.slots ?? {})) [usesTabs, usesVideo] = [usesTabs || needsBlocks(html), usesVideo || html.includes('data-hb-video')]
  const docsShell = (current: Page | null): DocsShell | undefined =>
    docNav
      ? {
          tabs: docNav.tabs.map((t) => ({ label: t.label, url: t.first.url, current: current ? docNav.tabOf(current) === t : t === docNav.tabs[0] })),
          links: (config.links ?? []).filter((l) => l && typeof l.label === 'string' && typeof l.url === 'string' && l.label.trim() && safeLink(l.url)).slice(0, 6),
          logo: logoLight ? { light: logoLight, ...(logoDark ? { dark: logoDark } : {}) } : null,
        }
      : undefined

  for (const p of pages) {
    if (opts.only && !opts.only.has(p.path)) continue
    const root = rootFrom(p.url)
    const i = docsOrder.indexOf(p)
    const isPost = kind !== 'docs' && !!p.date
    const item = items.find((i) => i.page === p)
    let body = p.deck ? `<h1 class="hb-sr">${esc(p.title)}</h1>${p.deck}` : p.job ? jobPage(p, p.job, root, hosted) : p.landing && docNav ? landings.body(p, root) : docNav ? docsArticle(p, { root, ...docNav.neighbours(p), lead: p.lead ?? '', outline: partOf(p, 'toc') !== false, crumbs: partOf(p, 'breadcrumb') !== false ? docNav.trail(p) : [], foot: pageFoot(config, p.path, frontmatters.get(p.path)?.updated, mtimes.get(p.path), esc), variants: docNav.variantTabs(p, root), ...docParts(p, root) }) : article(p, {
      showDate: isPost && style?.dates !== 'hide',
      tagRoot: kind === 'blog' ? 'tags/' : undefined,
      root,
      // Docs step through the sidebar. Posts step to the one before and after in time
      prev: kind === 'docs' ? (docsOrder[i - 1] ?? null) : isPost ? (posts[posts.indexOf(p) + 1] ?? null) : null,
      next: kind === 'docs' ? (docsOrder[i + 1] ?? null) : isPost ? (posts[posts.indexOf(p) - 1] ?? null) : null,
      labels: isPost ? ['Older', 'Newer'] : undefined,
      extras: isPost ? extrasFor(p, root) : undefined,
      toc: blocks.toc(p),
      pager: isPost ? blocks.pager(p, posts, root) : undefined,
    })
    if (p.url === '' && kind !== 'docs' && !p.deck) {
      // Home: intro, then what the site is for
      // The intro is the description from the front matter, or else the opening paragraph, moved up with its links
      const rest = p.html.replace(/^<h1[\s\S]*?<\/h1>\n?/, '')
      const opening = p.lead ? undefined : /^<p>[\s\S]*?<\/p>\n?/.exec(rest)?.[0]
      const intro = p.lead ? `<p>${esc(p.lead)}</p>` : (opening?.trim() ?? '')
      body = `<section class="hero"><h1>${esc(p.title)}</h1>${intro}</section><div class="prose">${opening ? rest.slice(opening.length) : rest}</div>`
      if (kind === 'portfolio' && projects.length) body += `<h2 class="section-title" id="work">Work</h2>${cards(projects, root)}`
      if (kind === 'careers') body += jobsBoard(root)
      else if (kind === 'roadmap') body += roadmap(root)
      else if (posts.length && !slotted(body)) body += `<h2 class="section-title">${latest(kind === 'portfolio' ? 'Writing' : 'Latest')}</h2>${listed(posts.slice(0, kind === 'blog' ? 20 : 5), root)}`
    }
    // A post list block puts the list where the note says; other kinds of site have no posts to list
    body = body.replace(POSTS_SLOT, (_m, limit: string, title: string) => (kind === 'blog' || kind === 'portfolio' ? `${title ? `<h2 class="section-title">${title}</h2>` : ''}${listed(limit ? posts.slice(0, Number(limit)) : posts, root)}` : ''))
    if (item) body = body.replace('</header>', `${roadmapItemHead(item, root, hosted)}</header>`) + (hosted && config.updates && !item.mergedInto ? roadmapFollow(item, root) : '') + `<script src="${root}roadmap.js" defer></script>`
    put(`${p.url}index.html`, layout({ site, root, path: p.url, page: p, title: p.title, description: p.description || site.description, body, sidebar: kind === 'docs' && !p.deck && !p.landing ? sidebarFor(p, root) : undefined, menu: kind === 'docs' && p.landing && docNav ? sidebarFor(p, root) : undefined, toc: kind === 'docs' && !p.deck && !p.landing && partOf(p, 'toc') !== false ? p.headings : undefined, search, deck: !!p.deck, docs: docsShell(p), ...(p.landing && docNav ? { chrome: landings.chrome(p) } : {}), markdown: docNav && !p.deck && sources.has(p.path) ? mdPath(p.url) : undefined }))
  }
  // Feeds, search and the content API carry the note, not the placeholder for its post list
  for (const p of pages) p.html = p.html.replace(POSTS_SLOT, '')

  // Generated home when no note is the home page
  if (!homePage) {
    let body = `<section class="hero"><h1>${esc(config.title)}</h1>${config.description ? `<p>${esc(config.description)}</p>` : ''}</section>`
    if (kind === 'portfolio' && projects.length) body += `<h2 class="section-title" id="work">Work</h2>${cards(projects, '')}`
    // Docs get the same home as a landing page: what it is, the way in, search and every section
    if (kind === 'docs' && docNav) body = landings.body({ title: config.title, html: '', cover: null, lead: config.description, url: '', landing: docsOrder[0] ? [{ label: 'Get started', url: docsOrder[0].url || './' }] : [] }, '')
    else if (kind === 'docs') body += postList(docsOrder, '')
    else if (kind === 'careers') body += jobsBoard('')
    else if (kind === 'roadmap') body += roadmap('')
    else body += `<h2 class="section-title">${latest(kind === 'portfolio' ? 'Writing' : 'Latest')}</h2>${listed(posts.length ? posts : pages, '')}`
    put('index.html', layout({ site, root: '', path: '', title: config.title, description: config.description ?? '', body, sidebar: kind === 'docs' && pages.length && !docNav ? sidebarFor(null, '') : undefined, menu: docNav ? sidebarFor(null, '') : undefined, search, docs: docsShell(null), ...(docNav ? { chrome: landings.chrome({}) } : {}) }))
  }

  if (kind !== 'docs' && kind !== 'careers' && posts.length) {
    const label = kind === 'roadmap' ? 'Changelog' : 'Posts'
    const list = kind === 'roadmap' ? posts.filter((p) => !statuses.has(p.path)) : posts
    put('posts/index.html', layout({ site, root: '../', path: 'posts/', title: label, description: kind === 'roadmap' ? `What’s new in ${config.title}` : `Everything on ${config.title}`, body: `<section class="hero"><h1>${label}</h1></section>${listed(list, '../')}`, search }))
  }
  if (kind === 'blog') {
    const tags = new Map<string, Page[]>()
    for (const p of pages) for (const t of p.tags) if (t.replace(/[./]/g, '')) (tags.get(t) ?? tags.set(t, []).get(t)!).push(p)
    if (tags.size) {
      put('tags/index.html', layout({ site, root: '../', path: 'tags/', title: 'Tags', description: 'Posts by tag', body: `<section class="hero"><h1>Tags</h1></section><p>${[...tags].sort((a, b) => b[1].length - a[1].length).map(([t, ps]) => `<a class="tag" href="${tagHref(t)}">#${esc(t)} <small>${ps.length}</small></a>`).join(' ')}</p>`, search }))
      // A nested tag's page is a folder deeper, so its links climb one more
      const up = (t: string) => '../'.repeat(tagFolder(t).split('/').length + 1)
      for (const [t, ps] of tags) put(`tags/${tagFolder(t)}/index.html`, layout({ site, root: up(t), path: `tags/${tagHref(t)}`, title: `#${t}`, description: `Posts tagged ${t}`, body: `<section class="hero"><h1>#${esc(t)}</h1></section>${listed(ps, up(t))}`, search }))
    }
    put('feed.xml', rss(config, posts))
  }

  if (forms.length) put('forms.json', formsJson(forms))
  if (hosted) for (const f of forms) put(formEmbedPath(f), formEmbed(f, config.title))
  if (usesTabs || blocks.usesBlocks()) put('blocks.js', BLOCKS_JS)
  blocks.files(put)
  if (usesVideo) put('video.js', VIDEO_JS)
  if (usesPictures) put('pictures.js', PICTURES_JS)
  if (hosted || style?.views === 'show') put('seen.js', SEEN_JS)
  if (pages.some((p) => p.deck)) put('slides.js', SLIDES_JS)
  if (kind === 'roadmap') {
    put('roadmap.js', ROADMAP_JS)
    put('roadmap.json', roadmapJson(board, hosted && !!config.updates))
    put('embed.html', roadmapEmbed(items, config.title, config.columns))
  }
  if (kind === 'careers') {
    put('careers.js', CAREERS_JS)
    put('jobs.json', jobsJson(jobs.map((j) => j.job)))
  }
  if (search) {
    put('search.js', SEARCH_JS)
    // Docs: each section is found on its own, and opens at its heading
    const sections = (p: Page) =>
      kind !== 'docs'
        ? []
        : p.html
            .split(/(?=<h[23] id=")/)
            .slice(1)
            .map((part) => {
              const m = /^<h[23] id="([^"]*)">([\s\S]*?)<\/h[23]>/.exec(part)
              return m ? { t: plain(m[2]!.replace(/<a class="anchor"[^>]*>#<\/a>/, '')), u: `${p.url}#${m[1]}`, p: p.title, d: '', b: plain(part.slice(m[0].length)).slice(0, 1500) } : null
            })
            .filter((x) => x !== null)
    // A docs page's own entry holds its text up to the first section: each section's text is stored once, in its own entry.
    // Unlisted pages and changelog entries are found after the rest
    const later = (p: Page) => (kind === 'docs' && (p.unlisted || /(^|\/)(changelog|releases)\/./.test(p.url)) ? { x: 1 as const } : {})
    put('search.json', JSON.stringify(pages.flatMap((p) => [{ t: p.title, u: p.url, d: p.description, b: plain(kind === 'docs' ? p.html.split(/(?=<h[23] id=")/)[0]! : p.html).slice(0, 4000), ...later(p) }, ...sections(p).map((x) => ({ ...x, ...later(p) }))])))
  }
  // One page for every missing address, at any depth: anchored at the site's root. The Hatch server
  // puts its own anchor first. Elsewhere it's the public address's path, or the host's root
  let base = '<base href="/">'
  try {
    if (config.url) base = `<base href="${esc(new URL(config.url).pathname.replace(/\/?$/, '/'))}">`
  } catch {
    // Not an address: the host's root
  }
  const missing = docNav ? docsNotFound(docNav.sections) : `<section class="hero"><h1>Not found</h1><p>That page isn’t here. <a href="./">Go home</a>${posts.length && (kind === 'blog' || kind === 'portfolio') ? ' or see <a href="posts/">all posts</a>' : ''}.</p></section>`
  put('404.html', layout({ site, root: '', path: null, title: 'Page not found', description: '', body: missing, search, docs: docsShell(null) }).replace('<head>', `<head>${base}`))
  if (docNav) {
    put('docs.js', DOCS_JS)
    put('side.js', DOCS_SIDE_JS)
  }
  // Old addresses send readers on to the new ones. A real page at the old address wins
  // The home's old address, kept by its slug, leads home
  const homeSlug = notes.find((n) => n.path === homeName)?.frontmatter.slug
  const moved = config.kind === 'docs' && typeof homeSlug === 'string' && homeSlug.trim().startsWith('/') ? [{ from: homeSlug, to: '/' }] : []
  for (const r of [...(config.redirects ?? []), ...moved, ...(opts.only ? [] : await movedPages(vault, notes, config, urls, pageBase)), ...apostropheMoves(notes, urls, pageBase)]) {
    const from = typeof r?.from === 'string' ? redirectPath(r.from) : null
    const to = typeof r?.to === 'string' ? r.to.trim() : ''
    const local = /^[a-z][\w+.-]*:/i.test(to) ? null : redirectPath(to)
    // A redirect to itself would loop
    if (from === null || !to || !safeLink(to) || (local === null && !/^https?:/i.test(to)) || local === from || files.has(`${from}index.html`)) continue
    const target = local === null ? to : rootFrom(from) + local + (/#[\w.~-]+$/.exec(to)?.[0] ?? '')
    put(`${from}index.html`, `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>Moved</title><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0; url=${esc(target)}"><link rel="canonical" href="${esc(target)}"></head><body><p>This page moved to <a href="${esc(target)}">${esc(target)}</a>.</p></body></html>\n`)
  }
  put('robots.txt', robotsTxt(config.url))
  // A docs site's llms.txt is written with its Markdown copies, below
  if (!docNav) put('llms.txt', llmsTxt(site, pages))
  if (config.url) put('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${pages.filter((p) => !p.noindex).map((p) => `<url><loc>${esc(new URL(p.url, config.url).href)}</loc>${((d) => (d ? `<lastmod>${d}</lastmod>` : ''))(sitemapDate(p.date, frontmatters.get(p.path)?.updated, opts.changedAt?.get(p.path)))}</url>`).join('')}</urlset>\n`)

  for (const [vaultPath, sitePath] of assets) {
    try {
      files.set(sitePath, await vault.readBinary(vaultPath))
    } catch {
      warnings.push(`Missing file: ${vaultPath}`)
    }
  }
  for (const [dir, site] of frames) {
    for (const e of vault.entries()) {
      if (e.kind !== 'file' || isHiddenPath(e.path) || skipSeg(e.path) || !FRAME_FILE.test(e.path) || !e.path.startsWith(`${dir}/`)) continue
      const key = site + e.path.slice(dir.length + 1)
      // A page published at the same address stays
      if (files.has(key)) {
        warnings.push(`A demo’s file was left out because a page has its address: ${key}`)
        continue
      }
      const data = await vault.readBinary(e.path)
      // Its pages load the script that lets a menu grow the frame
      const up = '../'.repeat(key.split('/').length - 2)
      files.set(key, /\.html$/i.test(key) ? enc.encode(new TextDecoder().decode(data).replace(/<\/head>|<body\b|$/i, (m) => `<script src="${up}hb-frame.js" defer></script>${m}`)) : data)
    }
  }
  if (frames.size) put('frames/hb-frame.js', FRAME_JS)
  const { renamed } = await fingerprint(files, pages, opts.images, config.url, opts.firstPaint ? { deferMode: !(announcement || popup || config.kind === 'docs') } : undefined)

  /** A page as Markdown, its links pointing at the site: absolute when the site has an address, else relative to `from` */
  const markdownOf = (p: Page, source: string, from: string) => {
    const up = rootFrom(from)
    const at = (path: string) => (config.url ? new URL(path, config.url).href : up + path)
    return pageMarkdown(source, p, {
      page: (target) => {
        if (target.startsWith('#')) return at(`${p.url}#${headingId(target.slice(1))}`)
        const [t, hash] = target.split('#') as [string, string | undefined]
        const clean = safeDecode(t.replace(/^\.\//, ''))
        const path = vault.resolveLink(clean, p.path) ?? vault.resolveLink(stripExt(clean), p.path)
        if (!path) return null
        if (urls.has(path)) return at(`${urls.get(path)}${hash ? `#${headingId(hash)}` : ''}`)
        const a = assets.get(path)
        return a ? at(renamed.get(a) ?? a) : null
      },
      asset: (target) => {
        const path = vault.resolveLink(safeDecode(target.replace(/^\.\//, '').split('|')[0]!), p.path)
        const a = path ? assets.get(path) : undefined
        return a ? at(renamed.get(a) ?? a) : null
      },
      pages: (folder, depth) => treeFor(p.path, '')(folder, depth), // A ```pages block as links (pageTreeSite.ts)
      at,
    })
  }

  if (withApi) {
    const api = contentApi(pages, {
      site: { title: config.title, url: config.url },
      types: vault.propertyTypes(),
      properties: (p) => frontmatters.get(p.path) ?? {},
      markdown: (p) => {
        const source = sources.get(p.path)
        return p.deck || source === undefined ? null : markdownOf(p, source, '')
      },
      // A [[link]] in a property: the page's address when it's published, else just the name
      link: (target, from) => {
        const path = vault.resolveLink(target, from) ?? vault.resolveLink(stripExt(target), from)
        const url = path === null ? undefined : urls.get(path)
        return url === undefined ? null : config.url ? new URL(url, config.url).href : url
      },
    })
    for (const [path, text] of api) put(path, text)
  }

  // Docs: each page as Markdown at its address with .md on the end, the llms-full.txt files and llms.txt
  if (docNav) await docsMarkdown(site, docNav, (p) => sources.get(p.path), markdownOf, files, put, config.skill)
  // A link to a section the page doesn't have lands at the top of the page, which reads as broken. Block links (#^id) aren't checked
  const byPath = new Map(pages.map((p) => [p.path, p]))
  for (const { from, to, hash } of sections) {
    const page = byPath.get(to)
    const id = headingId(hash)
    if (page && !hash.startsWith('^') && !page.html.includes(`id="${id}"`)) broken(from, `links to "${stripExt(basename(to))}#${hash}", a section that page doesn't have`)
  }
  if (seenBroken.size > 20) warnings.push(`${seenBroken.size - 20} more links go nowhere on the site (${seenBroken.size} in all).`)
  return { files, pages, warnings, demos: new Map([...frames].map(([dir, at]) => [at, dir])), ...liveResult(files, pages, live.components, !!config.hosted) }
}



/** Remove Obsidian %% comments %%, leaving code blocks and inline code alone */
export function stripComments(md: string): string {
  const parts = md.split(/(^```[\s\S]*?^```|`[^`\n]*`)/m)
  return parts.map((p, i) => (i % 2 ? p : p.replace(/%%[\s\S]*?%%/g, ''))).join('')
}

/** A built page as an email: links and images made absolute, plus a plain-text copy. */
export function pageAsEmail(page: Page, siteUrl: string): { subject: string; html: string; text: string; url: string; path: string } {
  const pageUrl = new URL(page.url, siteUrl).href
  const html = emailHtml(page.html, pageUrl)
  return { subject: page.title, html, text: htmlToText(html), url: pageUrl, path: page.path }
}

/**
 * A ```base block on a published page: the first view as a table. Only
 * published notes are listed, so a collection never leaks the names or
 * properties of private notes.
 */
export function collectionTable(src: string, ctx: BaseContext, pageUrl: (path: string) => string | null): string | null {
  let doc: BaseDoc
  try {
    doc = parseBase(src)
  } catch {
    return null
  }
  const result = runView(doc, 0, ctx)
  const rows = result.rows.filter((r) => pageUrl(r.file.path) !== null)
  const cols = result.columns
  const cell = (r: (typeof rows)[number], c: string) => {
    if (c === 'file.name' || c === 'file.basename') return `<a href="${esc(pageUrl(r.file.path)!)}">${esc(r.file.basename)}</a>`
    const v = r.get(c)
    return v instanceof EvalError ? '' : esc(toText(v))
  }
  const head = cols.map((c) => `<th scope="col">${esc(displayName(doc, c))}</th>`).join('')
  const body = rows.length ? rows.map((r) => `<tr>${cols.map((c, i) => (i === 0 ? `<th scope="row">${cell(r, c)}</th>` : `<td>${cell(r, c)}</td>`)).join('')}</tr>`).join('') : `<tr><td colspan="${cols.length}">Nothing here yet.</td></tr>`
  return `<div class="table collection"><table><caption class="hb-sr">${esc(result.view.name)}</caption><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`
}

/** `order` from a note's properties. 0 counts; anything that isn't a number goes last */
function orderOf(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : Number.NaN
  return Number.isFinite(n) ? n : 1000
}

/** A link from the config: web addresses, mail, and paths on the site. Never scripts */
const safeLink = (u: string) => !/[\u0000-\u001f\u007f]/.test(u) && (!/^\s*[a-z][\w+.-]*:/i.test(u) || /^\s*(https?:|mailto:)/i.test(u))

/** decodeURIComponent that gives back the text unchanged when it isn't valid %-encoding */
function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/** A landing page's buttons: `[[Note|Label]]` or `[Label](address)` lines, at most three */
function landingActions(raw: unknown, link: (target: string) => string | null): { label: string; url: string }[] {
  const out: { label: string; url: string }[] = []
  for (const item of Array.isArray(raw) ? raw : []) {
    if (typeof item !== 'string' || out.length >= 3) continue
    const wiki = /^\[\[([^|\]]+)(?:\|([^\]]+))?\]\]$/.exec(item.trim())
    const md = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(item.trim())
    const target = wiki ? wiki[1]! : md ? md[2]! : ''
    const url = !target ? null : wiki || !/^[a-z][\w+.-]*:/i.test(target) ? link(target) : safeLink(target) ? target : null
    if (url) out.push({ label: (wiki ? (wiki[2] ?? wiki[1]!) : md![1]!).trim().slice(0, 40), url })
  }
  return out
}
