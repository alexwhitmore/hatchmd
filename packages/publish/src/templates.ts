import { seoTags } from './seo.ts'
import { HIGHLIGHT_CSS } from '@hatch/highlight'
import { CONTROLS_CSS, cssVars, FOUNDATION, FOUNDATION_DARK, type Theme, themeToCss } from '@hatch/theme'
import { esc, type Heading } from '@hatch/text'
import { type DocsShell, docsHeader, docsMenuLinks, docsToc } from './docsTheme.ts'
import { darkCss, MODE_BUTTON, MODE_CSS } from './mode.ts'
import { LANG_MARK } from './i18n.ts'
import { ROOT_MARK } from './siteChrome.ts'
import { viewsMark } from './viewCounts.ts'
import type { SiteStyle } from './siteStyle.ts'
import { type Announcement, announcementHtml, type Popup, popupHtml } from './announce.ts'

/** A short, steady name for a string: FNV-1a, in base 36 */
const shortHash = (s: string) => {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(36)
}

/**
 * The folder a tag's page is written to. Servers and static hosts decode an address before they
 * look for its file, so the folder is named with the tag's own letters (日本, not %E6%97%A5%E6%9C%AC),
 * a nested tag (a/b) is a folder inside its parent, and only what can't be in a path changes
 */
export const tagFolder = (tag: string) =>
  tag
    .split('/')
    .map((s) => {
      const safe = s.replace(/[#?%\\:*"<>|\x00-\x1f]/g, '-').replace(/^\.+$/, '-') || '-'
      // A changed name gets a short mark of what it was, so c#, c? and c- stay apart
      return safe === s ? s : `${safe}-${shortHash(s)}`
    })
    .join('/')

/** A tag page's address from the tags folder: its folder, encoded */
export const tagHref = (tag: string) => `${tagFolder(tag).split('/').map(encodeURIComponent).join('/')}/`

export type SiteKind = 'docs' | 'blog' | 'portfolio' | 'careers' | 'roadmap'

export interface Page {
  /** Vault path of the note */
  path: string
  /** Site-relative directory, '' for home, 'projects/cabin/' otherwise */
  url: string
  title: string
  description: string
  date: string | null
  tags: string[]
  folder: string
  cover: string | null
  /** A made link-preview card (socialCards.ts), site-relative, for posts without a cover */
  card?: string
  /** Site-relative address of the first MP4 on the page, for og:video */
  video?: string
  order: number
  /** Sorts like this title among pages without an order: a translation sorts as its original (i18n.ts) */
  sortTitle?: string
  html: string
  headings: Heading[]
  kind: 'page' | 'post' | 'project'
  /** Set on careers sites for job posts */
  job?: import('./careers.ts').Job
  /** A note with `slides: true`: its slides, ready for the page */
  deck?: string
  /** `noindex: true` in the note: search engines are asked to skip it */
  noindex?: boolean
  /** The description written in the note's properties, shown under a docs page's title */
  lead?: string
  /** Docs: `layout: home` makes the page a landing, with these buttons (already addresses from the page) */
  landing?: { label: string; url: string }[]
  /** Docs: `layout: blank` makes a landing that is only the note's own text, laid out by its blocks */
  blank?: boolean
  /** Docs: a blank page's `html` property, an HTML file drawn as the page the way `landing.html` draws the home page */
  htmlFile?: string
  /** Docs: parts of the page this note leaves out, from its `hide` property */
  hide?: string[]
  /** Docs: published and found by search, but not listed in the sidebar or previous and next (`unlisted: true`) */
  unlisted?: boolean
  /** Docs: a shorter name for the sidebar (`sidebar_title`); the page keeps its title */
  navLabel?: string
  /** Docs: an icon before its name in the sidebar (`icon`), and before its folder's name on a folder's own note */
  navIcon?: import('./navIcon.ts').NavIcon
  /** An API reference page's HTTP method, shown as a badge beside its name in the sidebar */
  method?: string
}

export interface Shell {
  site: {
    title: string
    description: string
    author: string
    kind: SiteKind
    nav: { label: string; url: string }[]
    subscribe?: boolean
    url?: string
    /** Languages of a translated site: the header gets a menu to switch (i18n.ts) */
    languages?: string[]
    hosted?: boolean
    /** Pages report a prefetched visit once opened (seen.js): on Hatch's server, or where view counts are shown */
    seen?: boolean
    /** Site-relative addresses of the tab icon and the site's own stylesheet */
    icon?: string
    /** The 180px home screen icon iOS asks for */
    touchIcon?: string
    /** Site-relative address of the link preview picture for pages without their own (the image setting) */
    image?: string
    css?: string
    /** Blogs and portfolios: HTML from the header and footer slot notes, with ROOT_MARK for the way to the site root */
    slots?: { header?: string; footer?: string; post?: string }
    /** Blogs and portfolios: the logo beside the name, and one for dark mode */
    logo?: { light: string; dark?: string }
    footer?: { links: { label: string; url: string }[]; credit: boolean; copyright: boolean }
    /** Blogs and portfolios: the resolved template and style (siteStyle.ts) */
    style?: SiteStyle | null
    /** Site-relative addresses of font files the browser should fetch first */
    fonts?: string[]
    /** The bar across the top and the popup, already checked (announce.ts) */
    announcement?: Announcement & { id: string }
    popup?: Popup & { id: string; delay: number; pages: 'home' | 'all' }
  }
  /** This page's site-relative address ('' for home), or null for pages without one (404) */
  path: string | null
  /** Path from this page back to the site root, like "../../" */
  root: string
  page?: Page
  title: string
  description: string
  body: string
  /** Docs sidebar, already rendered */
  sidebar?: string
  /** On a docs page drawn without a sidebar (a landing), the same pages for the phone menu, so it matches every other page */
  menu?: string
  toc?: Heading[]
  search: boolean
  /** The page is a slide deck: wider, and slides.js steps through it */
  deck?: boolean
  /** Docs sites: tabs, header links and logo */
  docs?: DocsShell
  /** A docs landing can leave the header or the footer off (`landing.header`, `landing.footer`) */
  chrome?: { header: boolean; footer: boolean }
  /** The page's Markdown copy, from this page's root (guide.md), for AI tools that look for it */
  markdown?: string
}

// One formatter, and each date formatted once: a post list on a big blog has thousands
const DATES = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })
const formatted = new Map<string, string>()
const fmtDate = (d: string) => {
  let out = formatted.get(d)
  if (out === undefined) {
    const t = new Date(`${d}T12:00:00Z`)
    out = Number.isNaN(t.getTime()) ? d : DATES.format(t)
    if (formatted.size < 50_000) formatted.set(d, out)
  }
  return out
}

/** The footer's own links: outside ones open as links, site paths from this page's root */
const footLinks = (links: { label: string; url: string }[], r: string) =>
  links.some((l) => l.label && l.url)
    ? `<nav class="foot-links" aria-label="Footer">${links
        .filter((l) => l.label && l.url)
        .map((l) => `<a href="${/^[a-z][\w+.-]*:/i.test(l.url) ? esc(l.url) : r + esc(l.url.replace(/^\//, ''))}"${/^https?:/i.test(l.url) ? ' rel="noopener"' : ''}>${esc(l.label)}</a>`)
        .join('')}</nav>`
    : ''

/** A header link is current on its own page and the pages under it (posts/ on every post); a #link never is */
const navCurrent = (path: string | null, url: string) => path !== null && !!url && !url.includes('#') && !/^[a-z]+:/i.test(url) && (path === url || (url.endsWith('/') && path.startsWith(url)))

/** The popup opens on the home page, or on every page when it says so. Never on the not-found page */
const popupOn = (s: Shell) => !!s.site.popup && s.path !== null && (s.site.popup.pages === 'all' || s.path === '')

export function layout(s: Shell): string {
  const r = s.root
  const toc = s.toc?.filter((h) => h.level >= 2 && h.level <= 3) ?? []
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(s.title === s.site.title ? s.title : `${s.title} · ${s.site.title}`)}</title>
<meta name="description" content="${esc(s.description)}">
${seoTags({ site: s.site, path: s.path, title: s.title, description: s.description, page: s.page, noindex: s.path === null })}
<meta name="color-scheme" content="light dark">
<meta name="generator" content="Hatch">
<link rel="icon" href="${s.site.icon ? `${r}${s.site.icon}` : 'data:,'}">${s.site.touchIcon ? `\n<link rel="apple-touch-icon" href="${r}${s.site.touchIcon}">` : ''}
<meta name="hatch-root" content="${r}">
<script src="${r}mode.js"></script>
${(s.site.fonts ?? []).map((f) => `<link rel="preload" href="${r}${f}" as="font" type="font/${f.split('.').pop() === 'ttf' ? 'ttf' : f.split('.').pop() === 'otf' ? 'otf' : f.split('.').pop()}" crossorigin>\n`).join('')}<link rel="stylesheet" href="${r}site.css">${s.site.css ? `\n<link rel="stylesheet" href="${r}${s.site.css}">` : ''}
${speculationRules()}
${s.markdown ? `<link rel="alternate" type="text/markdown" href="${r}${esc(s.markdown)}">\n` : ''}${s.site.kind === 'blog' ? `<link rel="alternate" type="application/rss+xml" title="${esc(s.site.title)}" href="${r}feed.xml">` : ''}
</head>
<body class="kind-${s.site.kind}${s.site.style && s.path === '' ? ' is-home' : ''}${s.sidebar ? ' has-sidebar' : ''}${s.deck ? ' is-deck' : ''}">
<a class="skip" href="#main">Skip to content</a>
${s.site.announcement ? `${announcementHtml(s.site.announcement, r)}\n` : ''}${
    s.chrome?.header === false
      ? s.search && !s.body.includes('search-open')
        ? `<button class="search-open" type="button" hidden data-root="${r}">Search</button>`
        : ''
      : s.docs
        ? docsHeader(s.site, s.docs, r, s.search, !!s.sidebar || !!s.menu || !!docsMenuLinks(s.docs, r), !!s.sidebar)
        : `<header class="top">
  ${brandHtml(s.site.title, r || './', s.site.style ?? null, s.site.logo, r)}
  ${s.site.slots?.header ? `<div class="top-slot">${s.site.slots.header.replaceAll(ROOT_MARK, r)}</div>` : ''}
  ${s.site.style?.nav === 'hide' ? '' : `<nav aria-label="Site">${s.site.nav.map((n) => `<a href="${r}${n.url}"${navCurrent(s.path, n.url) ? ` aria-current="${s.path === n.url ? 'page' : 'true'}"` : ''}>${esc(n.label)}</a>`).join('')}</nav>`}
  ${s.search ? `<button class="search-open" type="button" aria-haspopup="dialog" data-root="${r}"${s.site.style?.search === 'hide' ? ' hidden' : ''}>Search <kbd>/</kbd></button>` : ''}
  ${s.site.languages && s.site.languages.length > 1 ? LANG_MARK : ''}${s.site.style?.themeToggle === 'hide' ? '' : MODE_BUTTON}
</header>`
  }
<div class="frame">
${s.docs && !s.sidebar && (s.menu || docsMenuLinks(s.docs, r)) ? `<div id="docs-menu" class="docs-menu" popover><nav class="sidebar-list" aria-label="Pages">${docsMenuLinks(s.docs, r)}${s.menu ?? ''}</nav></div>` : ''}
${
  s.sidebar
    ? `<nav class="sidebar" aria-label="Pages"${s.docs ? ' id="docs-side"' : ''}>${s.sidebar}</nav>${s.docs ? `<script src="${r}side.js"></script>` : ''}
${s.docs ? `<div id="docs-menu" class="docs-menu" popover><nav class="sidebar-list" aria-label="Pages">${docsMenuLinks(s.docs, r)}${s.sidebar}</nav></div>` : `<nav class="sidebar-menu" aria-label="Pages"><details><summary>Pages</summary><div class="sidebar-list">${s.sidebar}</div></details></nav>`}`
    : ''
}
<main id="main" tabindex="-1">
${s.body}
</main>
${s.docs && s.sidebar ? docsToc(toc) : toc.length > 1 ? `<nav class="toc" aria-label="On this page"><p>On this page</p><ul>${toc.map((h) => `<li class="l${h.level}"><a href="#${h.id}">${esc(h.text)}</a></li>`).join('')}</ul></nav>` : ''}
</div>
${s.site.subscribe ? subscribeForm(r, s.site.title) : ''}${s.site.slots?.footer ? `<div class="foot-slot">${s.site.slots.footer.replaceAll(ROOT_MARK, r)}</div>` : ''}${s.chrome?.footer === false ? (s.site.hosted ? `<footer class="foot foot-min"><span></span><span><a href="${r}__report" rel="nofollow">Report</a></span></footer>` : '') : `<footer class="foot"><span>${s.site.author && s.site.footer?.copyright !== false ? `© ${esc(s.site.author)}` : ''}</span>${footLinks(s.site.footer?.links ?? [], r)}<span>${s.site.footer?.credit === false ? '' : `Made with <a href="https://github.com/alexwhitmore/hatchmd" rel="noopener">Hatch</a>`}${s.site.hosted ? `${s.site.footer?.credit === false ? '' : ' · '}<a href="${r}__report" rel="nofollow">Report</a>` : ''}</span></footer>`}
${popupOn(s) ? popupHtml(s.site.popup!, r) : ''}${(s.site.announcement && (s.site.announcement.dismissible !== false || s.site.announcement.until)) || popupOn(s) ? `<script src="${r}announce.js" defer></script>` : ''}${s.search ? `<script src="${r}search.js" defer></script>` : ''}${s.docs ? `<script src="${r}docs.js" defer></script>` : ''}${s.deck ? `<script src="${r}slides.js" defer></script>` : ''}${s.body.includes(' data-toc>') ? `<script src="${r}toc.js" defer></script>` : ''}${/data-hb-tabs|data-hb-chart|data-hb-custom|<pre/.test(s.body) ? `<script src="${r}blocks.js" defer></script>` : ''}${s.body.includes('data-hb-video') ? `<script src="${r}video.js" defer></script>` : ''}${/<article class="(?:note|doc)[ "]|<div class="docs-home is-html"/.test(s.body) && s.body.includes('<img') ? `<script src="${r}pictures.js" defer></script>` : ''}${(s.site.hosted || s.site.seen) && s.path !== null ? `<script src="${r}seen.js" defer></script>` : ''}
</body>
</html>
`
}

/**
 * Instant pages: the browser fetches a page once the visitor shows intent,
 * after resting on a link for a moment or on pointer down, so the click
 * lands on a page that's already there. Only this site's own pages, never
 * its __ paths, feeds, raw Markdown, downloads or links that open elsewhere.
 * Browsers without speculation rules ignore it.
 */
export function speculationRules(): string {
  // Site links are relative, so anything with a scheme or // leaves the site
  // Files, not pages: a hover shouldn't download a video or a zip
  const files = ['md', 'xml', 'json', 'txt', 'pdf', 'zip', 'csv', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'mp4', 'webm', 'mov', 'mp3', 'wav', 'ogg', 'm4a']
    .map((x) => `[href$='.${x}' i]`)
    .join(', ')
  const leaves = `[href*=':'], [href^='//'], [href^='#'], [href*='__'], ${files}, [rel~=nofollow], [download], [target]`
  const rules = { prefetch: [{ where: { selector_matches: `a[href]:not(${leaves})` }, eagerness: 'moderate' }] }
  return `<script type="speculationrules">${JSON.stringify(rules)}</script>`
}

/**
 * Hosted sites count visits on the server. A page the browser prefetched
 * opens without asking the server again, so it reports itself, once.
 */
export const SEEN_JS = `(()=>{const n=performance.getEntriesByType('navigation')[0];if(!n||n.deliveryType!=='navigational-prefetch')return;const r=document.querySelector('meta[name=hatch-root]');const base=new URL(r?r.content:'./',location.href).pathname;navigator.sendBeacon(new URL('__seen?p='+encodeURIComponent(decodeURIComponent(location.pathname.slice(base.length))),new URL(base,location.href)).href)})()
`

export function article(
  p: Page,
  opts: {
    showDate: boolean
    tagRoot?: string
    prev?: Page | null
    next?: Page | null
    root: string
    labels?: [prev: string, next: string]
    extras?: import('./blogPosts.ts').PostExtras
    toc?: string
    pager?: string
  },
): string {
  const [prevLabel, nextLabel] = opts.labels ?? ['Previous', 'Next']
  const meta: string[] = []
  if (opts.showDate && p.date) meta.push(`<time datetime="${esc(p.date)}">${esc(fmtDate(p.date))}</time>`)
  if (opts.extras) meta.push(...opts.extras.meta)
  if (opts.tagRoot && p.tags.length) meta.push(p.tags.map((t) => `<a class="tag" href="${opts.root}${opts.tagRoot}${tagHref(t)}">#${esc(t)}</a>`).join(' '))
  // A note usually starts with its own # title; don't show two
  const html = p.html.replace(/^<h1 id="[^"]*">(?:<a class="anchor"[^>]*>#<\/a>)?[\s\S]*?<\/h1>\n?/, '')
  const pager =
    opts.pager ??
    (opts.prev || opts.next
      ? `<nav class="pager" aria-label="More pages">${opts.prev ? `<a class="prev" href="${opts.root}${opts.prev.url}"><small>${prevLabel}</small>${esc(opts.prev.title)}</a>` : '<span></span>'}${opts.next ? `<a class="next" href="${opts.root}${opts.next.url}"><small>${nextLabel}</small>${esc(opts.next.title)}</a>` : ''}</nav>`
      : '')
  return `<article class="note${opts.extras ? ' post' : ''}${opts.toc ? ' has-toc' : ''}">
${opts.extras?.top ?? ''}<header class="note-head">${p.cover ? `<img class="cover" src="${esc(opts.root + p.cover)}" alt="">` : ''}<h1>${esc(p.title)}</h1>${meta.length || opts.extras?.views ? `<p class="meta">${meta.join(' · ')}${opts.extras?.views ?? ''}</p>` : ''}</header>
${opts.toc ?? ''}${opts.extras?.before ?? ''}<div class="prose">
${html}
</div>
${opts.extras?.after ?? ''}${pager}
</article>`
}

/** A list of posts. With `views`, each carries a mark its count fills (viewCounts.ts) */
export function postList(posts: Page[], root: string, variant: SiteStyle['posts'] = 'list', views = false): string {
  if (!posts.length) return '<p class="empty">Nothing here yet.</p>'
  // Table: a column for each of title, tags (when any post has them) and date
  if (variant === 'table') {
    const tags = posts.some((p) => p.tags.length)
    return `<table class="posts-table"><thead><tr><th scope="col">Title</th>${tags ? '<th scope="col">Tags</th>' : ''}<th scope="col">Date</th>${views ? '<th scope="col">Views</th>' : ''}</tr></thead><tbody>${posts
      .map(
        (p) => `<tr><td><a href="${root}${p.url}">${esc(p.title)}</a></td>${tags ? `<td>${esc(p.tags.join(', '))}</td>` : ''}<td>${dateOf(p)}</td>${views ? `<td>${viewsMark(p.url)}</td>` : ''}</tr>`,
      )
      .join('')}</tbody></table>`
  }
  // Years: the year shows once, beside the first post of each year
  const yearOf = (i: number) => (variant === 'years' ? (posts[i]!.date?.slice(0, 4) ?? '') : '')
  return `<ul class="posts${variant === 'list' ? '' : ` ${variant}`}">${posts
    .map(
      (p, i) =>
        `<li>${variant === 'years' ? `<span class="year">${i === 0 || yearOf(i) !== yearOf(i - 1) ? esc(yearOf(i)) : ''}</span>` : ''}<a href="${root}${p.url}">${variant === 'grid' && p.cover ? `<img class="post-cover" src="${esc(root + p.cover)}" alt="" loading="lazy">` : ''}<span class="post-head"><span class="post-title">${esc(p.title)}</span>${views ? `<span class="post-side">${viewsMark(p.url)}${dateOf(p)}</span>` : dateOf(p)}</span>${p.description ? `<span class="post-desc">${esc(p.description)}</span>` : ''}</a></li>`,
    )
    .join('')}</ul>`
}

const dateOf = (p: Page) => (p.date ? `<time datetime="${esc(p.date)}">${esc(fmtDate(p.date))}</time>` : '')

export function cards(items: Page[], root: string): string {
  return `<ul class="cards">${items
    .map(
      (p) =>
        `<li><a href="${root}${p.url}">${p.cover ? `<img src="${esc(root + p.cover)}" alt="" loading="lazy">` : ''}<span class="card-title">${esc(p.title)}</span>${p.description ? `<span class="card-desc">${esc(p.description)}</span>` : ''}</a></li>`,
    )
    .join('')}</ul>`
}

/** The stylesheet: Hatch theme tokens for light and dark, then the layouts. */
export function siteCss(light: Theme, dark: Theme): string {
  const vars = (t: Theme) =>
    Object.entries(themeToCss(t))
      .filter(([k]) => k !== '--h-font-text')
      .map(([k, v]) => `${k}:${v}`)
      .join(';')
  const serif = (t: Theme) => (t.fonts?.text === 'serif' ? 'Charter,"Iowan Old Style",Georgia,serif' : t.fonts?.text === 'mono' ? 'ui-monospace,"SF Mono",Menlo,monospace' : 'inherit')
  const darkOnly = (t: Theme) => (t.appearance === 'dark' ? `;${cssVars(FOUNDATION_DARK)}` : '')
  return `:root{${cssVars(FOUNDATION)};--h-font-ui:"Inter Variable",Inter,system-ui,sans-serif;--h-font-mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace;${vars(light)};--text-font:${serif(light)};color-scheme:light${darkOnly(light)}}
${darkCss([[':root', `${vars(dark)};--text-font:${serif(dark)};color-scheme:dark${darkOnly(dark)}`]])}:root[data-theme=light]{color-scheme:light}
${CONTROLS_CSS}${SITE_CSS}${MODE_CSS}`
}

/** Pages cross-fade as readers move between them, when the site asks for it (transitions, off by default) */
export const PAGE_FADE = '@media (prefers-reduced-motion:no-preference){@view-transition{navigation:auto}}'

/*
 * The site's look, on the same tokens as the app: 32px fields and buttons,
 * 6px control corners, the lit button shadow, the two-shade focus ring and
 * the 400/500 weights for interface text. Content keeps its reading sizes.
 */
const SITE_CSS = `*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;scroll-padding-top:72px;touch-action:manipulation}
body{margin:0;min-height:100vh;min-height:100dvh;display:flex;flex-direction:column;background:var(--h-bg);color:var(--h-text);font:16px/1.65 "Inter Variable",Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
a{color:var(--h-link);text-decoration-color:var(--h-accent-border);text-underline-offset:3px}
@media (hover:hover) and (pointer:fine){a:hover{text-decoration-color:currentColor}}
:root{--site-focus-ring:0 0 0 1px var(--h-bg),0 0 0 3px var(--h-focus)}
:focus-visible{outline:2px solid var(--h-focus);outline-offset:2px;border-radius:var(--h-radius-xs)}
.skip{position:absolute;left:12px;top:-60px;padding:6px 12px;background:var(--h-surface-elevated);border-radius:var(--h-radius-sm);box-shadow:var(--h-shadow-button);font-size:var(--h-text-base);z-index:10}
.skip:focus{top:12px}

/* Buttons: the lit default, dark primary, and the focus ring with the button's own shadow */
.btn,.search-open,.apply-jump,.sidebar-menu summary,:is(.subscribe,.apply,.site-form) button[type=submit],.vote button{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:var(--h-field);padding:0 12px;border:0;border-radius:var(--h-radius-sm);background:var(--h-surface-elevated);color:var(--h-text);box-shadow:var(--h-shadow-button);font:inherit;font-size:var(--h-text-base);font-weight:var(--h-weight-medium);line-height:1;white-space:nowrap;text-decoration:none;cursor:pointer;transition:background var(--h-dur-1) var(--h-ease),transform var(--h-dur-1) var(--h-ease)}
@media (hover:hover) and (pointer:fine){.btn:hover,.search-open:hover,.apply-jump:hover,.sidebar-menu summary:hover,.vote button:hover{background:color-mix(in srgb,var(--h-surface-elevated) 94%,var(--h-text))}}
.btn.primary,.apply-jump,:is(.subscribe,.apply,.site-form) button[type=submit]{background:color-mix(in srgb,var(--h-text) 92%,var(--h-bg));color:var(--h-bg);box-shadow:var(--h-shadow-button-primary)}
@media (hover:hover) and (pointer:fine){.btn.primary:hover,.apply-jump:hover,:is(.subscribe,.apply,.site-form) button[type=submit]:hover{background:color-mix(in srgb,var(--h-text) 80%,var(--h-bg))}}
:is(.btn,.search-open,.apply-jump,.sidebar-menu summary,.subscribe button,.apply button,.site-form button,.vote button):active{transform:scale(.97)}
/* Disabled: faded and still, as the app's controls are */
:is(.btn,.subscribe button,.apply button,.site-form button,.vote button):disabled{opacity:.5;cursor:default;transform:none;pointer-events:none}
/* Keyboard focus only: a thin ring that follows the control, lifted over a neighbour it touches (a split button) */
:is(.btn,.search-open,.apply-jump,.sidebar-menu summary,.subscribe button,.apply button,.site-form button,.vote button,.mode-toggle):focus-visible{position:relative;z-index:1;outline:none;box-shadow:var(--h-shadow-button),var(--site-focus-ring)}

/* Fields: one height with the buttons, a quiet border, and a focus border with a soft halo */
:is(.subscribe,.apply,.site-form,.job-filter) :where(input:not([type=checkbox],[type=radio],[type=hidden]),textarea,select){width:100%;height:var(--h-field);padding:0 10px;border:1px solid color-mix(in srgb,var(--h-border-strong) 70%,var(--h-border-control));border-radius:var(--h-radius-sm);background:var(--h-bg);color:var(--h-text);font:inherit;font-size:var(--h-text-base);line-height:1.4;outline:none;transition:border-color var(--h-dur-1) var(--h-ease),box-shadow var(--h-dur-1) var(--h-ease)}
:is(.subscribe,.apply,.site-form,.job-filter) textarea{height:auto;min-height:88px;padding:7px 10px;resize:vertical}
@media (hover:hover) and (pointer:fine){:is(.subscribe,.apply,.site-form,.job-filter) :where(input,textarea,select):hover:not(:focus){border-color:var(--h-border-control)}}
:is(.subscribe,.apply,.site-form,.job-filter) :is(input,textarea,select):focus{border-color:var(--h-focus);box-shadow:0 0 0 3px color-mix(in srgb,var(--h-focus) 18%,transparent)}
:is(.subscribe,.apply,.site-form,.job-filter) ::placeholder{color:var(--h-text-faint)}
:is(.apply,.site-form,.job-filter) select{appearance:none;-webkit-appearance:none;padding-right:30px;cursor:pointer;background-image:linear-gradient(45deg,transparent calc(50% - .75px),var(--h-text-muted) calc(50% - .75px),var(--h-text-muted) calc(50% + .75px),transparent calc(50% + .75px)),linear-gradient(135deg,transparent calc(50% - .75px),var(--h-text-muted) calc(50% - .75px),var(--h-text-muted) calc(50% + .75px),transparent calc(50% + .75px));background-size:5px 5px;background-repeat:no-repeat;background-position:calc(100% - 17px) 50%,calc(100% - 12px) 50%}
/* Where the browser allows it (appearance: base-select), the open list is drawn like the app's menus instead of the system's. Elsewhere it stays the native list, which works everywhere without JavaScript */
@supports (appearance:base-select){:is(.apply,.site-form,.job-filter) select,:is(.apply,.site-form,.job-filter) select::picker(select){appearance:base-select}:is(.apply,.site-form,.job-filter) select{align-items:center}:is(.apply,.site-form,.job-filter) select::picker-icon{display:none}:is(.apply,.site-form,.job-filter) select::picker(select){margin-block:4px;padding:5px;border:1px solid var(--h-border);border-radius:var(--h-radius-lg,10px);background:var(--h-surface-elevated,var(--h-bg));color:var(--h-text);box-shadow:var(--h-shadow-md,0 8px 24px color-mix(in srgb,var(--h-text) 14%,transparent))}:is(.apply,.site-form,.job-filter) option{display:flex;align-items:center;gap:10px;min-height:var(--h-menu-item,32px);padding:0 8px;border-radius:var(--h-radius-sm,6px);font-size:var(--h-text-base,14px);outline:none}:is(.apply,.site-form,.job-filter) option+option{margin-top:2px}:is(.apply,.site-form,.job-filter) option:is(:hover,:focus-visible){background:var(--h-menu-hover,color-mix(in srgb,var(--h-text) 9%,transparent))}:is(.apply,.site-form,.job-filter) option::checkmark{order:1;margin-inline-start:auto;color:var(--h-text-muted)}}
:is(.apply,.site-form) input[type=file]{height:auto;padding:4px;font-size:var(--h-text-ui);color:var(--h-text-muted)}
:is(.apply,.site-form) input[type=file]::file-selector-button{height:24px;margin-right:10px;padding:0 10px;border:0;border-radius:var(--h-radius-xs);background:var(--h-surface-elevated);color:var(--h-text);box-shadow:var(--h-shadow-button);font:inherit;font-weight:var(--h-weight-medium);cursor:pointer}
:is(.apply,.site-form) .h-checkbox{margin:3px 0 0}
:is(.apply,.site-form,.subscribe) .hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}

/* Badges: small labels */
.chip,.tag{display:inline-flex;align-items:center;max-width:100%;min-height:22px;padding:3px 8px;border-radius:var(--h-radius-xs);font-size:var(--h-text-ui);font-weight:var(--h-weight-medium);line-height:1.25;overflow-wrap:anywhere;text-decoration:none}
.chip{background:color-mix(in srgb,var(--h-text) 6%,transparent);color:var(--h-text-muted)}
.tag{background:var(--h-tag-bg);color:var(--h-tag)}

/* Frame: header, content that grows, and the footer at the bottom of short pages */
.top{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:20px;height:52px;padding:0 24px;background:color-mix(in srgb,var(--h-bg) 86%,transparent);backdrop-filter:blur(12px);border-bottom:1px solid var(--h-border)}
.brand{font-size:var(--h-text-md);font-weight:var(--h-weight-medium);letter-spacing:-.01em;color:var(--h-text);text-decoration:none}
.brand:has(.brand-logo){display:inline-flex;align-items:center;gap:10px}.brand-logo{flex:none;width:28px;height:28px;object-fit:cover;border-radius:var(--h-radius-sm)}.brand-logo.logo-dark{display:none}
${darkCss([
  ['.brand-logo.logo-light', 'display:none'],
  ['.brand-logo.logo-dark', 'display:block'],
])}
.top nav{display:flex;gap:4px;margin-left:auto}
.top nav a{display:inline-flex;align-items:center;height:var(--h-control);padding:0 10px;border-radius:var(--h-radius-sm);color:var(--h-text-muted);text-decoration:none;font-size:var(--h-text-base);font-weight:var(--h-weight-medium)}
@media (hover:hover) and (pointer:fine){.top nav a:hover{background:color-mix(in srgb,var(--h-text) 6%,transparent);color:var(--h-text)}}
.search-open{height:var(--h-control);padding:0 6px 0 10px;color:var(--h-text-muted);font-weight:var(--h-weight-regular);font-size:var(--h-text-ui)}
.search-open kbd{display:inline-grid;place-items:center;min-width:18px;height:18px;padding:0 4px;font:var(--h-text-xs)/1 ui-monospace,monospace;border-radius:var(--h-radius-xs);background:color-mix(in srgb,var(--h-text) 6%,transparent)}
.frame{flex:1 0 auto;display:grid;grid-template-columns:minmax(0,1fr);width:100%;max-width:1200px;margin:0 auto;padding:0 24px;gap:48px}
.has-sidebar .frame{grid-template-columns:220px minmax(0,1fr) 200px}
main{min-width:0;padding:48px 0 72px;outline:none;overflow-wrap:break-word}
:is(.kind-blog,.kind-portfolio,.kind-careers) main{max-width:720px;margin:0 auto;width:100%}
.kind-roadmap main{max-width:1080px;margin:0 auto;width:100%}
/* Blogs and portfolios are one column: on wider screens the header and footer line up with it */
@media (min-width:761px){
:is(.kind-blog,.kind-portfolio) .top{padding-inline:max(24px,calc((100% - 720px) / 2))}
:is(.kind-blog,.kind-portfolio) .top nav:last-child{margin-right:-10px}
:is(.kind-blog,.kind-portfolio) :is(.foot,.foot-slot){width:calc(100% - 48px);max-width:720px;padding-inline:0}
}
.sidebar{position:sticky;top:52px;align-self:start;max-height:calc(100dvh - 52px);overflow:auto;padding:32px 0;font-size:var(--h-text-base)}
:is(.sidebar,.sidebar-list) p{margin:16px 10px 6px;font-size:var(--h-text-sm);font-weight:var(--h-weight-medium);color:var(--h-text-faint)}
:is(.sidebar,.sidebar-list) ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:1px}
:is(.sidebar,.sidebar-list) a{display:flex;align-items:center;min-width:0;overflow-wrap:break-word;min-height:var(--h-control);padding:4px 10px;border-radius:var(--h-radius-sm);color:var(--h-text-muted);text-decoration:none;line-height:1.35}
@media (hover:hover) and (pointer:fine){:is(.sidebar,.sidebar-list) a:hover{background:color-mix(in srgb,var(--h-text) 6%,transparent);color:var(--h-text)}}
:is(.sidebar,.sidebar-list) a[aria-current=page]{background:color-mix(in srgb,var(--h-text) 8%,transparent);color:var(--h-text);font-weight:var(--h-weight-medium)}
/* Phones: the page list folds into a disclosure at the top, so it doesn't push the page down. No script needed */
.sidebar-menu{display:none}
.sidebar-menu summary{width:100%;justify-content:space-between;list-style:none}
.sidebar-menu summary::-webkit-details-marker{display:none}
.sidebar-menu summary::after{content:'';flex:none;width:6px;height:6px;margin-right:2px;border-right:1.5px solid var(--h-text-muted);border-bottom:1.5px solid var(--h-text-muted);transform:translateY(-2px) rotate(45deg)}
.sidebar-menu details[open] summary::after{transform:translateY(1px) rotate(-135deg)}
.sidebar-list{max-height:min(60vh,420px);overflow:auto;margin-top:6px;padding:4px 0 8px;border-bottom:1px solid var(--h-border);font-size:var(--h-text-base)}
.toc{position:sticky;top:52px;align-self:start;padding:48px 0;font-size:var(--h-text-ui)}
.toc p{margin:0 0 8px;font-weight:var(--h-weight-medium);color:var(--h-text-faint);font-size:var(--h-text-sm)}
.toc ul{list-style:none;margin:0;padding:0;border-left:1px solid var(--h-border)}
.toc li a{display:block;padding:3px 12px;color:var(--h-text-muted);text-decoration:none}
.toc li.l3 a{padding-left:24px}
@media (hover:hover) and (pointer:fine){.toc li a:hover{color:var(--h-text)}}
.foot{display:flex;justify-content:space-between;gap:16px;width:100%;max-width:1200px;margin:0 auto;padding:20px 24px 28px;color:var(--h-text-faint);font-size:var(--h-text-ui);border-top:1px solid var(--h-border)}
.top-slot{display:flex;align-items:center;gap:6px;min-width:0;margin-left:auto;color:var(--h-text-muted);font-size:var(--h-text-ui)}.top-slot a{color:inherit;text-underline-offset:3px}.top-slot+nav{margin-left:8px}.top-slot :is(p,ul){margin:0}
.foot-slot{width:100%;max-width:1200px;margin:0 auto;padding:24px 24px 0;color:var(--h-text-muted);font-size:var(--h-text-ui);line-height:1.6}.foot-slot :is(p,ul,ol){margin:0 0 8px}.foot-slot>:last-child{margin-bottom:0}.foot-slot a{color:inherit;text-underline-offset:3px}.foot-slot img{max-width:100%;height:auto}
.foot-links{display:flex;flex-wrap:wrap;gap:6px 18px;justify-content:center}
.foot-links a{color:var(--h-text-muted);text-decoration:none}
.foot-links a:hover{color:var(--h-text)}
/* An empty side (no author, or © turned off) takes no room, so the rest doesn't sit off-center */
.foot>span:empty{display:none}
/* Phones: the links on one row, then © and Made with Hatch together under them, all on the same left edge */
@media (max-width:520px){.foot{flex-wrap:wrap;justify-content:flex-start;gap:8px 16px}.foot-links{order:-1;width:100%;justify-content:flex-start}}
.foot a{color:inherit;text-decoration-color:var(--h-border-strong)}

/* Pages */
.note-head h1{font-size:clamp(30px,5vw,40px);line-height:1.15;letter-spacing:-.025em;margin:0 0 10px}
.note-head h1,.hero h1{text-wrap:balance}
.meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0 0 32px;color:var(--h-text-muted);font-size:var(--h-text-base)}
.cover{display:block;width:100%;max-height:340px;object-fit:cover;border-radius:var(--h-radius-xl);margin-bottom:28px}
@property --prose-gap{syntax:"<length>";inherits:true;initial-value:20px}
.prose{font-family:var(--text-font);font-size:17px;overflow-wrap:break-word;--prose-gap:1.2em}
.prose h2{font-size:24px;letter-spacing:-.015em;margin:1.8em 0 .5em;line-height:1.3}
.prose h3{font-size:19px;margin:1.6em 0 .4em}
.prose h4{font-size:16px;margin:1.4em 0 .3em}
.prose :is(h2,h3,h4){position:relative;font-family:"Inter Variable",Inter,system-ui,sans-serif}
.anchor{position:absolute;left:-1em;width:1em;color:var(--h-text-faint);text-decoration:none;opacity:0}
:is(h2,h3,h4):hover .anchor{opacity:1}
/* Phones have no margin to hang it in, and a tap would leave it showing half off the screen */
@media (hover:none),(max-width:760px){.anchor{display:none}}
.is-home .anchor{display:none}
.top nav a[aria-current]{color:var(--h-text)}
.prose p,.prose ul,.prose ol{margin:0 0 1em}
.prose li{margin:.25em 0}
/* A step's line stops as far above the next number as it starts below its own, so list spacing stays out of steps */
.prose .hb-steps>.hb-step{margin:0}
.prose :is(.hb-button-row,.hb-steps,.hb-cards,.hb-files,p:has(>img:only-child)){margin-block:var(--prose-gap)}
.prose .hb-files ul{margin-block:0}
/* Bullets and numbers step back a little. The words stay full strength */
.prose li::marker{color:var(--h-text-faint)}
.prose img{max-width:100%;height:auto;border-radius:var(--h-radius);border:1px solid var(--h-border)}
.prose p>img:only-child{vertical-align:top}
/* Alignment first, so the light/dark rules after it can still hide a picture */
.prose img:is(.align-center,.align-right){display:block}.prose img.align-center{margin-inline:auto}.prose img.align-right{margin-inline-start:auto}
.prose img.only-dark{display:none}
.prose p.images{display:flex;align-items:flex-start;gap:12px}.prose p.images img{flex:0 1 auto;min-width:0;margin:0}
@media (max-width:480px){.prose p.images{flex-direction:column}}
${darkCss([
  ['.prose img.only-light', 'display:none'],
  ['.prose img.only-dark', 'display:inline'],
  ['.prose img.only-dark.align-center,.prose img.only-dark.align-right', 'display:block'],
])}.prose blockquote{margin:1.2em 0;padding:.1em 1.1em;border-left:3px solid var(--h-border-strong);color:var(--h-text-muted)}
/* Footnotes: small marks in the text, their notes in a quiet list at the end */
.prose sup.fn a{text-decoration:none;padding:0 .1em}
.prose .footnotes{margin-top:2.5em;padding-top:1em;border-top:1px solid var(--h-border);font-size:var(--h-text-sm);color:var(--h-text-muted)}
.prose .footnotes li:target{color:var(--h-text)}
.prose code{font:.88em ui-monospace,"SF Mono",Menlo,monospace;background:var(--h-code-bg);color:var(--h-code-text);padding:.1em .35em;border-radius:var(--h-radius-xs)}
.prose pre{margin:var(--prose-gap) 0;font:13.5px/1.6 ui-monospace,"SF Mono",Menlo,monospace;background:var(--h-code-bg);padding:14px 16px;border-radius:var(--h-radius-lg);overflow-x:auto;border:1px solid var(--h-border);tab-size:2;position:relative}
.hb-copy{position:absolute;top:8px;right:8px;height:24px;padding:0 8px;border:0;border-radius:var(--h-radius-xs);background:var(--h-surface-elevated);box-shadow:var(--h-shadow-button);color:var(--h-text-muted);font:500 12px var(--h-font-ui);cursor:pointer;z-index:1}
.hb-copy:focus-visible{outline:none;box-shadow:var(--h-shadow-button),var(--site-focus-ring)}
.hb-pre{position:relative}.hb-pre>pre{position:static}
/* A bare block's frame holds the box, so Copy stays in the corner while the code scrolls under it. Nothing
   fades or appears on touch: a wide line just runs to the edge, the way every code view scrolls. Each line
   gets a little room past its end. Copy always shows, so people find it without hovering first. Blocks with a title or tabs keep Copy in that bar. Touch hides the scrollbar strip, which only flashed in while dragging */
.prose div.hb-pre{margin:var(--prose-gap) 0;background:var(--h-code-bg);border:1px solid var(--h-border);border-radius:var(--h-radius-lg);overflow:hidden}
.prose div.hb-pre>pre{margin:0;border:0;border-radius:0;background:none}
.prose div.hb-pre>pre:not(.wrap)>code{display:block;min-width:max-content;padding-right:16px}
/* Copy never sits on code: the code starts under Copy's row, so it keeps the block's whole width, its highlighted rows and its scrollbar */
.prose div.hb-pre>pre{padding-top:40px}
/* Copy sits on a patch of the code background that reaches the box's edge, so code passing under it never peeks out beside it */
.prose div.hb-pre .hb-copy{box-shadow:var(--h-shadow-button),0 0 0 10px var(--h-code-bg)}.prose div.hb-pre .hb-copy:focus-visible{box-shadow:var(--h-shadow-button),var(--h-focus-ring),0 0 0 10px var(--h-code-bg)}
@media (hover:none){.hb-copy{box-shadow:var(--h-shadow-button),0 0 0 8px var(--h-code-bg)}.prose pre{scrollbar-width:none}.prose pre::-webkit-scrollbar{display:none}}
.prose pre code{background:none;padding:0;color:var(--h-text);font-size:inherit;line-height:inherit}
/* Code split into lines: marked rows, added and removed rows, numbers, wrapping. Rows reach the block's edges */
.prose pre:has(.line) code{display:block;min-width:max-content}
.prose pre .line{display:block;margin-inline:calc(-1 * var(--code-pad,16px));padding-inline:var(--code-pad,16px)}
.prose pre .line.hl{background:color-mix(in srgb,var(--h-text) 7%,transparent);box-shadow:inset 2px 0 var(--h-text-faint)}
.prose pre .line.add{background:var(--h-success-bg);box-shadow:inset 2px 0 var(--h-success)}
.prose pre .line.del{background:var(--h-danger-bg);box-shadow:inset 2px 0 var(--h-danger)}
.prose pre.numbered code{counter-reset:ln}
.prose pre.numbered .line::before{counter-increment:ln;content:counter(ln);display:inline-block;width:3ch;margin-right:2ch;text-align:right;color:var(--h-text-faint);user-select:none}
.prose pre.wrap{white-space:pre-wrap;overflow-wrap:anywhere}
.prose pre.wrap code{min-width:0}
@media (max-width:520px){.prose pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:12px 14px}.prose pre code{min-width:0}}
.prose figure.code{position:relative;margin:1.2em 0;border:1px solid var(--h-border);border-radius:var(--h-radius-lg);background:var(--h-code-bg);overflow:hidden}
.prose .code-title{padding:8px 72px 8px 16px;border-bottom:1px solid var(--h-border);color:var(--h-text-muted);font:var(--h-weight-medium) var(--h-text-ui)/1.4 var(--h-font-ui);overflow-wrap:anywhere}
.prose figure.code pre{margin:0;border:0;border-radius:0;position:static}
.prose figure.code .hb-copy{top:6px}
${HIGHLIGHT_CSS}
.prose hr{border:0;border-top:1px solid var(--h-border);margin:2.4em 0}
.prose mark{background:color-mix(in srgb,var(--h-accent) 22%,transparent);color:inherit;border-radius:3px;padding:0 2px}
.prose .table{overflow-x:auto;margin:1.2em 0;background:linear-gradient(to left,var(--h-bg) 40%,transparent) right/36px 100% no-repeat local,linear-gradient(to left,color-mix(in srgb,var(--h-text) 14%,transparent),transparent) right/12px 100% no-repeat scroll}
.prose table{border-collapse:collapse;font-size:15px;width:100%}
.prose th,.prose td{border:1px solid var(--h-border);padding:8px 12px;text-align:left}
.prose th{background:var(--h-surface);font-weight:var(--h-weight-medium)}
/* Tables in a scroll box keep separate borders: with collapsed borders a sticky first column drops its own
   border while scrolling, and a stand-in shadow drew that line twice as thick as the others. Each cell draws
   its right and bottom edge, the first row and column add the top and left, so every line is 1px. */
.prose .table{overflow-x:auto}
.prose .table table{border-collapse:separate;border-spacing:0}
.prose .table :is(th,td){border:0 solid var(--h-border);border-right-width:1px;border-bottom-width:1px;vertical-align:top}
.prose .table tr>:first-child{position:sticky;left:0;z-index:1;background:var(--h-bg);border-left-width:1px}
.prose .table table>:first-child>tr:first-child>*{border-top-width:1px}
.prose .table tr>th:first-child{background:var(--h-surface)}
/* Phones: tables a step smaller with tighter cells, so a three-column table fits without its numbers wrapping */
@media (max-width:520px){.prose .table table{font-size:14px}.prose .table :is(th,td){padding:7px 10px}}
.prose ul.tasks{list-style:none;padding-left:.2em}
/* A task on a page can't be ticked, but it isn't switched off: it shows at full strength */
.prose li.task .h-checkbox{margin-right:.4em;vertical-align:-2px;opacity:1}
.prose li.task.done{color:var(--h-text-muted)}
.embed{display:block;margin:1.2em 0;padding:4px 0 4px 18px;border-left:2px solid var(--h-border)}
.embed>:last-child{margin-bottom:0}
.embed-title{margin:0 0 .4em;font-size:var(--h-text-ui);font-weight:var(--h-weight-medium)}
.embed-title a{color:var(--h-text-muted);text-decoration:none}
.callout{margin:1.2em 0;padding:12px 16px;border-radius:var(--h-radius-lg);background:var(--h-info-bg);border:1px solid var(--h-info-border)}
.callout>:last-child{margin-bottom:0}
.callout-title,.callout summary{margin:0 0 6px;font-weight:var(--h-weight-medium);color:var(--h-info)}
.callout-warning,.callout-caution{background:var(--h-warning-bg);border-color:var(--h-warning-border)}
.callout-warning .callout-title,.callout-caution .callout-title{color:var(--h-warning)}
.callout-danger,.callout-error{background:var(--h-danger-bg);border-color:var(--h-danger-border)}
.callout-danger .callout-title,.callout-error .callout-title{color:var(--h-danger)}
.callout-tip,.callout-success{background:var(--h-success-bg);border-color:var(--h-success-border)}
.callout-tip .callout-title,.callout-success .callout-title{color:var(--h-success)}
.math{overflow-x:auto;margin:1.2em 0;text-align:center}
math[display=block]{font-size:1.15em}
.diagram{margin:1.4em 0;text-align:center;overflow-x:auto}
.diagram svg{max-width:100%;height:auto;background:#fff;border-radius:var(--h-radius-lg);padding:12px}
.unpublished{color:var(--h-text-muted)}
.pager{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:56px}
.pager a{display:block;min-width:0;overflow-wrap:break-word;padding:12px 16px;border:1px solid var(--h-border);border-radius:var(--h-radius-lg);text-decoration:none;color:var(--h-text);font-size:var(--h-text-md);font-weight:var(--h-weight-medium);transition:background var(--h-dur-1) var(--h-ease),border-color var(--h-dur-1) var(--h-ease)}
@media (hover:hover) and (pointer:fine){.pager a:hover{border-color:var(--h-border-strong);background:var(--h-bg-subtle)}}
.pager small{display:block;margin-bottom:2px;color:var(--h-text-muted);font-size:var(--h-text-sm);font-weight:var(--h-weight-regular)}
.pager .next{text-align:right}
@media (max-width:520px){.pager{grid-template-columns:minmax(0,1fr)}.pager .next{grid-column:1}}
.series{margin:0 0 32px;padding:14px 16px;border:1px solid var(--h-border);border-radius:var(--h-radius-lg);font-size:var(--h-text-md)}
.series-head{margin:0 0 6px;color:var(--h-text-muted)}.series-head strong{color:var(--h-text);font-weight:var(--h-weight-medium)}
.series ol{margin:0;padding-left:20px}.series li{margin:2px 0}.series [aria-current]{font-weight:var(--h-weight-medium)}.series a{color:var(--h-text-muted)}
.back{margin:0 0 24px;font-size:var(--h-text-md)}.back a{color:var(--h-text-muted);text-decoration:none}@media (hover:hover) and (pointer:fine){.back a:hover{color:var(--h-text)}}
.stage{padding:1px 8px;border:1px solid var(--h-border);border-radius:999px;font-size:.92em}
.post-slot{margin-top:48px;padding-top:24px;border-top:1px solid var(--h-border)}.post-slot>:last-child{margin-bottom:0}
.related{margin-top:56px}.related-title{font-size:var(--h-text-ui);font-weight:var(--h-weight-medium);color:var(--h-text-faint);margin:0 0 12px}
.hero{margin:16px 0 40px}
.hero h1{font-size:clamp(32px,6vw,44px);line-height:1.1;letter-spacing:-.03em;margin:0 0 12px}
.hero p{font-size:18px;color:var(--h-text-muted);margin:0;max-width:60ch}
.section-title{font-size:var(--h-text-ui);font-weight:var(--h-weight-medium);color:var(--h-text-faint);margin:40px 0 12px}
.posts{list-style:none;padding:0;margin:0 -12px}
.posts a{display:block;padding:12px;border-radius:var(--h-radius);text-decoration:none;color:var(--h-text);transition:background var(--h-dur-1) var(--h-ease)}
@media (hover:hover) and (pointer:fine){.posts a:hover{background:var(--h-bg-subtle)}}
.post-title{min-width:0;overflow-wrap:break-word;font-weight:var(--h-weight-medium)}
.posts time{color:var(--h-text-faint);font-size:var(--h-text-base);white-space:nowrap;font-variant-numeric:tabular-nums}
.post-head{display:flex;justify-content:space-between;align-items:baseline;gap:16px}
.post-title,.post-desc{text-wrap:pretty}
@media (max-width:520px){.posts:not(.columns,.years,.grid) .post-head{flex-direction:column;align-items:flex-start;gap:0}}
.post-side{display:inline-flex;align-items:baseline;gap:12px;flex:none}
.views{color:var(--h-text-faint);white-space:nowrap;font-variant-numeric:tabular-nums}.views:empty{display:none}.posts .views{font-size:var(--h-text-base)}.meta .views{color:inherit}.meta>.views:not(:first-child)::before{content:" · "}
.post-desc{display:block;margin-top:2px;color:var(--h-text-muted);font-size:15px;line-height:1.5}
.cards{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:16px}
.cards a{display:flex;flex-direction:column;height:100%;border:1px solid var(--h-border);border-radius:var(--h-radius-xl);overflow:hidden;text-decoration:none;color:var(--h-text);transition:border-color var(--h-dur-1) var(--h-ease),box-shadow var(--h-dur-2) var(--h-ease)}
@media (hover:hover) and (pointer:fine){.cards a:hover{border-color:var(--h-border-strong);box-shadow:var(--h-shadow)}}
.cards img{width:100%;aspect-ratio:16/9;object-fit:cover;background:var(--h-surface);border-bottom:1px solid var(--h-border)}
.card-title{padding:12px 14px 0;font-weight:var(--h-weight-medium)}
.card-desc{padding:2px 14px 14px;color:var(--h-text-muted);font-size:var(--h-text-base);line-height:1.5}
.empty{color:var(--h-text-muted)}

/* Email sign-up */
.subscribe{width:100%;max-width:560px;margin:0 auto;padding:40px 24px 48px;text-align:center}
.subscribe h2{font-size:var(--h-text-lg);font-weight:var(--h-weight-medium);margin:0 0 4px;letter-spacing:-.01em}
.subscribe p{margin:0 0 16px;color:var(--h-text-muted);font-size:var(--h-text-md)}
.subscribe form{display:flex;gap:8px;max-width:380px;margin:0 auto}
.subscribe input[type=email]{flex:1;min-width:0}
@media(max-width:520px){.subscribe form{flex-direction:column}.subscribe input[type=email]{flex:none}}

/* Search */
dialog.search{width:min(560px,calc(100vw - 32px));max-height:min(560px,calc(100dvh - 64px));padding:6px 6px 0;border:0;border-radius:var(--h-radius-xl);background:var(--h-surface-elevated);color:var(--h-text);box-shadow:var(--h-shadow-lg),0 0 0 1px var(--h-border);overflow:hidden}
dialog.search[open]{display:flex;flex-direction:column}
dialog.search{margin:min(14vh,112px) auto auto}
html:has(dialog.search[open]){overflow:hidden}
.search-close{display:none;flex:none;height:32px;margin-right:-6px;padding:0 6px;border:0;background:none;color:var(--h-text-muted);font:inherit;font-size:var(--h-text-base);cursor:pointer}
dialog.search::backdrop{background:var(--h-overlay)}
.search-box{display:flex;flex-direction:column;min-height:0;flex:1}
.search-input{display:flex;align-items:center;gap:10px;height:44px;padding:0 12px;border-radius:var(--h-radius-lg);background:var(--h-bg-subtle);box-shadow:inset 0 0 0 1px var(--h-border);color:var(--h-text-muted)}
.search-input:focus-within{box-shadow:inset 0 0 0 1px var(--h-border-strong)}
.search-input .i{flex:none;width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
dialog.search input{flex:1;min-width:0;height:100%;padding:0;font:inherit;font-size:var(--h-text-md);border:0;background:transparent;color:var(--h-text);outline:none}
.search-group{margin:0;padding:12px 10px 4px;color:var(--h-text-faint);font-size:var(--h-text-sm);font-weight:var(--h-weight-medium)}
.search-group:empty{display:none}
dialog.search ul{list-style:none;margin:0;padding:0 0 6px;display:grid;grid-template-columns:minmax(0,1fr);gap:2px;overflow:hidden auto;scroll-padding:6px;overscroll-behavior:contain}
dialog.search li a{display:flex;align-items:flex-start;gap:10px;padding:8px 10px;border-radius:var(--h-radius-lg);text-decoration:none;color:var(--h-text);font-size:var(--h-text-base);font-weight:var(--h-weight-medium);box-shadow:inset 0 0 0 1px transparent}
dialog.search li a .i{flex:none;width:16px;height:16px;margin-top:2px;fill:none;stroke:var(--h-text-faint);stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
dialog.search li a>span{flex:1;min-width:0}dialog.search .search-t{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
dialog.search li a[aria-selected=true]{background:color-mix(in srgb,var(--h-text) 6%,transparent);box-shadow:inset 0 0 0 1px var(--h-border)}
dialog.search li small{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2;margin-top:2px;color:var(--h-text-muted);font-size:var(--h-text-ui);font-weight:var(--h-weight-regular);overflow:hidden;overflow-wrap:anywhere}
.search-none{padding:24px 10px;text-align:center;color:var(--h-text-muted);font-size:var(--h-text-base)}
.search-foot{display:flex;gap:16px;align-items:center;height:40px;margin:0 -6px;padding:0 16px;border-top:1px solid var(--h-border);background:var(--h-bg-subtle);color:var(--h-text-muted);font-size:var(--h-text-sm);font-weight:var(--h-weight-medium)}
.search-foot span{display:inline-flex;align-items:center;gap:4px}
.search-foot kbd{display:inline-grid;place-items:center;min-width:20px;height:20px;padding:0 4px;border-radius:var(--h-radius-xs);background:var(--h-bg);box-shadow:inset 0 0 0 1px var(--h-border);font:inherit;font-size:11px}
@media (max-width:640px){.search-foot{display:none}.search-close{display:block}dialog.search{padding-bottom:6px;margin-top:12px;max-height:calc(100dvh - 24px)}}

@media (max-width:1100px){.has-sidebar .frame{grid-template-columns:200px minmax(0,1fr)}.toc{display:none}}
@media (max-width:760px){.has-sidebar .frame{grid-template-columns:minmax(0,1fr)}.sidebar{display:none}.sidebar-menu{display:block;padding-top:16px}.top{padding:0 16px;gap:12px}.frame{padding:0 16px}main{padding-top:28px}.search-open kbd{display:none}.search-open{padding:0 10px}.foot{padding-left:16px;padding-right:16px}}
${PAGE_FADE}
@media (prefers-reduced-motion:reduce){*{transition:none!important;scroll-behavior:auto!important}}
/* Touch screens: 44px to press, and 16px text in fields so iOS doesn't zoom the page */
@media (max-width:520px){.top{position:static;flex-wrap:wrap;height:auto;min-height:52px;row-gap:0}.top{flex-wrap:nowrap;gap:8px}.top>:is(.brand,.brand-block){flex:0 1 auto;min-width:0}.top>:is(.brand,.brand-block):has(~nav){max-width:55%}.brand{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.top nav{flex:1 1 auto;min-width:0;justify-content:flex-end;overflow-x:auto;scrollbar-width:none}.top nav::-webkit-scrollbar{display:none}.top nav a{flex:none;padding:0 8px}}
@media (pointer:coarse){:root{--h-control:44px;--h-field:44px}:is(.apply,.site-form) input[type=file]{min-height:44px}:is(.apply,.site-form) :is(.check,.consent){min-height:44px;align-items:center}input:not([type=checkbox],[type=radio],[type=file]),textarea,select{font-size:16px!important}.brand{display:inline-flex;align-items:center;min-height:44px}.search-open{min-width:44px}:is(.tag,.toc a,.post-toc li a){position:relative}:is(.tag,.toc a,.post-toc li a)::after{content:'';position:absolute;inset:min(0px,(100% - 44px)/2)}.hb-copy::after{content:'';position:absolute;inset:-4px -4px -16px -16px}dialog.search li a{min-height:44px}}
`

/** Client search: a dialog over search.json, ranked by @hatch/search like the app. No tracking. */
export { SEARCH_JS } from './searchScript.ts'

/** Email sign-up at the bottom of every page. Posts to the Hatch server that hosts the site. */
function subscribeForm(root: string, title: string) {
  return `<section class="subscribe" aria-labelledby="sub-h"><h2 id="sub-h">Get new posts by email</h2><p>From ${esc(title)}. No spam, and you can leave with one click.</p><form method="post" action="${root}__subscribe"><label class="hp" aria-hidden="true">Leave this empty <input name="website" tabindex="-1" autocomplete="off"></label><input type="email" name="email" required autocomplete="email" placeholder="you@example.com" aria-label="Email address"><button type="submit">Subscribe</button></form></section>`
}

/** The header's brand, with the tagline under it when the style has one */
function brandHtml(title: string, home: string, s: SiteStyle | null, logo: Shell['site']['logo'], r: string): string {
  // The name beside it says what it is, so the picture itself is decoration
  const size = s?.logoSize ?? 28
  const img = (src: string, cls: string) => `<img class="brand-logo${cls}" src="${esc(r + src)}" alt="" width="${size}" height="${size}">`
  const pics = logo ? img(logo.light, logo.dark ? ' logo-light' : '') + (logo.dark ? img(logo.dark, ' logo-dark') : '') : ''
  const brand = `<a class="brand" href="${home}">${pics}${esc(title)}</a>`
  return s?.tagline ? `<div class="brand-block">${brand}<span class="tagline">${esc(s.tagline)}</span></div>` : brand
}
