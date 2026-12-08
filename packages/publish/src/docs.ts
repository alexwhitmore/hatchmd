import { normalizePath, stripExt } from '@hatch/vault'
import { esc } from '@hatch/text'
import { navIconHtml } from './navIcon.ts'
import type { Page } from './templates.ts'
export { sitePageTree } from './pageTreeSite.ts'

/*
 * Docs sites: the page tree, read from folders. Each folder under the published
 * one is a group in the sidebar, deeper folders fold open and shut, and with
 * `tabs` on, each top-level folder is a tab in the header. Order comes from
 * `order` in a note's properties, then the title. A folder takes the number
 * in front of its name ("2 Guides"), else the order of its own note
 * (index.md, README.md or a note named like the folder), or of its first page.
 */

interface DocsFolder {
  kind: 'folder'
  /** Path under the published folder, like "Guides/Advanced" */
  path: string
  label: string
  order: number
  /** The folder's own note, shown first inside it */
  index: Page | null
  children: DocsNode[]
  /** A changelog: one page in the sidebar that holds every entry, newest first */
  feed: boolean
  /** Subfolders that are versions of the same pages, like Radix UI and Base UI: the sidebar lists one, the page switches */
  variants?: DocsFolder[]
}
type DocsNode = { kind: 'page'; page: Page } | DocsFolder

interface DocsTab {
  label: string
  /** The first page in the tab */
  first: Page
  folder: DocsFolder | null
}

export interface DocsNav {
  /** Every page in reading order, for previous and next */
  order: Page[]
  /** Every page, with all variants and the home page, for the Markdown copies */
  all: Page[]
  /** Header tabs, empty unless the site turns them on and has folders */
  tabs: DocsTab[]
  tabOf(p: Page): DocsTab | null
  /** The sidebar for a page, as HTML */
  sidebar(current: Page | null, root: string): string
  /** The folder names a page sits in, under the published folder */
  trail(p: Page): string[]
  /** Changelog folders: their page (made up when the folder has no note of its own) and entries, newest first */
  feeds: { page: Page; entries: Page[]; made: boolean }[]
  /** The pages outside folders, then the top-level folders, for a landing page: name, first page, description, how many pages (0 for a page) */
  sections: { label: string; first: Page; text: string; count: number }[]
  /** Each top-level folder with every page in it, variants included, in sidebar order: for llms.txt and each section's llms-full.txt */
  groups: { label: string; pages: Page[] }[]
  /** The pages before and after one, staying in its variant */
  neighbours(p: Page): { prev: Page | null; next: Page | null }
  /** The switch between a page's variants, as HTML, or '' */
  variantTabs(p: Page, root: string): string
}

/** Folders that read as a changelog */
const FEED = /^(changelog|change log|release notes|releases|what'?s new|updates)$/i
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
/** When an entry is from: its date, else a month and year at the start of its title ("April 2025 - MCP") */
const when = (p: Page) => {
  if (p.date) return p.date
  const m = /^([a-z]+)\s+(\d{4})\b/i.exec(p.title)
  const month = m ? MONTHS.indexOf(m[1]!.toLowerCase()) : -1
  return month >= 0 ? `${m![2]}-${String(month + 1).padStart(2, '0')}` : ''
}

/** "01 Getting started" and "1-getting-started" read as "Getting started" and "getting-started" */
export const folderLabel = (name: string) => name.replace(/^\d{1,2}[\s._-]+(?=\S)/, '')
/** The number in front of a folder's name, which orders it: "2 Guides" -> 2 */
const folderNumber = (name: string) => {
  const m = /^(\d{1,2})[\s._-]+(?=\S)/.exec(name)
  return m ? Number(m[1]) : null
}

/** A page's folder under whichever published folder holds it */
export function relFolder(folder: string, published: string[]): string {
  const roots = published.map((f) => normalizePath(f) ?? '').toSorted((a, b) => b.length - a.length)
  for (const r of roots) {
    if (r === '') return folder
    if (folder === r) return ''
    if (folder.startsWith(`${r}/`)) return folder.slice(r.length + 1)
  }
  return folder
}

const isFolderNote = (p: Page, folderName: string) => {
  const name = stripExt(p.path.split('/').pop() ?? '')
  return /^(index|readme)$/i.test(name) || name === folderName
}

/** Pages a landing lists last: the license, terms and the like */
const FINE_PRINT = /\b(licen[cs]e|terms|privacy|legal|code of conduct)\b/i

const byOrder = (a: DocsNode, b: DocsNode) => {
  const ka = a.kind === 'page' ? a.page.order : a.order
  const kb = b.kind === 'page' ? b.page.order : b.order
  if (ka !== kb) return ka - kb
  // Unordered: pages before folders, then by name
  if (a.kind !== b.kind) return a.kind === 'page' ? -1 : 1
  return (a.kind === 'page' ? (a.page.sortTitle ?? a.page.title) : a.label).localeCompare(b.kind === 'page' ? (b.page.sortTitle ?? b.page.title) : b.label)
}

// `icon: false` on a folder's own note, whose icon its folder's name shows instead
const link = (p: Page, current: Page | null, root: string, label = p.navLabel ?? p.title, icon = true) => {
  const i = icon ? navIconHtml(p.navIcon, root) : ''
  return `<a href="${root}${p.url || './'}"${p === current ? ' aria-current="page"' : ''}>${p.method ? `<span>${esc(label)}</span><span class="api-method m-${p.method.toLowerCase()}">${p.method === 'DELETE' ? 'DEL' : p.method}</span>` : i ? `${i}<span>${esc(label)}</span>` : esc(label)}</a>`
}
/** A folder's name in the sidebar, with its own note's icon when it sets one */
const folderName = (f: DocsFolder, root: string) => {
  const i = navIconHtml(f.index?.navIcon, root)
  return i ? `<span class="nav-t">${i}<span>${esc(f.label)}</span></span>` : esc(f.label)
}

/** `homeUrl`: the docs' own front page, the site's home unless `docsAt` moved the docs under an address like docs/ */
export function docsNav(pages: Page[], published: string[], tabsOn: boolean, variantNames: string[] = [], homeUrl = ''): DocsNav {
  const top: DocsFolder = { kind: 'folder', path: '', label: '', order: 0, index: null, children: [], feed: false }
  const home = pages.find((p) => p.url === homeUrl) ?? null
  const folderAt = (path: string): DocsFolder => {
    let node = top
    let at = ''
    for (const seg of path.split('/').filter(Boolean)) {
      at = at ? `${at}/${seg}` : seg
      let next = node.children.find((c): c is DocsFolder => c.kind === 'folder' && c.path === at)
      if (!next) {
        next = { kind: 'folder', path: at, label: folderLabel(seg), order: folderNumber(seg) ?? Infinity, index: null, children: [], feed: FEED.test(folderLabel(seg).trim()) }
        node.children.push(next)
      }
      node = next
    }
    return node
  }
  for (const p of pages) {
    // With the docs under their own address, the site's home is outside them
    if (p.deck || p.unlisted || (p === home && home.landing) || (homeUrl && p.url === '')) continue
    const rel = relFolder(p.folder, published)
    const f = folderAt(rel)
    if (rel && !f.index && isFolderNote(p, rel.split('/').pop()!)) {
      f.index = p
      continue
    }
    // The home page is listed in its folder only as the folder's own page (Supabase's Getting Started)
    if (p !== home) f.children.push({ kind: 'page', page: p })
  }
  // Order folders by the number in their name, their own note, or their first page
  const settle = (f: DocsFolder) => {
    for (const c of f.children) if (c.kind === 'folder') settle(c)
    // A changelog reads newest first
    f.children = f.feed
      ? f.children.toSorted((a, b) => (a.kind === 'page' && b.kind === 'page' ? when(b.page).localeCompare(when(a.page)) || byOrder(a, b) : byOrder(a, b)))
      : f.children.toSorted(byOrder)
    if (f.path && folderNumber(f.path.split('/').pop()!) !== null) return
    if (f.index) f.order = f.index.order
    else {
      const first = f.children[0]
      f.order = first ? (first.kind === 'page' ? first.page.order : first.order) : 1000
    }
  }
  settle(top)
  // A changelog without a note of its own gets a page at the folder's address
  const feeds: DocsNav['feeds'] = []
  const findFeeds = (f: DocsFolder) => {
    for (const c of f.children) if (c.kind === 'folder') findFeeds(c)
    if (!f.feed) return
    const entries = f.children.flatMap((c) => (c.kind === 'page' ? [c.page] : []))
    if (!f.index && !entries.length) return
    const made = !f.index
    if (made) {
      const first = entries[0]!
      const url = first.url.replace(/[^/]+\/$/, '')
      // A note already lives at that address (Changelog.md beside the folder): leave it be
      if (pages.some((p) => p.url === url)) return
      f.index = { path: `${first.folder}/`, url, title: f.label, description: '', date: null, tags: [], folder: first.folder, cover: null, order: f.order, html: '', headings: [], kind: 'page' }
    }
    feeds.push({ page: f.index!, entries, made })
  }
  findFeeds(top)

  // Variants: sibling folders named in the site's settings, in that order. The first is the default
  const vkey = (label: string) => label.trim().toLowerCase()
  const wanted = variantNames.map(vkey)
  const variantOf = new Map<Page, { parent: DocsFolder; folder: DocsFolder }>()
  const findVariants = (f: DocsFolder) => {
    for (const c of f.children) if (c.kind === 'folder') findVariants(c)
    const vs = wanted.flatMap((w) => f.children.filter((c): c is DocsFolder => c.kind === 'folder' && vkey(c.label) === w))
    if (vs.length < 2) return
    f.variants = vs
    // Pages in a variant's subfolders belong to it too
    const mark = (v: DocsFolder, under: DocsFolder) => {
      if (under.index) variantOf.set(under.index, { parent: f, folder: v })
      for (const c of under.children) c.kind === 'page' ? variantOf.set(c.page, { parent: f, folder: v }) : mark(v, c)
    }
    for (const v of vs) mark(v, v)
  }
  if (wanted.length) findVariants(top)
  const slugOf = (p: Page) => p.url.split('/').at(-2) ?? ''
  /** A variant folder's part of its pages' addresses, like radix-ui */
  const variantSlug = (v: DocsFolder, depth = 0): string => {
    for (const c of v.children) if (c.kind === 'page') return c.page.url.split('/').at(-3 - depth) ?? ''
    for (const c of v.children) if (c.kind === 'folder' && variantSlug(c, depth + 1)) return variantSlug(c, depth + 1)
    return ''
  }
  const counterpart = (p: Page, v: DocsFolder) => {
    const slug = slugOf(p)
    const find = (f: DocsFolder): Page | null => {
      for (const c of f.children) {
        const q = c.kind === 'page' ? (slugOf(c.page) === slug ? c.page : null) : find(c)
        if (q) return q
      }
      return null
    }
    return find(v)
  }
  /** The variant shown in a folder: the one holding the page being read, else the first */
  const pickIn = (f: DocsFolder, current: Page | null) => (current && variantOf.get(current)?.parent === f ? variantOf.get(current)!.folder : f.variants![0]!)
  /** A folder's children as listed: its variants fold into the one picked */
  const shown = (f: DocsFolder, current: Page | null): DocsNode[] => {
    if (!f.variants) return f.children
    const pick = pickIn(f, current)
    return f.children.flatMap((c) => (c === f.variants![0] ? pick.children : f.variants!.includes(c as DocsFolder) ? [] : [c]))
  }

  const flat = (f: DocsFolder): Page[] => [...(f.index ? [f.index] : []), ...shown(f, null).flatMap((c) => (c.kind === 'page' ? [c.page] : flat(c)))]
  // A landing page has no previous or next: the logo goes there
  // A home page that is also a folder's own page is listed there, not again on its own
  const homeAlone = !!home && !home.landing && !flat(top).includes(home)
  const order = [...(homeAlone ? [home] : []), ...flat(top)]
  // Every page, with all variants: for the Markdown copies and llms-full.txt
  const every = (f: DocsFolder): Page[] => [...(f.index ? [f.index] : []), ...f.children.flatMap((c) => (c.kind === 'page' ? [c.page] : every(c)))]
  const all = [...(home ? [home] : []), ...(homeUrl ? pages.filter((p) => p.url === '') : []), ...every(top), ...pages.filter((p) => p.unlisted && !p.deck)]
  const firstOf = (f: DocsFolder) => flat(f)[0] ?? null

  const folders = top.children.filter((c): c is DocsFolder => c.kind === 'folder' && firstOf(c) !== null)
  const tabs: DocsTab[] = []
  if (tabsOn && folders.length) {
    const loose = top.children.filter((c) => c.kind === 'page')
    // Pages outside any folder (and the home page) open the first tab. A landing page alone has the logo instead
    if (loose.length || (home && !home.landing)) tabs.push({ label: 'Overview', first: home ?? (loose[0] as { page: Page }).page, folder: null })
    for (const f of folders) tabs.push({ label: f.label, first: firstOf(f)!, folder: f })
  }
  const tabOf = (p: Page): DocsTab | null => {
    if (!tabs.length) return null
    const seg = relFolder(p.folder, published).split('/')[0] ?? ''
    return tabs.find((t) => t.folder?.path === seg) ?? tabs.find((t) => t.folder === null) ?? null
  }

  const contains = (f: DocsFolder, p: Page | null): boolean => !!p && (f.index === p || f.children.some((c) => (c.kind === 'page' ? c.page === p : contains(c, p))))
  // A changelog is one link, lit on its page and on each entry
  const feedLink = (f: DocsFolder, current: Page | null, root: string) =>
    `<li><a href="${root}${f.index!.url || './'}"${contains(f, current) ? ' aria-current="page"' : ''}>${folderName(f, root)}</a></li>`
  // Deeper folders fold: open when they hold the page being read
  const nested = (f: DocsFolder, current: Page | null, root: string): string =>
    `<li><details${contains(f, current) ? ' open' : ''}><summary>${folderName(f, root)}</summary><ul${variantData(f, current)}>${indexLink(f, current, root)}${list(shown(f, current), current, root)}</ul></details></li>`
  const list = (nodes: DocsNode[], current: Page | null, root: string): string =>
    nodes.map((c) => (c.kind === 'page' ? `<li>${link(c.page, current, root)}</li>` : c.feed && c.index ? feedLink(c, current, root) : nested(c, current, root))).join('')
  // A folder's own note under its label reads "Overview" when it has the folder's name
  const indexLink = (f: DocsFolder, current: Page | null, root: string) =>
    f.index ? `<li>${link(f.index, current, root, f.index.title.trim().toLowerCase() === f.label.trim().toLowerCase() ? 'Overview' : (f.index.navLabel ?? f.index.title), false)}</li>` : ''
  // A section: its label folds it. Open as drawn, and side.js shuts the ones the reader shut, unless the page is in it
  const group = (f: DocsFolder, current: Page | null, root: string) =>
    `<details class="nav-group" open><summary class="nav-label">${folderName(f, root)}</summary><ul${variantData(f, current)}>${indexLink(f, current, root)}${list(shown(f, current), current, root)}</ul></details>`
  /** On a list of variant pages: which variant it shows, and each one's pages, so a reader's pick can carry to the links */
  const variantData = (f: DocsFolder, current: Page | null) => {
    if (!f.variants) return ''
    const pick = pickIn(f, current)
    const have = f.variants.map((v) => `${variantSlug(v)}:${every(v).map(slugOf).join(' ')}`).join(';')
    return ` data-variant="${esc(variantSlug(pick))}" data-variants="${esc(have)}"`
  }
  // A folder's top level, in order: runs of pages share a group with no label, a changelog is one link, each folder a group
  const level = (f: DocsFolder, current: Page | null, root: string, withHome: boolean) => {
    // A landing page isn't listed: the logo goes there
    let run = [...(withHome && homeAlone ? [`<li>${link(home, current, root)}</li>`] : []), ...(f.index ? [`<li>${link(f.index, current, root)}</li>`] : [])].join('')
    let out = ''
    const flush = () => {
      if (run) out += `<div class="nav-group"><ul>${run}</ul></div>`
      run = ''
    }
    // Past eight sections the sidebar would run on for screens: each folds, open on the page being read
    const many = shown(f, current).filter((c) => c.kind === 'folder' && !c.feed).length > 8
    for (const c of shown(f, current)) {
      if (c.kind === 'page') run += `<li>${link(c.page, current, root)}</li>`
      else if (c.feed && c.index) run += feedLink(c, current, root)
      else if (many) run += nested(c, current, root)
      else {
        flush()
        out += group(c, current, root)
      }
    }
    flush()
    return out
  }
  const sidebar = (current: Page | null, root: string) => {
    const tab = current ? tabOf(current) : (tabs[0] ?? null)
    if (!tab) return level(top, current, root, true)
    if (!tab.folder) return level({ ...top, children: top.children.filter((c) => c.kind === 'page') }, current, root, true)
    return level(tab.folder, current, root, false)
  }
  // A page left out of the sidebar has no place in it to name, so it shows no trail
  const trail = (p: Page) => (p.unlisted ? [] : relFolder(p.folder, published).split('/').filter(Boolean).map(folderLabel))
  // Pages outside any folder come first, two dozen at most, then each folder. A page's count is 0
  const loose = top.children.flatMap((c) => (c.kind === 'page' && !c.page.unlisted && !c.page.landing && !c.page.deck ? [c.page] : [])).slice(0, 24)
  const card = (p: Page) => ({ label: p.navLabel ?? p.title, first: p, text: p.lead ?? '', count: 0, pages: [] as Page[] })
  // The license and the like go after every section
  const sections = [
    ...loose.filter((p) => !FINE_PRINT.test(p.title)).map(card),
    ...folders.map((f) => ({
      label: f.label,
      first: firstOf(f)!,
      text: f.index?.lead ?? '',
      count: flat(f).length,
      pages: flat(f)
        .filter((p) => !p.unlisted && p !== f.index && (p.navLabel ?? p.title).toLowerCase() !== f.label.toLowerCase())
        .slice(0, 4),
    })),
    ...loose.filter((p) => FINE_PRINT.test(p.title)).map(card),
  ]
  const neighbours = (p: Page) => {
    const v = variantOf.get(p)
    // A variant page moves like its default's counterpart, then stays in its own variant where it can
    const base = v ? (counterpart(p, v.parent.variants![0]!) ?? p) : p
    const i = order.indexOf(base)
    const along = (q: Page | null) => (q && v && variantOf.get(q)?.parent === v.parent ? (counterpart(q, v.folder) ?? q) : q)
    return i < 0 ? { prev: null, next: null } : { prev: along(order[i - 1] ?? null), next: along(order[i + 1] ?? null) }
  }
  const variantTabs = (p: Page, root: string) => {
    const v = variantOf.get(p)
    if (!v) return ''
    const items = v.parent.variants!.map((f) => {
      const q = f === v.folder ? p : counterpart(p, f)
      const key = esc(variantSlug(f))
      if (!q) return `<span class="variant-tab" aria-disabled="true">${esc(f.label)}</span>`
      return `<a class="variant-tab" href="${root}${q.url}" data-variant-pick="${key}"${q === p ? ' aria-current="page"' : ''}>${esc(f.label)}</a>`
    })
    return `<nav class="variant-tabs" aria-label="${esc(v.parent.label)} versions">${items.join('')}</nav>`
  }
  const groups = folders.map((f) => ({ label: f.label, pages: every(f) }))
  return { order, all, tabs, tabOf, sidebar, trail, feeds, sections, groups, neighbours, variantTabs }
}
