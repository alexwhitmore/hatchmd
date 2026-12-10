import { isImage } from '@hatch/markdown'
import { sanitizeHtml } from '@hatch/text'
import { dirname, isHiddenPath, normalizePath, type Vault } from '@hatch/vault'
import { type DocsLanding, LANDING_PARTS, type SiteConfig } from './config.ts'
import { homeParts, type Section } from './docsTheme.ts'
import type { Page } from './templates.ts'

/**
 * A docs site's landing pages, in four steps of control, each keeping the site's theme, header, search and footer:
 *
 * 1. Settings: `landing` in site.json picks how the sections show, whether the hero has a search field, the width,
 *    and whether the landing has the docs header and footer at all.
 * 2. Parts: `landing.parts` puts hero, text, sections and ai in any order, leaves any out, or draws a component
 *    from .hatch/components in a part's place. A note's `hide: [ai]` leaves parts out on that page.
 * 3. Blocks: a note with `layout: blank` is only its own text, at the landing's width, so columns, cards, tabs
 *    and the vault's own components lay the page out.
 * 4. HTML: `landing.html` names an HTML file in the vault that is the home page. `<!-- hatch:sections -->` (and
 *    hero, text, ai, search) put Hatch's own parts in it. A `layout: blank` note with `html: file.html` is drawn
 *    from that file the same way, for other pages that need their own layout (a gallery, a pricing page).
 *
 * Starlight needs a component override for this, and some teams run a second site for their home page. Here it is
 * one site: the landing and the docs share the theme, search, addresses and build.
 */

/** A part's own component: a name, given the landing's words, drawn as that component, or undefined if there's none */
type DrawPart = (name: string, data: Record<string, string | number | Record<string, string | number>[]>) => string | undefined

interface LandingContext {
  /** Blank notes that name an HTML file (`html`), read once when the landings are made */
  pages?: Pick<Page, 'path' | 'htmlFile'>[]
  sections: Section[]
  /** Whether the site has search */
  search: boolean
  draw: DrawPart
  /** A vault path to a picture as its address on the site */
  asset: (vaultPath: string) => string
  warn: (w: string) => void
}

/** The landing's settings, with anything out of range left at its default and a warning for what was dropped */
function landingSettings(config: SiteConfig, warn: (w: string) => void): DocsLanding {
  const raw = config.landing
  if (!raw || typeof raw !== 'object') return {}
  const out: DocsLanding = {}
  if (Array.isArray(raw.parts)) out.parts = raw.parts.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim())
  if (raw.sections === 'cards' || raw.sections === 'index') out.sections = raw.sections
  if (raw.search === false) out.search = false
  if (raw.header === false) out.header = false
  if (raw.footer === false) out.footer = false
  if (raw.width !== undefined) {
    if (typeof raw.width === 'number' && raw.width >= 640 && raw.width <= 1600) out.width = Math.round(raw.width)
    else warn('The landing’s width is a number of pixels from 640 to 1600, so it stays 1080.')
  }
  if (raw.align === 'center' || raw.align === 'start') out.align = raw.align
  else if (raw.align !== undefined) warn('The landing’s align is center or start, so it stays start.')
  if (typeof raw.html === 'string' && raw.html.trim()) out.html = raw.html.trim()
  return out
}

/** Whether a landing page shows the docs header and footer: the site's setting, and the note's own `hide` */
function landingChrome(s: DocsLanding, p: Pick<Page, 'hide'>): { header: boolean; footer: boolean } {
  return { header: s.header !== false && !p.hide?.includes('header'), footer: s.footer !== false && !p.hide?.includes('footer') }
}

/** Reads the landing's HTML file, if it names one: what goes in the page, or null with a warning */
async function readLandingHtml(vault: Vault, s: DocsLanding, warn: (w: string) => void): Promise<{ path: string; source: string } | null> {
  if (!s.html) return null
  const path = inVault(s.html.replace(/^\/+/, ''))
  if (!path || isHiddenPath(path) || !/\.html?$/i.test(path)) {
    warn(`The landing’s HTML "${s.html}" isn’t an .html file in the vault, so the home page is drawn from its note.`)
    return null
  }
  const source = await vault.fs.readText(path).catch(() => null)
  if (source === null) warn(`The landing’s HTML "${s.html}" isn’t in the vault, so the home page is drawn from its note.`)
  return source === null ? null : { path, source }
}

/** A blank note's HTML files, by the note's path: `html` is beside the note, or a path from the vault's top */
async function readPageHtml(vault: Vault, pages: Pick<Page, 'path' | 'htmlFile'>[], warn: (w: string) => void): Promise<Map<string, { path: string; source: string }>> {
  const out = new Map<string, { path: string; source: string }>()
  for (const p of pages) {
    const name = p.htmlFile?.trim().replace(/^\/+/, '')
    if (!name) continue
    const dir = dirname(p.path)
    const tries = [...new Set([dir ? inVault(`${dir}/${name}`) : undefined, inVault(name)].filter((x): x is string => !!x && !isHiddenPath(x) && /\.html?$/i.test(x)))]
    let found = false
    for (const path of tries) {
      const source = await vault.fs.readText(path).catch(() => null)
      if (source !== null) {
        out.set(p.path, { path, source })
        found = true
        break
      }
    }
    if (!found) warn(`${p.path} names the HTML file "${p.htmlFile}", which isn’t an .html file in the vault, so the page shows its own text.`)
  }
  return out
}

/** The body of a landing page: its parts in order, a blank note's own text, or the HTML file */
function landingBody(
  p: Pick<Page, 'title' | 'html' | 'lead' | 'landing' | 'cover' | 'hide' | 'blank' | 'url'> & Partial<Pick<Page, 'path'>>,
  root: string,
  s: DocsLanding,
  ctx: LandingContext,
  html: { path: string; source: string } | null,
  pageHtml: Map<string, { path: string; source: string }>,
): string {
  const built = homeParts(p, { root, sections: ctx.sections, search: ctx.search && s.search !== false, look: s.sections })
  const width = (s.width ? ` style="--home-w:${s.width}px"` : '') + (s.align === 'center' ? ' data-align="center"' : '')
  if (html && p.url === '') return `<div class="docs-home is-html"${width}>\n${landingHtml(html.source, html.path, root, built, ctx)}\n</div>`
  const own = p.blank && p.path ? pageHtml.get(p.path) : undefined
  if (own) return `<div class="docs-home is-html"${width}>\n${landingHtml(own.source, own.path, root, built, ctx)}\n</div>`
  // A blank page is all its own text, its # title too
  if (p.blank) return `<div class="docs-home is-blank"${width}>\n${p.html.trim() ? `<div class="prose">${p.html}</div>` : ''}\n</div>`
  const data = {
    title: p.title,
    description: p.lead ?? '',
    actions: (p.landing ?? []).map((a) => ({ label: a.label, url: a.url })),
    sections: ctx.sections.map((x) => ({ label: x.label, url: root + (x.first.url || './'), text: x.text, count: x.count })),
    llms: `${root}llms.txt`,
  }
  const order = s.parts ?? [...LANDING_PARTS]
  const parts = order
    .filter((name) => !p.hide?.includes(name))
    .map((name) => {
      if ((LANDING_PARTS as readonly string[]).includes(name)) return built[name as (typeof LANDING_PARTS)[number]]
      return ctx.draw(name, data) ?? ''
    })
  return `<div class="docs-home"${width}>\n${parts.filter(Boolean).join('\n')}\n</div>`
}

const MARK = 'hatchpart9q:'

/** A vault path, or undefined when it isn't one (`..` out of the vault) */
const inVault = (path: string) => {
  try {
    return normalizePath(path)
  } catch {
    return undefined
  }
}

/**
 * The landing's own CSS, kept only when it can't reach past the landing: nothing that could end the style element
 * (`<`), braces that balance outside strings, no escapes outside strings and no @import. It is nested under
 * `.docs-home.is-html`, so its rules apply inside the landing and never to the header, footer or the rest of the page
 */
function landingCss(css: string, warn: (w: string) => void): string {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, '""')
  let depth = 0
  const balanced = bare.split('').every((c) => (depth += c === '{' ? 1 : c === '}' ? -1 : 0) >= 0) && depth === 0
  if (css.includes('<') || !balanced || /["'\\]|@import/i.test(bare.replace(/""/g, ''))) {
    warn('A <style> block in the landing’s HTML was left out: its braces don’t balance, or it has <, an escape outside a string or @import.')
    return ''
  }
  return `.docs-home.is-html{${css}}`
}

/**
 * An HTML file as a landing: its body (or all of it, when it's a fragment) with its own `<style>` blocks, in the
 * site's page. It goes through the same cleaning as HTML in notes, with the tags that lay a page out and class names
 * for its CSS, so nothing in it runs. Addresses that start with / are the site's own, and pictures beside the file
 * are published with the site. Comments like `<!-- hatch:sections -->` become that part of Hatch's own landing
 */
function landingHtml(source: string, path: string, root: string, parts: Record<string, string>, ctx: Pick<LandingContext, 'asset' | 'warn' | 'search'>): string {
  // A browser ends a style element at </style followed by a space, / or >
  const STYLE = /<style\b[^>]*>([\s\S]*?)(?:<\/style(?=[\s/>])[^>]*>|$)/gi
  const styles = [...source.matchAll(STYLE)].map((m) => landingCss(m[1]!.trim(), ctx.warn)).filter(Boolean)
  const body = /<body\b[^>]*>([\s\S]*?)(?:<\/body\s*>|$)/i.exec(source)?.[1] ?? source.replace(/<head\b[^>]*>[\s\S]*?<\/head\s*>/gi, '')
  if (/<script\b|\son[a-z]+\s*=/i.test(body)) ctx.warn('Scripts in the landing’s HTML don’t run on the site, so they were left out. A demo block can hold a page that runs its own scripts.')
  const dir = dirname(path)
  // Parts as words the cleaning keeps, put back after it
  const marked = body.replace(STYLE, '').replace(/<!--\s*hatch:(hero|text|sections|ai|search)\s*-->/gi, (_m, name: string) => `${MARK}${name.toLowerCase()}:`)
  const clean = sanitizeHtml(marked, {
    layout: true,
    root,
    asset: (src) => {
      const vaultPath = inVault(dir ? `${dir}/${src}` : src)
      return vaultPath && isImage(vaultPath) && !isHiddenPath(vaultPath) ? root + ctx.asset(vaultPath) : null
    },
  })
  const search = ctx.search
    ? `<button class="search-open docs-hero-search" type="button" aria-haspopup="dialog" data-root="${root}"><span>Search the docs</span><kbd aria-hidden="true"><span class="k-mac">⌘K</span><span class="k-ctrl">Ctrl K</span></kbd></button>`
    : ''
  // Only a mark in the page's text: attribute values are escaped, so the next bracket after one there is not <
  const out = clean.replace(new RegExp(`${MARK}(hero|text|sections|ai|search):(?=[^<>]*(?:<|$))`, 'g'), (_m, name: string) => (name === 'search' ? search : (parts[name] ?? '')))
  return (styles.length ? `<style>${styles.join('\n')}</style>\n` : '') + out
}

/** A site's landings, ready to draw: each page's body, and whether it has the header and footer */
export async function makeLandings(config: SiteConfig, vault: Vault, ctx: LandingContext) {
  const s = landingSettings(config, ctx.warn)
  const file = await readLandingHtml(vault, s, ctx.warn)
  const pageHtml = await readPageHtml(vault, ctx.pages ?? [], ctx.warn)
  return { body: (p: Parameters<typeof landingBody>[0], root: string) => landingBody(p, root, s, ctx, file, pageHtml), chrome: (p: Pick<Page, 'hide'>) => landingChrome(s, p) }
}
