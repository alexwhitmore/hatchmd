import { headingId } from '@hatch/markdown'
import { esc, type Heading } from '@hatch/text'
import { darkCss, MODE_BUTTON } from './mode.ts'
import { LANG_MARK } from './i18n.ts'
import { TOC_JS } from './tocScript.ts'
import type { Page } from './templates.ts'

/*
 * The docs layout: a header with the logo, tabs and links, a sidebar of
 * groups, the page with its title, description and actions, and "On this page"
 * that follows the reader. Built on the same tokens as the app, so every theme
 * and the site's accent carry through.
 */

/** Icons drawn for the site: 16px, line style, currentColor */
const ICON = {
  search: '<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14"/>',
  menu: '<path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"/>',
  panel: '<rect x="2" y="2.5" width="12" height="11" rx="1.75"/><path d="M6 2.5v11"/>',
  left: '<path d="M12.5 8h-9M7.5 4l-4 4 4 4"/>',
  right: '<path d="M3.5 8h9M8.5 4l4 4-4 4"/>',
  copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 3.5v-.25A.75.75 0 0 0 9.75 2.5h-6.5a.75.75 0 0 0-.75.75v6.5c0 .41.34.75.75.75h.25"/>',
  down: '<path d="m4.5 6.5 3.5 3.5 3.5-3.5"/>',
  file: '<path d="M9 2.5H4.75a.75.75 0 0 0-.75.75v9.5c0 .41.34.75.75.75h6.5a.75.75 0 0 0 .75-.75V5.5z"/><path d="M9 2.5v3h3"/>',
  github:
    '<path d="M8 1.5a6.5 6.5 0 0 0-2.06 12.67c.33.06.44-.14.44-.31v-1.1c-1.8.39-2.18-.87-2.18-.87-.3-.75-.72-.95-.72-.95-.59-.4.04-.39.04-.39.65.05 1 .67 1 .67.58.99 1.52.7 1.89.54.06-.42.23-.7.41-.86-1.44-.17-2.95-.72-2.95-3.2 0-.71.25-1.29.67-1.74-.07-.17-.29-.83.06-1.72 0 0 .55-.18 1.79.66a6.2 6.2 0 0 1 3.26 0c1.24-.84 1.79-.66 1.79-.66.35.9.13 1.55.06 1.72.42.45.67 1.03.67 1.74 0 2.49-1.52 3.03-2.96 3.19.23.2.44.6.44 1.2v1.79c0 .17.11.38.45.31A6.5 6.5 0 0 0 8 1.5z" fill="currentColor" stroke="none"/>',
  open: '<path d="M9.5 2.5h4v4M13.5 2.5 8 8M11.5 9.5v3.25a.75.75 0 0 1-.75.75h-7.5a.75.75 0 0 1-.75-.75v-7.5a.75.75 0 0 1 .75-.75H6.5"/>',
}
const icon = (name: keyof typeof ICON, cls = 'i') => `<svg class="${cls}" viewBox="0 0 16 16" aria-hidden="true">${ICON[name]}</svg>`

/** A callout's icon, as a mask, so the title's own color draws it */
const mask = (paths: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'>${paths}</svg>`).replace(/'/g, '%27')}")`
const CALLOUT_ICONS = {
  info: mask('<circle cx="8" cy="8" r="6"/><path d="M8 7.5v3.5M8 5h.01"/>'),
  warning: mask('<path d="M7.13 2.5a1 1 0 0 1 1.74 0l5.5 9.5a1 1 0 0 1-.87 1.5H2.5a1 1 0 0 1-.87-1.5z"/><path d="M8 6.5v3M8 11.5h.01"/>'),
  danger: mask('<path d="M5.5 2h5L14 5.5v5L10.5 14h-5L2 10.5v-5z"/><path d="M8 5v3.5M8 11h.01"/>'),
  tip: mask('<path d="M6 12h4M6.5 14h3M8 2a4 4 0 0 0-2.4 7.2c.5.4.9 1 .9 1.6v.2h3v-.2c0-.6.4-1.2.9-1.6A4 4 0 0 0 8 2z"/>'),
  success: mask('<path d="m3.5 8.5 3 3 6-7"/>'),
  question: mask('<circle cx="8" cy="8" r="6"/><path d="M6.25 6.25a1.75 1.75 0 1 1 2.5 1.6c-.45.2-.75.65-.75 1.15v.25M8 11.25h.01"/>'),
  quote: mask('<path d="M3 7.5h3.5v4H3zM3 7.5C3 5 4.5 4 6 3.5M9.5 7.5H13v4H9.5zM9.5 7.5C9.5 5 11 4 12.5 3.5"/>'),
  chevron: mask('<path d="m6 4 4 4-4 4"/>'),
}

const TERMINAL = mask('<rect x="1.5" y="2.5" width="13" height="11" rx="2"/><path d="m4.5 6 2 2-2 2M8.5 10h3"/>')

export interface DocsShell {
  tabs: { label: string; url: string; current: boolean }[]
  links: { label: string; url: string; primary?: boolean }[]
  logo: { light: string; dark?: string } | null
}

const ext = (u: string) => /^[a-z][\w+.-]*:/i.test(u)

const githubLink = (d: DocsShell) => d.links.find((l) => l.url.startsWith('https://github.com/') && !l.primary)
/** The sections (tabs) and plain links, for the header and the phone menu */
function siteLinks(d: DocsShell, root: string, header = false): string[] {
  // In the header, GitHub is its mark at the end instead
  const gh = header ? githubLink(d) : undefined
  const href = (u: string) => (ext(u) ? u : root + u.replace(/^\//, ''))
  return [
    ...d.tabs.map((t) => `<a href="${esc(root + t.url)}"${t.current ? ' aria-current="true"' : ''}>${esc(t.label)}</a>`),
    ...d.links.filter((l) => !l.primary && l !== gh).map((l) => `<a href="${esc(href(l.url))}"${ext(l.url) ? ' rel="noopener"' : ''}>${esc(l.label)}</a>`),
  ]
}

/** The phone menu's first group: what the header shows on wide screens */
export function docsMenuLinks(d: DocsShell, root: string): string {
  const links = siteLinks(d, root)
  return links.length ? `<div class="nav-group nav-site"><ul>${links.map((a) => `<li>${a}</li>`).join('')}</ul></div>` : ''
}

/** The header: logo or title, tabs, links and search */
export function docsHeader(site: { title: string; languages?: string[] }, d: DocsShell, root: string, search: boolean, menu = false, side = false): string {
  const brand = d.logo
    ? `<img class="logo${d.logo.dark ? ' logo-light' : ''}" src="${esc(root + d.logo.light)}" alt="${esc(site.title)}">${d.logo.dark ? `<img class="logo logo-dark" src="${esc(root + d.logo.dark)}" alt="${esc(site.title)}">` : ''}`
    : esc(site.title)
  const href = (u: string) => (ext(u) ? u : root + u.replace(/^\//, ''))
  const out = (u: string) => (ext(u) ? ' rel="noopener"' : '')
  // Sections and plain links sit by the name, as on shadcn/ui and Vercel. A GitHub link shows as its mark, a primary link is the button at the end
  const github = githubLink(d)
  const navLinks = siteLinks(d, root, true)
  const nav = navLinks.length ? `<nav class="top-nav" aria-label="Site">${navLinks.join('')}</nav>` : ''
  const primary = d.links
    .filter((l) => l.primary)
    .map((l) => `<a class="btn primary" href="${esc(href(l.url))}"${out(l.url)}>${esc(l.label)}</a>`)
    .join('')
  const gh = github ? `<a class="top-icon" href="${esc(github.url)}" rel="noopener" aria-label="${esc(github.label)}">${icon('github')}</a>` : ''
  return `<header class="top docs-top">
  ${menu ? `<button type="button" class="menu-open" popovertarget="docs-menu" aria-label="Pages">${icon('menu')}</button>` : ''}${side ? `<button type="button" class="side-toggle" data-side-toggle aria-controls="docs-side" aria-expanded="true" aria-label="Hide sidebar" aria-keyshortcuts="Meta+B Control+B">${icon('panel')}</button>` : ''}<a class="brand" href="${root || './'}">${brand}</a>${nav}
  <div class="top-end">${search ? `<button class="search-open search-field" type="button" aria-haspopup="dialog" data-root="${root}">${icon('search')}<span>Search</span><kbd aria-hidden="true"><span class="k-mac">⌘K</span><span class="k-ctrl">Ctrl K</span></kbd></button>` : ''}${gh}${site.languages && site.languages.length > 1 ? LANG_MARK : ''}${MODE_BUTTON}${primary}</div>
</header>`
}

/** A docs page: title with its actions, the description, the text, and the pages either side */
/** A page's description under its title: `code` in it shows as code, the way the original site wrote it */
const leadHtml = (lead: string) => esc(lead).replace(/`([^`]+)`/g, '<code>$1</code>')

export function docsArticle(
  p: Page,
  o: { root: string; prev: Page | null; next: Page | null; lead: string; actions: string; variants?: string; steps?: string; pager?: string; outline?: boolean; crumbs?: string[]; foot?: string },
): string {
  const html = p.html.replace(/^<h1 id="[^"]*">(?:<a class="anchor"[^>]*>#<\/a>)?[\s\S]*?<\/h1>\n?/, '')
  const side = (q: Page | null, cls: 'prev' | 'next', label: string) =>
    q
      ? `<a class="${cls}" href="${o.root}${q.url || './'}"><small>${cls === 'prev' ? icon('left') : ''}${label}${cls === 'next' ? icon('right') : ''}</small><span>${esc(q.title)}</span></a>`
      : '<span></span>'
  const pager = o.pager ?? (o.prev || o.next ? `<nav class="pager" aria-label="More pages">${side(o.prev, 'prev', 'Previous')}${side(o.next, 'next', 'Next')}</nav>` : '')
  // Arrows by the title too, as in shadcn/ui: the next page without scrolling down
  const step = (q: Page | null, dir: 'left' | 'right', label: string) =>
    q ? `<a class="btn page-step" href="${o.root}${q.url || './'}" aria-label="${label}: ${esc(q.title)}">${icon(dir)}</a>` : `<span class="btn page-step" aria-hidden="true">${icon(dir)}</span>`
  const steps = o.steps ?? (o.prev || o.next ? `<nav class="page-steps" aria-label="Previous and next">${step(o.prev, 'left', 'Previous')}${step(o.next, 'right', 'Next')}</nav>` : '')
  const tools = o.actions + steps
  return `<article class="note doc">
<header class="doc-head">${o.crumbs?.length ? `<nav class="doc-crumbs" aria-label="Breadcrumb"><ol>${o.crumbs.map((c) => `<li>${esc(c)}</li>`).join('')}</ol></nav>` : ''}<div class="doc-title"><h1>${esc(p.title)}</h1>${tools ? `<div class="doc-tools">${tools}</div>` : ''}</div>${o.lead ? `<p class="doc-lead">${leadHtml(o.lead)}</p>` : ''}${o.variants ?? ''}${o.outline ? outline(p.headings) : ''}</header>
${apiSplit(p, html)}
${o.foot ?? ''}${pager}
</article>`
}

/** An API page's examples and responses sit beside its fields on a wide screen, as on Mintlify and Fumadocs */
function apiSplit(p: Page, html: string): string {
  const at = p.method ? html.search(/<h2 id="example-request"/) : -1
  if (at < 0) return `<div class="prose">\n${html}\n</div>`
  return `<div class="api-split"><div class="prose">\n${html.slice(0, at)}\n</div><aside class="prose api-side" aria-label="Examples">\n${html.slice(at)}\n</aside></div>`
}

export type Section = { label: string; first: Page; text: string; count: number; pages?: Page[] }

/** What a landing's built-in parts are drawn from */
export type HomeOptions = { root: string; sections: Section[]; search?: boolean; look?: 'index' | 'cards' }

/**
 * A docs home's parts, each drawn on its own so a site can leave one out, put them in another order or draw its
 * own in its place (docsLanding.ts): the hero (the name, what it is, the ways in and a search field), the page's
 * own text, every section (an index with its first pages, so a reader is one click from most of the docs, or a
 * card each), and where an AI tool reads the whole site
 */
export function homeParts(p: Pick<Page, 'title' | 'html' | 'lead' | 'landing' | 'cover'>, o: HomeOptions): Record<'hero' | 'text' | 'sections' | 'ai', string> {
  const html = p.html.replace(/^<h1 id="[^"]*">(?:<a class="anchor"[^>]*>#<\/a>)?[\s\S]*?<\/h1>\n?/, '')
  const actions = (p.landing ?? []).map((a, i) => `<a class="btn${i === 0 ? ' primary' : ''}" href="${esc(a.url)}"${ext(a.url) ? ' rel="noopener"' : ''}>${esc(a.label)}</a>`).join('')
  const search = o.search
    ? `<button class="search-open docs-hero-search" type="button" aria-haspopup="dialog" data-root="${o.root}">${icon('search')}<span>Search the docs</span><kbd aria-hidden="true"><span class="k-mac">⌘K</span><span class="k-ctrl">Ctrl K</span></kbd></button>`
    : ''
  // A description that opens with the name says the rest: "Vue.js - The Progressive JavaScript Framework" under Vue.js
  const rest = p.lead?.startsWith(p.title) ? /^\s*[-–—|:·]\s*(.+)$/.exec(p.lead.slice(p.title.length))?.[1] : undefined
  const lead = p.lead === p.title ? '' : (rest ?? p.lead ?? '')
  const href = (q: Page) => `${o.root}${q.url || './'}`
  // The first way in already leads to its page, so that page isn't in the index too
  const shown = o.sections.filter((s) => s.count || !p.landing?.[0] || href(s.first) !== p.landing[0].url)
  const index = shown
    .map((s) => {
      const pages = (s.pages ?? []).map((q) => `<li><a href="${href(q)}">${esc(q.navLabel ?? q.title)}</a></li>`).join('')
      const more = s.count > (s.pages?.length ?? 0) + 1 ? `<a class="docs-index-more" href="${href(s.first)}">All ${s.count} pages${icon('right')}</a>` : ''
      return `<li><h2><a href="${href(s.first)}">${esc(s.label)}</a></h2>${s.text ? `<p>${leadHtml(s.text)}</p>` : ''}${pages ? `<ul>${pages}</ul>` : ''}${more}</li>`
    })
    .join('')
  const sections = o.look === 'cards' ? sectionCards(shown, o.root) : index ? `<nav class="docs-index" aria-label="Sections"><ul>${index}</ul></nav>` : ''
  return {
    hero: `<section class="docs-hero">${p.cover ? `<img class="docs-hero-art" src="${esc(o.root + p.cover)}" alt="" fetchpriority="high">` : ''}<h1>${esc(p.title)}</h1>${lead ? `<p>${leadHtml(lead)}</p>` : ''}${actions || search ? `<div class="docs-hero-actions">${actions}${search}</div>` : ''}</section>`,
    text: html.trim() ? `<div class="prose">${html}</div>` : '',
    sections,
    ai: `<p class="docs-ai">Using an AI tool? Give it <a href="${o.root}llms.txt">llms.txt</a>, the whole site in <a href="${o.root}llms-full.txt">one file</a>, or add .md to any page's address for its Markdown.</p>`,
  }
}

/** A card for each section: its name and what it holds */
const sectionCards = (sections: Section[], root: string) => {
  const cards = sections
    .map(
      (s) =>
        `<li><a class="hb-card" href="${root}${s.first.url || './'}"><span class="hb-card-title">${esc(s.label)}</span>${s.text ? `<span class="hb-card-text">${esc(s.text)}</span>` : ''}</a></li>`,
    )
    .join('')
  return cards ? `<ul class="hb-cards docs-sections" style="--hb-cols:${Math.min(3, sections.length)}">${cards}</ul>` : ''
}

/** The page for an address that isn't on the site: what happened, the way home, search in the header, and every section */
export function docsNotFound(sections: Section[]): string {
  return `<div class="docs-home not-found">
<section class="docs-hero"><p class="nf-code">404</p><h1>This page isn’t here</h1><p>It may have moved, or the link has a typo. Search from the top of the page, or start from one of these.</p><div class="docs-hero-actions"><a class="btn primary" href="./">Go home</a></div></section>
${sectionCards(sections, '')}
</div>`
}

const rootOf = (url: string) => '../'.repeat(url.split('/').filter(Boolean).length)

/**
 * A changelog's page: its own text, then every entry newest first, each titled
 * with a link to its own page. The entries' headings step down a level and
 * lose their ids, so only the entry titles go in On this page
 */
export function feedPage(page: Page, entries: Page[]): { html: string; headings: Heading[] } {
  const headings = [...page.headings]
  const taken = new Set(headings.map((h) => h.id))
  const here = rootOf(page.url)
  const parts = entries.map((e) => {
    const base = headingId(e.title) || 'entry'
    let id = base
    for (let i = 1; taken.has(id); i++) id = `${base}-${i}`
    taken.add(id)
    headings.push({ level: 2, text: e.title, id })
    // Addresses in the entry start from its own folder: move them to this page's
    const from = rootOf(e.url)
    const body = e.html
      .replace(/^<h1[\s\S]*?<\/h1>\n?/, '')
      .replace(/<a class="anchor"[^>]*>#<\/a>/g, '')
      .replace(/<(\/?)h([1-6])\b([^>]*)>/g, (_, close: string, n: string, a: string) => `<${close}h${Math.min(6, Number(n) + 1)}${close ? '' : a.replace(/\s+id="[^"]*"/g, '')}>`)
      .replace(new RegExp(`((?:src|href|poster)=")${from.replace(/\./g, '\\.')}`, 'g'), `$1${here}`)
    const date = e.date
      ? `<p class="feed-date"><time datetime="${esc(e.date)}">${esc(new Date(`${e.date.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }))}</time></p>`
      : ''
    return `<section class="feed-entry"><h2 id="${id}"><a href="${here}${e.url}">${esc(e.title)}</a></h2>${date}${body}</section>`
  })
  return { html: `${page.html}\n<div class="feed">${parts.join('\n')}</div>`, headings }
}

/** Copy the page as Markdown, or open it in an AI chat. The menu is a popover: Escape and a click outside close it */
export function pageActions(md: string): string {
  return `<div class="page-actions" data-md="${esc(md)}"><button type="button" class="btn page-copy" data-copy-page>${icon('copy')}<span>Copy page</span></button><button type="button" class="btn page-more" popovertarget="page-menu" aria-label="More ways to use this page">${icon('down')}</button><div id="page-menu" class="page-menu" popover><a href="${esc(md)}">${icon('file')}View as Markdown</a><a data-ai="https://claude.ai/new?q=" hidden rel="noopener" target="_blank">${icon('open')}Open in Claude</a><a data-ai="https://chatgpt.com/?q=" hidden rel="noopener" target="_blank">${icon('open')}Open in ChatGPT</a></div><span class="hb-sr" aria-live="polite"></span></div>`
}

type TocHeading = { level: number; id: string; text: string }

/**
 * The headings "On this page" lists, the same at every scroll position. A section with more than six
 * subheadings (a page listing 14 blocks) lists only its own heading, so the list stays short and never moves
 */
export function tocItems(headings: TocHeading[]): TocHeading[] {
  const out: TocHeading[] = []
  let run: TocHeading[] = []
  const flush = () => {
    if (run.length <= 6) out.push(...run)
    run = []
  }
  for (const h of headings.filter((x) => x.level >= 2 && x.level <= 3)) {
    if (h.level === 3) run.push(h)
    else {
      flush()
      out.push(h)
    }
  }
  flush()
  return out
}

/** "On this page" under the title, folded, for screens too narrow for the side column */
function outline(headings: TocHeading[]): string {
  const toc = tocItems(headings)
  if (toc.length < 2) return ''
  return `<details class="doc-outline"><summary>On this page${icon('down')}</summary><ul>${toc.map((h) => `<li class="l${h.level}"><a href="#${h.id}">${esc(h.text)}</a></li>`).join('')}</ul></details>`
}

/** "On this page", with a marker that follows the section being read */
export function docsToc(headings: TocHeading[]): string {
  const toc = tocItems(headings)
  if (toc.length < 2) return '<div class="toc"></div>'
  return `<nav class="toc" aria-label="On this page"><p>On this page</p><ul>${toc.map((h) => `<li class="l${h.level}"><a href="#${h.id}">${esc(h.text)}</a></li>`).join('')}</ul></nav>`
}

/** Accent color tokens for a site that sets one */
export function accentCss(hex: string | undefined): string {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return ''
  const tokens = (c: string) =>
    `--h-accent:${c};--h-accent-soft:color-mix(in srgb,${c} 12%,transparent);--h-accent-text:color-mix(in srgb,${c} 82%,var(--h-text));--h-link:color-mix(in srgb,${c} 86%,var(--h-text));--h-accent-border:color-mix(in srgb,${c} 45%,transparent);--h-focus:${c};--doc-link-line:${c};--doc-mark:var(--h-accent-text);--doc-mark-soft:var(--h-accent-soft)`
  // A color that disappears on one background (near black on dark, near white on light) is lifted or deepened there
  const l = luminance(hex)
  const light = l > 0.7 ? `color-mix(in oklab,${hex} 45%,black)` : hex
  const dark = l < 0.12 ? `color-mix(in oklab,${hex} 25%,white)` : hex
  // Dark mode always gets its own copy: the theme's dark tokens would otherwise put its own accent back
  return `:root{${tokens(light)}}\n${darkCss([[':root', tokens(dark)]])}`
}

/** Relative luminance of a #rrggbb color, 0 to 1 */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

/*
 * "On this page" (TOC_JS, the same heading tracking as the app), the sidebar scrolled to the page you're on, and ⌘K for search. No dependencies.
 */
export const DOCS_JS = `${TOC_JS}
(function(){
var acts=document.querySelector('.page-actions');
if(acts){var md=new URL(acts.getAttribute('data-md'),location.href).href;var say=acts.querySelector('[aria-live]');var copyBtn=acts.querySelector('[data-copy-page]');var label=copyBtn.querySelector('span');
[].forEach.call(acts.querySelectorAll('[data-ai]'),function(a){a.href=a.getAttribute('data-ai')+encodeURIComponent('Read '+md+' so I can ask questions about it.');a.hidden=false});
var done=function(ok){label.textContent=ok?'Copied':'Copy page';say.textContent=ok?'Page copied as Markdown':'Couldn\u2019t copy the page';if(ok)setTimeout(function(){label.textContent='Copy page'},2000)};
var text=function(){return fetch(md).then(function(r){if(!r.ok)throw new Error();return r.text()})};
copyBtn.addEventListener('click',function(){var c=navigator.clipboard;if(c&&c.write&&window.ClipboardItem){c.write([new ClipboardItem({'text/plain':text().then(function(t){return new Blob([t],{type:'text/plain'})})})]).then(function(){done(true)},function(){text().then(function(t){return c.writeText(t)}).then(function(){done(true)},function(){done(false)})})}else if(c){text().then(function(t){return c.writeText(t)}).then(function(){done(true)},function(){done(false)})}else done(false)});
var menu=acts.querySelector('.page-menu'),more=acts.querySelector('.page-more');
/* Menu keys as in common menu kits: opened with a click, nothing is highlighted and the first ArrowDown picks the first item (ArrowUp the last). Opened from the keyboard, the first item starts highlighted. Home, End, typing a letter, and Escape back to the button */
if(menu&&menu.showPopover){var byKey=true;more.addEventListener('pointerdown',function(){byKey=false});more.addEventListener('keydown',function(){byKey=true});menu.tabIndex=-1;
var items=function(){return [].slice.call(menu.querySelectorAll('a:not([hidden])'))};
menu.addEventListener('toggle',function(e){if(e.newState!=='open'){byKey=true;return}var r=more.getBoundingClientRect();menu.style.top=(r.bottom+6)+'px';menu.style.left=Math.max(8,r.right-menu.offsetWidth)+'px';var f=items()[0];if(byKey&&f)f.focus();else menu.focus()});
menu.addEventListener('keydown',function(e){var a=items(),n=a.length,i=a.indexOf(document.activeElement),k=e.key,to=-1;if(!n)return;
if(k==='ArrowDown')to=i<0?0:(i+1)%n;else if(k==='ArrowUp')to=i<0?n-1:(i-1+n)%n;else if(k==='Home')to=0;else if(k==='End')to=n-1;
else if(k==='Escape'){e.preventDefault();menu.hidePopover();more.focus();return}
else if(k.length===1&&k!==' '&&!e.metaKey&&!e.ctrlKey&&!e.altKey){var q=k.toLowerCase();for(var j=1;j<=n;j++){var c=a[(i+j+n)%n];if(c.textContent.trim().toLowerCase().indexOf(q)===0){to=a.indexOf(c);break}}}
if(to>=0){e.preventDefault();a[to].focus()}});
menu.addEventListener('click',function(e){if(e.target.closest('a'))menu.hidePopover()})}else if(more)more.hidden=true}

var tn=document.querySelector('.top-nav');if(tn){var tc=tn.querySelector('[aria-current]');if(tc&&tn.scrollWidth>tn.clientWidth)tn.scrollLeft=Math.max(0,tc.offsetLeft-tn.clientWidth/2);var tm=function(){tn.toggleAttribute('data-more-start',tn.scrollLeft>1);tn.toggleAttribute('data-more-end',tn.scrollLeft+tn.clientWidth<tn.scrollWidth-1)};tm();tn.addEventListener('scroll',tm,{passive:true});addEventListener('resize',tm)}
var VK='hatch-variant',pick=null;try{pick=localStorage.getItem(VK)}catch(e){}
document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('[data-variant-pick]');if(a)try{localStorage.setItem(VK,a.getAttribute('data-variant-pick'))}catch(x){}});
if(pick)[].forEach.call(document.querySelectorAll('[data-variants]'),function(ul){var cur=ul.getAttribute('data-variant');if(cur===pick||ul.querySelector('[aria-current=page]'))return;var have=Object.create(null);ul.getAttribute('data-variants').split(';').forEach(function(x){var i=x.indexOf(':');have[x.slice(0,i)]=' '+x.slice(i+1)+' '});if(!have[pick])return;
[].forEach.call(ul.querySelectorAll('a'),function(a){var h=a.getAttribute('href'),m=/([^/]+)\\/$/.exec(h);if(m&&h.indexOf('/'+cur+'/')>=0&&have[pick].indexOf(' '+m[1]+' ')>=0)a.setAttribute('href',h.replace('/'+cur+'/','/'+pick+'/'))})});
})();`

/**
 * The sidebar's scroll and open groups, put back before the page first paints.
 * Loaded without defer right after the sidebar, so moving between pages never shows it
 * at the top and then jumping (a deferred script runs after the first paint)
 */
export const DOCS_SIDE_JS = `(function(){
var cur=document.querySelector('.sidebar [aria-current=page]');var bar=document.querySelector('.sidebar');
/* The sidebar keeps its scroll and the groups you opened from page to page, then makes sure the page you're on shows */
var ss=null;try{ss=window.sessionStorage}catch(e){}
if(bar&&ss){try{var keep=JSON.parse(ss.getItem('hb-side')||'{}');[].forEach.call(bar.querySelectorAll('details:not(.nav-group)'),function(d,i){if((keep.open||[]).indexOf(i)>=0)d.open=true});if(keep.at===bar.querySelectorAll('a').length&&keep.top)bar.scrollTop=keep.top}catch(e){}
addEventListener('pagehide',function(){try{ss.setItem('hb-side',JSON.stringify({top:bar.scrollTop,at:bar.querySelectorAll('a').length,open:[].map.call(bar.querySelectorAll('details:not(.nav-group)'),function(d,i){return d.open?i:-1}).filter(function(i){return i>=0})}))}catch(e){}})}
/* Sections the reader shut stay shut on every page and visit, except the one holding this page */
var ls=null;try{ls=window.localStorage}catch(e){}
if(bar&&ls){var shut=[];try{shut=JSON.parse(ls.getItem('hb-side-shut')||'[]')}catch(e){}
[].forEach.call(bar.querySelectorAll('details.nav-group'),function(d){var name=d.querySelector('summary').textContent;if(shut.indexOf(name)>=0&&!d.querySelector('[aria-current=page]'))d.open=false;d.addEventListener('toggle',function(){var i=shut.indexOf(name);if(d.open&&i>=0)shut.splice(i,1);else if(!d.open&&i<0)shut.push(name);try{ls.setItem('hb-side-shut',JSON.stringify(shut))}catch(e){}})})}
/* The sidebar hides with the button by the name or ⌘B (Ctrl+B), and stays hidden until shown again. mode.js set it before the page drew */
var tg=document.querySelector('[data-side-toggle]'),root=document.documentElement;
var showSide=function(){var hid=root.getAttribute('data-side')==='hidden';if(tg){tg.setAttribute('aria-expanded',hid?'false':'true');tg.setAttribute('aria-label',hid?'Show sidebar':'Hide sidebar')}};
var flip=function(){var hid=root.getAttribute('data-side')!=='hidden';if(hid)root.setAttribute('data-side','hidden');else root.removeAttribute('data-side');try{if(hid)ls.setItem('hb-side-hidden','1');else ls.removeItem('hb-side-hidden')}catch(e){}showSide()};
if(tg&&bar){showSide();tg.addEventListener('click',flip);document.addEventListener('keydown',function(e){if(e.key!=='b'&&e.key!=='B')return;if(!(e.metaKey||e.ctrlKey)||e.altKey||e.shiftKey)return;var t=e.target;if(t&&(t.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))return;if(matchMedia('(max-width:760px)').matches)return;e.preventDefault();flip()})}
if(cur&&bar){var r=cur.getBoundingClientRect(),b=bar.getBoundingClientRect();if(r.bottom>b.bottom-40||r.top<b.top)bar.scrollTop+=r.top-b.top-b.height/3}
})();`

export const DOCS_CSS = `
/* Docs: header with tabs, sidebar groups, the page, and On this page */
.kind-docs{--doc-top:57px;--doc-side:256px;--doc-toc:224px;--doc-col:720px}
.kind-docs .docs-top{height:56px;gap:16px;padding:0 20px 0 24px;border-bottom:0;box-shadow:inset 0 -1px 0 var(--h-border)}
.kind-docs .brand{display:inline-flex;align-items:center;flex:none;min-width:0;max-width:240px;height:32px;font-size:var(--h-text-md);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.kind-docs .logo{display:block;height:24px;width:auto;max-width:200px;object-fit:contain}
.kind-docs .logo-dark{display:none}
${darkCss([
  ['.kind-docs .logo-light', 'display:none'],
  ['.kind-docs .logo-dark', 'display:block'],
])}
.search-field{flex:0 1 240px;justify-content:flex-start;gap:8px;height:34px;margin:0 4px 0 0;padding:0 6px 0 10px;background:var(--h-bg-subtle);box-shadow:inset 0 0 0 1px var(--h-border);color:var(--h-text-faint);font-size:var(--h-text-base)}
@media (hover:hover) and (pointer:fine){.search-field:hover{background:var(--h-bg-subtle);box-shadow:inset 0 0 0 1px var(--h-border-strong);color:var(--h-text-muted)}}
.search-field:focus-visible{box-shadow:inset 0 0 0 1px var(--h-border-strong),var(--site-focus-ring)}
.search-field span{flex:1;text-align:left}
.k-ctrl,:root[data-keys=ctrl] .k-mac{display:none}:root[data-keys=ctrl] .k-ctrl{display:inline}
.search-field kbd{display:inline-grid;place-items:center;height:22px;min-width:30px;padding:0 6px;border-radius:var(--h-radius-xs);background:var(--h-bg);box-shadow:inset 0 0 0 1px var(--h-border);font:var(--h-weight-medium) var(--h-text-xs)/1 var(--h-font-ui);color:var(--h-text-muted)}
.i{flex:none;width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
/* The search, links and buttons keep their room; the sections give way and scroll */
.top-end{display:flex;align-items:center;justify-content:flex-end;gap:4px;flex:1 0 auto;min-width:0;margin-left:auto}
/* Sections that don't fit scroll, and fade at the side that has more */
.top-nav[data-more-end]{mask-image:linear-gradient(90deg,#000 calc(100% - 40px),transparent)}
.top-nav[data-more-start]{mask-image:linear-gradient(90deg,transparent,#000 40px)}
.top-nav[data-more-start][data-more-end]{mask-image:linear-gradient(90deg,transparent,#000 40px,#000 calc(100% - 40px),transparent)}
.top-end .btn{height:30px;margin-left:6px}
.top-nav{display:flex;align-items:center;gap:2px;min-width:0;margin-right:12px;overflow-x:auto;scrollbar-width:none}
.top-nav a{display:inline-flex;align-items:center;flex:none;height:var(--h-control);padding:0 10px;border-radius:var(--h-radius-sm);color:var(--h-text-muted);text-decoration:none;font-size:var(--h-text-base);font-weight:var(--h-weight-medium);white-space:nowrap}
.top-nav a[aria-current]{color:var(--h-text)}
.top-icon{display:inline-grid;place-items:center;flex:none;width:var(--h-control);height:var(--h-control);border-radius:var(--h-radius-sm);color:var(--h-text-muted)}
@media (hover:hover) and (pointer:fine){.top-nav a:hover,.top-icon:hover{background:color-mix(in srgb,var(--h-text) 6%,transparent);color:var(--h-text)}}
.sidebar .nav-site{display:none}
.kind-docs .frame{max-width:1440px;padding:0 24px 0 0;gap:0;grid-template-columns:var(--doc-side) minmax(0,1fr) var(--doc-toc)}
.kind-docs main{width:100%;max-width:calc(var(--doc-col) + 96px);margin:0 auto;padding:40px 48px 80px}
.kind-docs .sidebar{top:var(--doc-top);max-height:calc(100dvh - var(--doc-top));padding:20px 16px 40px 20px;scrollbar-width:thin;scrollbar-color:var(--h-border) transparent}
.nav-group+.nav-group{margin-top:24px}
.kind-docs :is(.sidebar,.sidebar-list) .nav-label{margin:0 0 4px;padding:0 10px;font-size:var(--h-text-sm);font-weight:var(--h-weight-medium);color:var(--h-text-faint)}
.kind-docs :is(.sidebar,.sidebar-list) a{min-height:28px;padding:4px 10px;overflow-wrap:anywhere;font-size:var(--h-text-ui);font-weight:var(--h-weight-medium);line-height:1.45;transition:background var(--h-dur-1) var(--h-ease),color var(--h-dur-1) var(--h-ease)}
.kind-docs :is(.sidebar,.sidebar-list) a[aria-current=page]{background:var(--doc-mark-soft,color-mix(in srgb,var(--h-text) 7%,transparent));color:var(--doc-mark,var(--h-text))}
.kind-docs :is(.sidebar,.sidebar-list) details>summary{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:28px;padding:4px 10px;border-radius:var(--h-radius-sm);color:var(--h-text-muted);font-size:var(--h-text-ui);font-weight:var(--h-weight-medium);line-height:1.45;cursor:pointer;list-style:none;user-select:none}
.kind-docs :is(.sidebar,.sidebar-list) details>summary::-webkit-details-marker{display:none}
/* On a phone the examples follow the fields, spaced like any section */
.api-split>.api-side>h2:first-child{margin-top:2.2em}
/* An API page: on a wide screen its examples and responses stay in view beside the fields, where On this page would be */
@media (min-width:1280px){.kind-docs .frame:has(.api-split){grid-template-columns:var(--doc-side) minmax(0,1fr)}.kind-docs .frame:has(.api-split) .toc{display:none}.kind-docs main:has(.api-split){max-width:calc(var(--doc-col) + 520px)}
.api-split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,420px);gap:40px;align-items:start}
.api-side{position:sticky;top:calc(var(--doc-top) + 24px);max-height:calc(100dvh - var(--doc-top) - 48px);overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}
.api-split>.api-side>h2:first-child{margin-top:0}}
/* An API page's fields read as rows: the name, its type quieter, then what it is. Fields inside a field step in */
.kind-docs .api-split>.prose ul:not([class]){padding-left:0;list-style:none}
.kind-docs .api-split>.prose ul:not([class])>li{margin:0;padding:10px 0;border-top:1px solid var(--h-border);font-size:var(--h-text-sm)}
.api-split>.prose ul>li:last-child{border-bottom:1px solid var(--h-border)}
/* Nested fields fold under a quiet toggle, closed at first, as Stripe, Scalar and Mintlify show them. Open, the toggle
   heads a light box that holds the child fields as rows, so depth reads as a box, not stacked rules */
.kind-docs .api-split>.prose ul ul:not([class]){margin:0;padding:0 12px}
.kind-docs .api-split>.prose ul ul:not([class])>li{padding:8px 0}.api-split>.prose ul ul>li:last-child{border-bottom:0}
.api-fields{width:fit-content;margin:8px 0 0;border:1px solid var(--h-border);border-radius:var(--h-radius);transition:background var(--h-dur-1) var(--h-ease)}
.api-fields[open]{width:auto}
.kind-docs .api-split>.prose .api-fields>ul>li:first-child{border-top:0}
.api-fields>summary{display:flex;align-items:center;gap:6px;padding:4px 10px 4px 8px;color:var(--h-text-muted);font-size:var(--h-text-ui);list-style:none;cursor:pointer;user-select:none;border-radius:inherit;transition:color var(--h-dur-1) var(--h-ease)}
.api-fields[open]>summary{border-bottom:1px solid var(--h-border);border-radius:var(--h-radius) var(--h-radius) 0 0}
.api-fields>summary::-webkit-details-marker{display:none}
.api-fields>summary::before{content:'';flex:none;width:12px;height:12px;background:currentColor;-webkit-mask:${CALLOUT_ICONS.chevron} center/12px no-repeat;mask:${CALLOUT_ICONS.chevron} center/12px no-repeat;transition:transform var(--h-dur-1) var(--h-ease)}
.api-fields[open]>summary::before{transform:rotate(90deg)}
.api-fields:not([open]) .api-hide,.api-fields[open]>summary>.api-show{display:none}
@media (hover:hover){.api-fields>summary:hover{color:var(--h-text)}.api-fields:not([open]):hover{background:var(--h-bg-subtle)}}
.api-fields>summary:focus-visible{outline:none;box-shadow:var(--site-focus-ring)}
.api-split>.prose :is(li>strong,li>p>strong):first-child{font-family:var(--h-font-mono);font-size:var(--h-text-sm)}
.api-split>.prose :is(li>strong,li>p>strong):first-child+code{margin-left:6px;border:0;box-shadow:none;background:none;padding:0;color:var(--h-text-muted);font-size:var(--h-text-xs)}
/* The base URL the samples use: one quiet field above them, and the spec's servers as choices when it lists several */
.kind-docs .api-base.site-form{display:grid;gap:8px;max-width:none;margin:0 0 16px;padding:0;border:0;background:none;box-shadow:none}
.api-base-label{display:grid;gap:4px;margin:0;font-size:var(--h-text-ui);color:var(--h-text-muted)}
.kind-docs .api-base.site-form input{font-family:var(--h-font-mono);font-size:var(--h-text-sm)}
.api-base-servers{display:flex;flex-wrap:wrap;gap:6px}
.api-base-servers button{height:26px;padding:0 10px;border:1px solid var(--h-border);border-radius:var(--h-radius-sm);background:none;color:var(--h-text-muted);font:inherit;font-size:var(--h-text-ui);cursor:pointer}
.api-base-servers button[aria-pressed=true]{border-color:var(--h-border-strong);background:var(--h-bg-subtle);color:var(--h-text)}
/* Try it: a closed row above the examples, opening into the request's fields and the answer */
.api-try{margin:0 0 24px;border:1px solid var(--h-border);border-radius:var(--h-radius-lg);background:var(--h-bg)}
.api-try>summary{display:flex;align-items:center;justify-content:space-between;min-height:40px;padding:0 14px;font-weight:var(--h-weight-medium);cursor:pointer;list-style:none;border-radius:inherit}
.api-try>summary::-webkit-details-marker{display:none}
.api-try>summary::after{content:'';width:5px;height:5px;border-right:1.5px solid var(--h-text-faint);border-bottom:1.5px solid var(--h-text-faint);transform:rotate(45deg);transition:transform var(--h-dur-2) var(--h-ease)}
.api-try[open]>summary::after{transform:rotate(225deg)}
.api-try>summary:focus-visible{outline:none;box-shadow:var(--site-focus-ring)}
.api-try-body{padding:0 14px 14px}
.kind-docs .api-try-body .site-form{display:grid;gap:12px;max-width:none;margin:0;padding:0;border:0;background:none;box-shadow:none}
.api-split>.api-side>.api-try+h2{margin-top:0}
.api-try-row{display:grid;gap:4px}.api-try-row label{font:var(--h-weight-medium) var(--h-text-sm)/1.4 var(--h-font-mono)}
.api-try-body textarea{font-family:var(--h-font-mono);font-size:var(--h-text-sm)}
.kind-docs .prose .api-try-hint{margin:0;color:var(--h-text-muted);font-size:var(--h-text-xs);overflow-wrap:anywhere}
.api-try-body .btn{justify-self:start}
.api-try-out{margin-top:12px;font-size:var(--h-text-sm)}.api-try-out:empty{display:none}
.kind-docs .prose .api-try-status{margin:0 0 8px;font-family:var(--h-font-mono)}.api-try-status.ok{color:var(--h-success)}.api-try-status.bad{color:var(--h-danger)}
.api-try-out pre{max-height:360px;margin:0;overflow:auto}
/* An API page's method beside its name, colored by what it does */
.kind-docs :is(.sidebar,.sidebar-list) a:has(.api-method){display:flex;align-items:center;gap:8px}
/* Sidebar icons (an icon property): only on entries that set one */
.kind-docs :is(.sidebar,.sidebar-list) :is(a:has(>.nav-i),.nav-t){display:flex;align-items:center;gap:8px;min-width:0}
.kind-docs :is(.sidebar,.sidebar-list) .nav-i{flex:none;width:16px;height:16px}
.kind-docs :is(.sidebar,.sidebar-list) img.nav-i{object-fit:contain}
.kind-docs :is(.sidebar,.sidebar-list) .nav-emoji{font-size:12px;line-height:16px;text-align:center}
/* In a list where some entries have an icon, the rest keep its room, so the names line up */
.kind-docs :is(.sidebar,.sidebar-list) ul:has(>li>a>.nav-i,>li>details>summary>.nav-t)>li>:is(a:not(:has(>.nav-i)),details>summary:not(:has(>.nav-t))){display:flex;align-items:center;gap:8px}
.kind-docs :is(.sidebar,.sidebar-list) ul:has(>li>a>.nav-i,>li>details>summary>.nav-t)>li>a:not(:has(>.nav-i))::before,.kind-docs :is(.sidebar,.sidebar-list) ul:has(>li>a>.nav-i,>li>details>summary>.nav-t)>li>details>summary:not(:has(>.nav-t))::before{content:'';flex:none;width:16px}
.kind-docs :is(.sidebar,.sidebar-list) ul:has(>li>a>.nav-i,>li>details>summary>.nav-t)>li>details>summary:not(:has(>.nav-t)){justify-content:flex-start}
.kind-docs :is(.sidebar,.sidebar-list) ul:has(>li>a>.nav-i,>li>details>summary>.nav-t)>li>details>summary:not(:has(>.nav-t))::after{margin-left:auto}
/* An endpoint in the sidebar: its method in a fixed column on the left, then its name on one line, as Scalar and Mintlify list them */
.kind-docs :is(.sidebar,.sidebar-list) a:has(.api-method)>.api-method{order:-1;width:3.2em;text-align:left}
.kind-docs :is(.sidebar,.sidebar-list) a:has(.api-method)>span:not(.api-method){min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.api-method{flex:none;font:var(--h-weight-medium) var(--h-text-xs)/1.4 var(--h-font-mono);letter-spacing:0;color:var(--h-text-muted)}
.hb-endpoint{display:flex;align-items:center;gap:10px;margin:16px 0;padding:8px 12px;border:1px solid var(--h-border);border-radius:var(--h-radius-lg);background:var(--h-code-bg);overflow-x:auto}
.hb-endpoint .api-method{font-size:var(--h-text-sm);font-weight:var(--h-weight-medium)}
.kind-docs .prose p.hb-endpoint>code{padding:0;border:0;box-shadow:none;background:none;font-size:var(--h-text-sm);white-space:nowrap}
.api-method.m-get{color:var(--h-success)}.api-method.m-post{color:var(--h-info)}.api-method:is(.m-put,.m-patch){color:var(--h-warning)}.api-method.m-delete{color:var(--h-danger)}
.kind-docs :is(.sidebar,.sidebar-list) details>summary::after{content:'';flex:none;width:5px;height:5px;margin-right:3px;border-right:1.5px solid var(--h-text-faint);border-bottom:1.5px solid var(--h-text-faint);transform:rotate(-45deg);transition:transform var(--h-dur-2) var(--h-ease)}
.kind-docs :is(.sidebar,.sidebar-list) details[open]>summary::after{transform:rotate(45deg)}
@media (hover:hover) and (pointer:fine){.kind-docs :is(.sidebar,.sidebar-list) details>summary:hover{background:color-mix(in srgb,var(--h-text) 6%,transparent);color:var(--h-text)}}
.kind-docs :is(.sidebar,.sidebar-list) details>summary:focus-visible{outline:2px solid var(--h-focus);outline-offset:-2px}
.kind-docs :is(.sidebar,.sidebar-list) details>ul{margin:2px 0 4px 16px;padding-left:8px;box-shadow:inset 1px 0 0 var(--h-border)}
/* A section's label folds it: the label's own look, with a chevron that shows on hover and while shut */
.kind-docs :is(.sidebar,.sidebar-list) details.nav-group>summary.nav-label{min-height:24px;margin:0 0 4px;padding:2px 10px;color:var(--h-text-faint);font-size:var(--h-text-sm)}
.kind-docs :is(.sidebar,.sidebar-list) details.nav-group>summary.nav-label::after{opacity:0;transition:opacity var(--h-dur-1) var(--h-ease),transform var(--h-dur-2) var(--h-ease)}
.kind-docs :is(.sidebar,.sidebar-list) details.nav-group:not([open])>summary.nav-label::after,.kind-docs :is(.sidebar,.sidebar-list) details.nav-group>summary.nav-label:is(:hover,:focus-visible)::after{opacity:1}
.kind-docs :is(.sidebar,.sidebar-list) details.nav-group>ul{margin:0;padding:0;box-shadow:none}
.kind-docs :is(.sidebar,.sidebar-list) details.nav-group:not([open])+.nav-group{margin-top:8px}
/* The button by the name hides the sidebar, and the page takes its room. Phones use the menu instead */
.side-toggle{display:inline-grid;place-items:center;flex:none;width:var(--h-control);height:var(--h-control);margin-left:-6px;padding:0;border:0;border-radius:var(--h-radius-sm);background:none;color:var(--h-text-muted);cursor:pointer}
@media (hover:hover) and (pointer:fine){.side-toggle:hover{background:color-mix(in srgb,var(--h-text) 6%,transparent);color:var(--h-text)}}
.side-toggle:focus-visible{outline:none;box-shadow:var(--site-focus-ring)}
@media (min-width:761px){:root[data-side=hidden] .kind-docs{--doc-side:0px}:root[data-side=hidden] .kind-docs .sidebar{visibility:hidden;width:0;padding:0;overflow:hidden}:root[data-side=hidden] .kind-docs .frame{padding-left:24px}}
@media (max-width:760px){.side-toggle{display:none}}
.kind-docs .toc{top:var(--doc-top);max-height:calc(100dvh - var(--doc-top));overflow:auto;padding:44px 0 40px 8px;scrollbar-width:none}
/* On this page: a quiet list on a rail, and a mark on the rail by the section being read */
.kind-docs .toc p{margin:0 0 8px;color:var(--h-text-faint);font-size:var(--h-text-sm);font-weight:var(--h-weight-medium)}
.kind-docs .toc ul{position:relative;border:0}
.kind-docs .toc ul::before{content:'';position:absolute;left:0;top:3px;bottom:3px;width:1px;background:var(--h-border)}
.kind-docs .toc li a{position:relative;display:block;padding:3px 0 3px 12px;color:var(--h-text-muted);font-size:var(--h-text-ui);line-height:1.45}
.kind-docs .toc li.l3 a{padding-left:24px}
.kind-docs .toc[data-more-end]{mask-image:linear-gradient(#000 calc(100% - 48px),transparent)}
.kind-docs .toc[data-more-start]{mask-image:linear-gradient(transparent,#000 48px)}
.kind-docs .toc[data-more-start][data-more-end]{mask-image:linear-gradient(transparent,#000 48px,#000 calc(100% - 48px),transparent)}
.kind-docs .toc li.l4 a{padding-left:36px}
.kind-docs .toc li a[aria-current]{color:var(--h-text)}
.kind-docs .toc li a[aria-current]::before{content:'';position:absolute;left:-1px;top:3px;bottom:3px;width:3px;border-radius:1.5px;background:var(--doc-mark,var(--h-text))}
@media (hover:hover) and (pointer:fine){.kind-docs .toc li a:hover{color:var(--h-text)}}

/* Copy page, and the menu beside it */
.doc-tools{display:flex;align-items:center;gap:8px;flex:none;margin-top:6px}
.page-actions{display:flex;flex:none}
.page-steps{display:flex;gap:4px}
.page-step{width:30px;height:30px;padding:0;color:var(--h-text-muted)}
.page-step .i{width:14px;height:14px}
span.page-step{opacity:.45;box-shadow:none}
@media (hover:hover) and (pointer:fine){a.page-step:hover{color:var(--h-text)}}
.page-actions .btn{height:30px;font-size:var(--h-text-ui);gap:6px;color:var(--h-text-muted)}
.page-actions .btn .i{width:14px;height:14px}
.page-copy{border-radius:var(--h-radius-sm) 0 0 var(--h-radius-sm)}
.page-more{width:30px;padding:0;border-radius:0 var(--h-radius-sm) var(--h-radius-sm) 0;margin-left:1px}
@media (hover:hover) and (pointer:fine){.page-actions .btn:hover{color:var(--h-text)}}
.page-menu{position:fixed;inset:auto;margin:0;min-width:200px;padding:4px;border:0;border-radius:var(--h-radius-lg);background:var(--h-surface-elevated);color:var(--h-text);box-shadow:var(--h-shadow-md),0 0 0 1px var(--h-border)}
.page-menu:popover-open{display:grid;gap:2px}
.page-menu a{display:flex;align-items:center;gap:8px;height:32px;padding:0 10px;border-radius:var(--h-radius-sm);color:var(--h-text);text-decoration:none;font-size:var(--h-text-base)}
.page-menu a .i{color:var(--h-text-muted)}
@media (hover:hover) and (pointer:fine){.page-menu a:hover{background:var(--h-surface-hover)}}
.page-menu:focus{outline:none}
.page-menu a:focus{outline:none;background:var(--h-surface-hover)}

/* The page */
.doc-head{margin-bottom:32px}
.doc-title{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
.doc-title>:first-child{min-width:0;overflow-wrap:anywhere}
.kind-docs .doc-head h1{margin:0;font-size:clamp(28px,4vw,34px);line-height:1.2;letter-spacing:-.025em;font-weight:var(--h-weight-medium);text-wrap:balance}
.not-found .nf-code{margin:0 0 8px;color:var(--h-text-faint);font:var(--h-weight-medium) var(--h-text-base)/1 var(--h-font-mono)}
.doc-lead{margin:10px 0 0;color:var(--h-text-muted);font-size:18px;line-height:1.55;text-wrap:pretty}
:is(.doc-lead,.docs-hero p) code{padding:.1em .35em;border-radius:var(--h-radius-sm);background:var(--h-code-bg);box-shadow:inset 0 0 0 1px var(--h-border);color:var(--h-text);font:.86em ui-monospace,"SF Mono",Menlo,monospace}
.variant-tabs{display:flex;flex-wrap:wrap;gap:4px 20px;margin-top:20px}
.variant-tab{position:relative;padding:6px 0;color:var(--h-text-muted);font-size:var(--h-text-base);font-weight:var(--h-weight-medium);text-decoration:none}
.variant-tab[aria-current]{color:var(--h-text)}
.variant-tab[aria-current]::after{content:'';position:absolute;inset:auto 0 0;height:2px;border-radius:1px;background:var(--h-text)}
.variant-tab[aria-disabled]{color:var(--h-text-faint);cursor:not-allowed}
@media (hover:hover) and (pointer:fine){a.variant-tab:hover{color:var(--h-text)}}
.kind-docs .prose{font-family:var(--text-font);font-size:16px;line-height:1.75;color:color-mix(in srgb,var(--h-text) 86%,var(--h-bg))}
.kind-docs .prose :is(h2,h3,h4,strong,th){color:var(--h-text)}
.kind-docs .prose h2{font-size:22px;font-weight:var(--h-weight-medium);letter-spacing:-.015em;margin:2.2em 0 .6em}
.kind-docs .prose h3{font-size:18px;font-weight:var(--h-weight-medium);margin:1.8em 0 .5em}
.kind-docs .prose h4{font-weight:var(--h-weight-medium)}
.kind-docs .prose>:first-child{margin-top:0}
.kind-docs .prose :is(h2,h3,h4) .anchor{left:-1.1em;transition:opacity var(--h-dur-1) var(--h-ease)}
/* Links are underlined in the site's own color, or a quiet grey when it has none */
.kind-docs .prose a{color:var(--h-text);font-weight:var(--h-weight-medium);text-decoration-color:var(--doc-link-line,color-mix(in srgb,var(--h-text) 32%,transparent));text-decoration-thickness:1px;text-underline-offset:4px}
@media (hover:hover) and (pointer:fine){.kind-docs .prose a:hover{text-decoration-color:var(--doc-link-line,var(--h-text-muted));text-decoration-thickness:2px}}
.kind-docs .prose a.hb-card,.kind-docs .prose a.hb-button{font-weight:inherit}
.kind-docs .prose :not(pre)>code{padding:.15em .4em;border-radius:var(--h-radius-sm);background:var(--h-code-bg);box-shadow:inset 0 0 0 1px var(--h-border);color:var(--h-text);font-size:.86em}
.kind-docs .prose pre{border-radius:var(--h-radius-xl);font-size:13.5px;line-height:1.7;padding:16px 18px;--code-pad:18px}
.kind-docs .prose figure.code{border-radius:var(--h-radius-xl)}
.kind-docs .prose figure.code pre{border-radius:0}
@media (hover:none){.kind-docs .prose div.hb-pre{border-radius:var(--h-radius-xl)}}
.kind-docs .prose img{border-radius:var(--h-radius-xl)}
.kind-docs .prose :is(ul,ol):not([class]){padding-left:1.4em}
.kind-docs .prose :is(ul,ol):not([class])>li{margin:.4em 0;padding-left:.2em}
.kind-docs .prose .table{border:1px solid var(--h-border);border-radius:var(--h-radius-xl)}
.kind-docs .prose .table table{font-size:14.5px}
.kind-docs .prose .table :is(th,td){border-width:0 0 1px;padding:10px 14px}
.kind-docs .prose .table table>:first-child>tr:first-child>*{border-top-width:0}
.kind-docs .prose .table tr:last-child td{border-bottom:0}
.kind-docs .prose .table th{background:var(--h-bg-subtle)}
/* Row lines only: the first column stays put when a wide table scrolls, but looks like every other column */
.kind-docs .prose .table tr>:first-child{box-shadow:none}
.kind-docs .prose .table tr>th:first-child{background:var(--h-bg-subtle)}
/* Code in a cell stays whole (no break inside claude-agent-acp); a wide table scrolls instead */
.kind-docs .prose .table td code{white-space:nowrap}
/* On a phone a two-column table (a name and what it does) stacks each row, the name over its text. Wider tables keep
   room for a few words a column and scroll, rather than squeezing a column to a word a line */
@media (max-width:640px){.kind-docs .prose .table td{min-width:9em}.kind-docs .prose .table:has(tr>:nth-child(2):last-child):not(:has(tr>:nth-child(3))) :is(table,tbody,tr,td){display:block;min-width:0}.kind-docs .prose .table:has(tr>:nth-child(2):last-child):not(:has(tr>:nth-child(3))) thead{display:none}.kind-docs .prose .table:has(tr>:nth-child(2):last-child):not(:has(tr>:nth-child(3))) td{border:0;padding:0 14px}.kind-docs .prose .table:has(tr>:nth-child(2):last-child):not(:has(tr>:nth-child(3))) td:first-child{padding-top:12px}.kind-docs .prose .table:has(tr>:nth-child(2):last-child):not(:has(tr>:nth-child(3))) td:last-child{padding-bottom:12px}.kind-docs .prose .table:has(tr>:nth-child(2):last-child):not(:has(tr>:nth-child(3))) tr+tr{border-top:1px solid var(--h-border)}}
.kind-docs .callout{display:block;padding:14px 16px 14px 44px;position:relative;border-radius:var(--h-radius-xl);font-size:15px;line-height:1.65}
.kind-docs .callout :is(.callout-title,summary){margin:0 0 4px;font-size:15px}
.kind-docs .callout :is(.callout-title,summary)::before{content:'';position:absolute;left:16px;top:17px;width:16px;height:16px;background:currentColor;-webkit-mask:var(--callout-icon) center/16px no-repeat;mask:var(--callout-icon) center/16px no-repeat}
/* A callout with no title of its own shows its icon beside the text, as Mintlify and Fumadocs do. Screen readers still hear its type */
.kind-docs .callout .callout-title-auto{height:0;margin:0;font-size:0;line-height:0}
.kind-docs .callout{--callout-icon:${CALLOUT_ICONS.info}}
.kind-docs :is(.callout-warning,.callout-caution,.callout-attention){--callout-icon:${CALLOUT_ICONS.warning}}
.kind-docs :is(.callout-danger,.callout-error,.callout-bug,.callout-failure,.callout-fail,.callout-missing){--callout-icon:${CALLOUT_ICONS.danger}}
.kind-docs :is(.callout-tip,.callout-hint,.callout-important){--callout-icon:${CALLOUT_ICONS.tip}}
.kind-docs :is(.callout-success,.callout-check,.callout-done){--callout-icon:${CALLOUT_ICONS.success}}
.kind-docs :is(.callout-question,.callout-help,.callout-faq){--callout-icon:${CALLOUT_ICONS.question}}
.kind-docs .callout-quote{--callout-icon:${CALLOUT_ICONS.quote}}
.kind-docs details.callout>summary{cursor:pointer;list-style:none}
.kind-docs details.callout>summary::-webkit-details-marker{display:none}
.kind-docs details.callout:not([open])>summary{margin:0}
/* A folding question (an accordion on Mintlify, Fumadocs, shadcn) is a plain bordered row with a chevron, not a colored note */
/* A folded faq or details callout is quiet: a chevron and its title, open on a click */
.kind-docs details.callout:is(.callout-faq,.callout-details){--callout-icon:${CALLOUT_ICONS.chevron};padding:0 16px 0 44px;background:none;border-color:var(--h-border)}
.kind-docs details.callout:is(.callout-faq,.callout-details)>summary{margin:0 -16px 0 -44px;padding:12px 16px 12px 44px;color:var(--h-text)}
.kind-docs details.callout:is(.callout-faq,.callout-details)>summary::before{top:15px;color:var(--h-text-muted);transition:transform var(--h-dur-1) var(--h-ease)}
.kind-docs details.callout:is(.callout-faq,.callout-details)[open]>summary::before{transform:rotate(90deg)}
.kind-docs details.callout:is(.callout-faq,.callout-details)[open]{padding-bottom:14px}
.kind-docs details.callout:is(.callout-faq,.callout-details)+details.callout:is(.callout-faq,.callout-details){margin-top:-0.6em}
.kind-docs .hb-steps{margin:1.6em 0}
.kind-docs .hb-step-title{color:var(--h-text);font-size:16px}
.kind-docs .hb-codegroup{border-radius:var(--h-radius-xl)}
.kind-docs [data-hb-sync=pm] .hb-tablist{align-items:center;padding-left:12px}
.kind-docs [data-hb-sync=pm] .hb-tablist::before{content:'';flex:none;width:14px;height:14px;margin-right:4px;background:var(--h-text-faint);-webkit-mask:${TERMINAL} center/14px no-repeat;mask:${TERMINAL} center/14px no-repeat}

/* Calmer code: the theme's colors, drawn toward the text so a long sample reads quietly */
.kind-docs .prose .tok-keyword{color:color-mix(in oklab,var(--h-syntax-keyword) 55%,var(--h-text))}
.kind-docs .prose .tok-function{color:color-mix(in oklab,var(--h-syntax-function) 55%,var(--h-text))}
.kind-docs .prose .tok-type{color:color-mix(in oklab,var(--h-syntax-type) 55%,var(--h-text))}
.kind-docs .prose .tok-string{color:color-mix(in oklab,var(--h-syntax-string) 70%,var(--h-text))}
.kind-docs .prose .tok-number{color:color-mix(in oklab,var(--h-syntax-number) 70%,var(--h-text))}
.kind-docs .prose .tok-property{color:color-mix(in oklab,var(--h-syntax-property) 45%,var(--h-text))}
.kind-docs .hb-cards{margin:1.4em 0}
.kind-docs .hb-card{padding:18px 44px 18px 20px}
.kind-docs .hb-card-title{font-size:15px}
.kind-docs .hb-card-text{font-size:14px}
.kind-docs .pager{margin-top:64px;padding-top:0}
/* A landing page: no sidebar, a big title, ways in, then the sections */
.kind-docs .frame:has(.docs-home){grid-template-columns:minmax(0,1fr);padding:0 24px}
.kind-docs main:has(.docs-home){max-width:none;width:100%;padding:96px 0 96px}
.docs-home{max-width:var(--home-w,1080px);margin:0 auto}
/* A blank landing is its note's blocks at the landing's width. An HTML landing brings its own spacing */
.kind-docs main:has(.docs-home.is-blank){padding:64px 0}
.kind-docs main:has(.docs-home.is-html){padding:0}
/* Paint containment: nothing in the landing's own HTML can sit over the header, footer or Report link */
.docs-home.is-html{contain:paint}
.docs-home.is-blank>.prose{max-width:none;margin:0}
.docs-hero{display:flex;flex-direction:column;align-items:flex-start;margin:0 0 56px;padding-bottom:56px;box-shadow:inset 0 -1px 0 var(--h-border)}
.kind-docs .docs-hero h1{margin:0;font-size:clamp(34px,5vw,52px);line-height:1.05;letter-spacing:-.035em;font-weight:var(--h-weight-medium);text-wrap:balance}
.docs-hero p{max-width:640px;margin:16px 0 0;color:var(--h-text-muted);font-size:clamp(17px,2vw,19px);line-height:1.55;text-wrap:pretty}
.docs-hero-art{display:block;height:clamp(120px,22vw,200px);width:auto;max-width:100%;object-fit:contain;margin:0 0 28px}
.docs-hero-actions{display:flex;flex-wrap:wrap;align-self:stretch;gap:10px;margin-top:32px}
.docs-hero-search{flex:0 1 320px;justify-content:flex-start;gap:8px;height:36px;padding:0 6px 0 12px;background:var(--h-bg-subtle);box-shadow:inset 0 0 0 1px var(--h-border);color:var(--h-text-faint);font-weight:var(--h-weight-regular)}
@media (hover:hover) and (pointer:fine){.docs-hero-search:hover{background:var(--h-bg-subtle);box-shadow:inset 0 0 0 1px var(--h-border-strong);color:var(--h-text-muted)}}
.docs-hero-search span{flex:1;text-align:left}
.docs-hero-search kbd{display:inline-grid;place-items:center;height:22px;min-width:30px;padding:0 6px;border-radius:var(--h-radius-xs);background:var(--h-bg);box-shadow:inset 0 0 0 1px var(--h-border);font:var(--h-weight-medium) var(--h-text-xs)/1 var(--h-font-ui);color:var(--h-text-muted)}
/* Every section with its first pages: one click from most of the docs */
.docs-index>ul{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:48px 40px;margin:0;padding:0;list-style:none}
.docs-index li{margin:0}
.kind-docs .docs-index h2{margin:0 0 6px;font-size:var(--h-text-md);font-weight:var(--h-weight-medium);letter-spacing:-.01em}
.docs-index h2 a{color:var(--h-text);text-decoration:none}
.docs-index>ul>li>p{display:-webkit-box;margin:0 0 10px;overflow:hidden;color:var(--h-text-muted);font-size:var(--h-text-ui);line-height:1.5;-webkit-box-orient:vertical;-webkit-line-clamp:2}
.docs-index li ul{margin:0;padding:0;list-style:none}
.docs-index li li a{display:block;padding:3px 0;color:var(--h-text-muted);font-size:var(--h-text-ui);text-decoration:none}
.docs-index-more{display:inline-flex;align-items:center;gap:4px;margin-top:6px;color:var(--h-text-faint);font-size:var(--h-text-ui);text-decoration:none}
.docs-index-more .i{width:14px;height:14px}
@media (hover:hover) and (pointer:fine){.docs-index h2 a:hover{text-decoration:underline;text-decoration-color:var(--h-border-strong);text-underline-offset:3px}.docs-index li li a:hover,.docs-index-more:hover{color:var(--h-text)}}
.docs-ai{margin:72px 0 0;padding-top:20px;box-shadow:inset 0 1px 0 var(--h-border);color:var(--h-text-faint);font-size:var(--h-text-ui)}
.docs-ai a{color:var(--h-text-muted)}
@media (max-width:1000px){.docs-index>ul{grid-template-columns:repeat(2,minmax(0,1fr))}}
/* On a phone every section's pages made a list longer than the rest of the page: it's a map of the sections
   instead, two to a row, each opening its first page. Only where the header's Pages menu has every page */
@media (max-width:560px){.docs-index>ul{grid-template-columns:minmax(0,1fr);gap:36px}.docs-hero-search{flex:1 1 100%}body:has(.menu-open) .docs-index>ul{grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 16px}body:has(.menu-open) .docs-index>ul>li>p,body:has(.menu-open) .docs-index li ul,body:has(.menu-open) .docs-index li .docs-index-more{display:none}.kind-docs:has(.menu-open) .docs-index h2{margin:0}body:has(.menu-open) .docs-index h2 a{display:flex;align-items:center;min-height:44px;text-decoration:underline;text-decoration-color:var(--h-border-strong);text-underline-offset:4px}}
@media (pointer:coarse){.docs-index li li a,.docs-index-more{display:flex;align-items:center;min-height:44px;padding:0}.docs-hero-search,.docs-hero-actions .btn{height:44px}.docs-hero-search kbd{display:none}}
.docs-hero-actions .btn{height:36px;padding:0 16px}
.docs-home>.prose{max-width:var(--doc-col);margin:0 0 56px}
.docs-home[data-align=center] .docs-hero{align-items:center;text-align:center}
.docs-home[data-align=center] .docs-hero p{margin-inline:auto}
.docs-home[data-align=center] .docs-hero-actions{justify-content:center}
.docs-home[data-align=center]>.prose{margin-inline:auto}
.docs-home[data-align=center]>.prose>:is(h2,h3,p){text-align:center;text-wrap:balance}
.docs-home[data-align=center]>.prose>p.images{position:relative;left:50%;width:min(var(--home-w,1080px),calc(100vw - 48px));max-width:none;transform:translateX(-50%)}
.docs-home[data-align=center] .docs-ai{text-align:center}
.kind-docs .docs-sections .hb-card{min-height:112px;padding:20px 44px 20px 20px}
@media (max-width:760px){.kind-docs main:has(.docs-home){padding:56px 0 64px}.docs-hero{margin-bottom:40px}}
.kind-docs .feed-entry+.feed-entry{margin-top:56px;padding-top:40px;border-top:1px solid var(--h-border)}
.kind-docs .prose .feed-entry>h2{margin:0 0 4px}
.kind-docs .prose .feed-entry>h2 a{color:var(--h-text);text-decoration:none;font-weight:inherit}
@media (hover:hover) and (pointer:fine){.kind-docs .prose .feed-entry>h2 a:hover{text-decoration:underline;text-decoration-color:var(--h-border-strong)}}
.kind-docs .feed-date{margin:0 0 16px;color:var(--h-text-muted);font-size:var(--h-text-base)}
.kind-docs .pager a{display:flex;flex-direction:column;gap:4px;padding:14px 16px;border-radius:var(--h-radius-xl);font-size:var(--h-text-md)}
.kind-docs .pager small{display:inline-flex;align-items:center;gap:6px;margin:0}
.kind-docs .pager .next small{justify-content:flex-end}
.kind-docs .foot{max-width:none;padding-inline:24px}
.kind-docs .hero{margin:0 0 32px}
/* Small screens: the pages open from the header, over the page */
.menu-open{display:none;place-items:center;flex:none;width:var(--h-control);height:var(--h-control);margin-left:-6px;padding:0;border:0;border-radius:var(--h-radius-sm);background:none;color:var(--h-text);cursor:pointer}
.docs-menu{position:fixed;inset:var(--doc-top) 0 0;width:auto;height:auto;max-width:none;max-height:none;margin:0;padding:12px 16px 48px;border:0;background:var(--h-bg);color:var(--h-text);overflow:auto;overscroll-behavior:contain;opacity:0;transition:opacity var(--h-dur-2) var(--h-ease),display var(--h-dur-2) allow-discrete,overlay var(--h-dur-2) allow-discrete}
.docs-menu:popover-open{opacity:1}
.docs-menu .sidebar-list{max-height:none;overflow:visible;margin:0;padding:0;border:0}
@starting-style{.docs-menu:popover-open{opacity:0}}
.docs-menu::backdrop{background:transparent}
@media (prefers-reduced-motion:reduce){.docs-menu{transition:none}}

/* Search, grouped by page with the section that matched */
.kind-docs dialog.search{width:min(640px,calc(100vw - 32px));margin-top:12vh}
.kind-docs dialog.search li small b{color:var(--h-text);font-weight:var(--h-weight-medium)}

@media (max-width:1280px){.kind-docs{--doc-side:248px;--doc-toc:200px}.kind-docs main{padding-inline:40px}}
.doc-outline{display:none}
.doc-crumbs ol{display:flex;flex-wrap:wrap;gap:4px 0;margin:0 0 10px;padding:0;list-style:none;font-size:var(--h-text-ui);color:var(--h-text-muted)}
.doc-crumbs li+li::before{content:"/";margin:0 8px;color:var(--h-text-faint)}
.doc-foot{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px 16px;margin-top:40px;font-size:var(--h-text-ui);color:var(--h-text-muted)}
.doc-foot .doc-edit{color:var(--h-text-muted);text-decoration:none}
@media (hover:hover) and (pointer:fine){.doc-foot .doc-edit:hover{color:var(--h-text)}}
@media (max-width:1100px){.kind-docs .frame{grid-template-columns:var(--doc-side) minmax(0,1fr);padding-right:0}.kind-docs .toc{display:none}
.doc-outline{display:block;margin-top:20px;border:1px solid var(--h-border);border-radius:var(--h-radius-lg);font-size:var(--h-text-ui)}
.doc-outline summary{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:44px;padding:0 14px;cursor:pointer;list-style:none;color:var(--h-text-muted);font-weight:var(--h-weight-medium)}
.doc-outline summary::-webkit-details-marker{display:none}
.doc-outline summary .i{transition:transform var(--h-dur-fast) var(--h-ease)}
.doc-outline[open] summary .i{transform:rotate(180deg)}
.doc-outline ul{margin:0;padding:0 14px 12px;list-style:none}
.doc-outline li{margin:0}
.doc-outline li.l3{padding-left:14px}
.doc-outline a{display:block;padding:6px 0;color:var(--h-text-muted);text-decoration:none}
.doc-outline a:hover{color:var(--h-text)}}
@media (max-width:760px){
.kind-docs{--doc-top:57px}
.kind-docs .frame{grid-template-columns:minmax(0,1fr);padding:0 16px}
.kind-docs main{padding:24px 0 64px}
.kind-docs .docs-top{padding:0 12px 0 16px;gap:8px}
.search-field{flex:none;width:var(--h-control);height:var(--h-control);margin:0;padding:0;justify-content:center;background:none;box-shadow:none;color:var(--h-text-muted)}
.search-field span,.search-field kbd{display:none}
.kind-docs .docs-top .top-nav{display:none}
.doc-title{flex-direction:column;gap:12px}
.menu-open{display:inline-grid}
}
/* Phones: the docs header keeps one row and stays put, instead of the general sites' wrap */
@media (max-width:520px){.kind-docs .docs-top{position:sticky;flex-wrap:nowrap;height:56px;min-height:0}.kind-docs .docs-top .brand{flex:0 1 auto}}
/* Touch: every control is a full 44px target */
@media (pointer:coarse){.kind-docs :is(.sidebar,.sidebar-list) :is(a,details>summary,details.nav-group>summary.nav-label){min-height:44px}.kind-docs :is(.top-end .btn,.search-field,.page-actions .btn){height:44px}.kind-docs :is(.page-step,.page-more){width:44px;height:44px}.docs-hero-actions .btn{height:44px}.doc-outline a{display:flex;align-items:center;min-height:44px;padding:0}}
`
