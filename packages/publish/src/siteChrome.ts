import { headingId, parseDocument } from '@hatch/markdown'
import { renderBlocks } from '@hatch/text'
import { isHiddenPath, normalizePath, stripExt, type Vault } from '@hatch/vault'
import type { SiteConfig } from './config.ts'
import type { Shell } from './templates.ts'

/** A link from the config: web addresses, mail, and paths on the site. Never scripts */
const safeLink = (u: string) => !/[\u0000-\u001f\u007f]/.test(u) && (!/^\s*[a-z][\w+.-]*:/i.test(u) || /^\s*(https?:|mailto:)/i.test(u))

/** The tab icon, the logo, the link preview picture, the site's own stylesheet and the footer, from the site's settings */
export function siteChrome(
  config: SiteConfig,
  vault: Vault,
  picture: (raw: string | undefined) => string | null,
  asset: (path: string) => string,
  logo: { light: string | null; dark: string | null },
  warnings: string[],
): Pick<Shell['site'], 'icon' | 'css' | 'footer' | 'logo' | 'image'> {
  const out: Pick<Shell['site'], 'icon' | 'css' | 'footer' | 'logo' | 'image'> = {}
  // Blogs and portfolios show the logo beside the name; docs put it in place of the title (docsTheme.ts)
  if (logo.light && config.kind !== 'docs') out.logo = { light: logo.light, ...(logo.dark ? { dark: logo.dark } : {}) }
  const icon = config.favicon ? picture(config.favicon) : logo.light
  if (icon) out.icon = icon
  // The link preview picture for pages without their own
  const image = typeof config.image === 'string' ? config.image.trim().replace(/^!?\[\[|\]\]$/g, '') : ''
  const imagePath = /\.(png|jpe?g|webp|gif|avif)$/i.test(image) && !isHiddenPath(image) && !image.split(/[\\/]/).includes('..') ? normalizePath(image) : ''
  if (imagePath && vault.entries().some((e) => e.kind === 'file' && e.path === imagePath)) out.image = asset(imagePath)
  else if (image) warnings.push(`The image "${image}" isn’t a picture in the vault, so link previews show no picture.`)
  const css = typeof config.css === 'string' ? config.css.trim().replace(/^!?\[\[|\]\]$/g, '') : ''
  const path = /\.css$/i.test(css) && !isHiddenPath(css) && !css.split(/[\\/]/).includes('..') ? normalizePath(css) : ''
  if (path && vault.entries().some((e) => e.kind === 'file' && e.path === path)) out.css = asset(path)
  else if (css) warnings.push(`The stylesheet "${css}" isn't a CSS file in the vault.`)
  const foot = config.footer && typeof config.footer === 'object' ? config.footer : {}
  const links = (Array.isArray(foot.links) ? foot.links : []).filter((l) => l && typeof l.label === 'string' && typeof l.url === 'string' && l.label.trim() && safeLink(l.url)).slice(0, 24)
  if (links.length || foot.credit === false || foot.copyright === false) out.footer = { links, credit: foot.credit !== false, copyright: foot.copyright !== false }
  return out
}

/** Under a docs page: Edit this page and when it last changed, or '' */
export function pageFoot(config: SiteConfig, path: string, updated: unknown, mtime: number | undefined, esc: (s: string) => string): string {
  const parts: string[] = []
  const edit = typeof config.editUrl === 'string' ? config.editUrl.trim() : ''
  if (/^https?:\/\//i.test(edit) && safeLink(edit))
    parts.push(`<a class="doc-edit" href="${esc(edit.replace('{path}', path.split('/').map(encodeURIComponent).join('/')))}" rel="noopener">Edit this page</a>`)
  if (config.lastUpdated) {
    const raw = typeof updated === 'string' && /^\d{4}-\d{2}-\d{2}/.test(updated) ? updated.slice(0, 10) : mtime ? new Date(mtime).toISOString().slice(0, 10) : ''
    const day = raw ? new Date(`${raw}T00:00:00Z`) : null
    if (day && !Number.isNaN(day.getTime()))
      parts.push(`<span class="doc-updated">Last updated <time datetime="${raw}">${day.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })}</time></span>`)
  }
  return parts.length ? `<div class="doc-foot">${parts.join('')}</div>` : ''
}

/** A page's sitemap date: its own date, its `updated` property, or its last commit. Never a bare file time, which on a build host is the clone's */
export function sitemapDate(date: string | null | undefined, updated: unknown, committed: number | undefined): string {
  if (date) return date
  if (typeof updated === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(updated.slice(0, 10))) return updated.slice(0, 10)
  return committed ? new Date(committed).toISOString().slice(0, 10) : ''
}

/** Stands for the page's way back to the site root in slot HTML; each page puts its own in (templates.ts layout) */
export const ROOT_MARK = '\u0001root\u0001'

/**
 * The header and footer slots: notes whose words go in the header beside the name
 * and above the footer on every page, like "twitter / github" or a short line about
 * the site. Links work as they do in pages: to published notes, pictures and the web
 */
export async function siteSlots(
  config: SiteConfig,
  vault: Vault,
  urls: ReadonlyMap<string, string>,
  /** A publishable file's site address, or null for one that isn't (hidden, or not a picture, PDF or media) */
  asset: (path: string) => string | null,
  math: (tex: string, display: boolean) => string,
  /** Takes out %% comments %%, as for pages */
  strip: (md: string) => string,
  warnings: string[],
): Promise<Pick<Shell['site'], 'slots'>> {
  if (config.kind === 'docs' || !config.slots || typeof config.slots !== 'object') return {}
  const slots: NonNullable<Shell['site']['slots']> = {}
  for (const where of ['header', 'footer', 'post'] as const) {
    const raw = config.slots[where]
    if (typeof raw !== 'string' || !raw.trim()) continue
    // Posts are a blog's and a portfolio's
    if (where === 'post' && config.kind !== 'blog' && config.kind !== 'portfolio') continue
    const t = raw.trim().replace(/^!?\[\[|\]\]$/g, '')
    let path: string | null = null
    try {
      path = vault.resolveLink(t, '') ?? vault.resolveLink(stripExt(t), '')
    } catch {
      // A path out of the vault isn't a note in it
    }
    if (!path || !path.endsWith('.md') || isHiddenPath(path)) {
      warnings.push(`The ${where} slot "${t}" isn't a note in the vault.`)
      continue
    }
    const doc = parseDocument(strip(await vault.fs.readText(path)))
    const html = renderBlocks(
      doc.blocks.map((b) => b.block),
      {
        link: (target) => {
          // An address on the site, like /posts/: pages Hatch makes have no note to link to
          if (/^\/(?![/\\])/.test(target)) return ROOT_MARK + target.slice(1)
          const [t, hash] = target.split('#') as [string, string | undefined]
          const p = vault.resolveLink(t, path) ?? vault.resolveLink(stripExt(t), path)
          if (p && urls.has(p)) return `${ROOT_MARK}${urls.get(p)!}${hash ? `#${headingId(hash)}` : ''}`
          const file = p ? asset(p) : null
          if (file) return ROOT_MARK + file
          warnings.push(`The ${where} slot links to "${t}", which isn't published.`)
          return null
        },
        asset: (src) => {
          const p = vault.resolveLink(src.split('|')[0]!, path)
          const file = p ? asset(p) : null
          return file ? ROOT_MARK + file : null
        },
        math,
        webEmbeds: 'link',
        videos: 'name',
      },
    ).trim()
    // One line of text sits in the header as it is, without a paragraph's margins
    if (html) slots[where] = where === 'header' && /^<p>(?:(?!<\/?p>)[\s\S])*<\/p>$/.test(html) ? html.slice(3, -4) : html
  }
  return Object.keys(slots).length ? { slots } : {}
}
