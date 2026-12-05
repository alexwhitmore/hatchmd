import { esc, htmlToText } from '@hatch/text'
import { stripExt, type Vault } from '@hatch/vault'
import type { SiteConfig } from './config.ts'
import { ROOT_MARK } from './siteChrome.ts'
import type { SiteStyle } from './siteStyle.ts'
import { viewsMark } from './viewCounts.ts'
import { type Page, postList } from './templates.ts'

/*
 * What a blog adds around a post. From its properties, shown whenever a note has
 * them: the series it belongs to (`series: Name`), a garden stage (`stage:
 * seedling`) and when it last changed (`updated:`). As style settings, off unless
 * a template or the site turns them on: reading time, pages that link here and
 * posts that share its tags. With no header, a post gets a link back.
 */

/** What goes around one post: a line above its title, more meta beside the date, a part above the text and one under it */
export interface PostExtras {
  top: string
  meta: string[]
  before: string
  after: string
  /** The mark for the post's view count, at the end of its meta line (viewCounts.ts) */
  views?: string
}

const NONE: PostExtras = { top: '', meta: [], before: '', after: '' }

/** Minutes to read at about 230 words a minute, at least 1 */
export function readingMinutes(html: string): number {
  return Math.max(1, Math.round(htmlToText(html).split(/\s+/).filter(Boolean).length / 230))
}

/** The series name a note's properties give, trimmed. Text only */
const seriesName = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 80) : '')

const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })

export interface ExtrasInput {
  /** Newest first, as the site lists them */
  posts: Page[]
  /** Every published page, for links back to a post */
  pages: Page[]
  frontmatters: ReadonlyMap<string, Record<string, unknown>>
  style: Pick<SiteStyle, 'readingTime' | 'views' | 'related' | 'backlinks' | 'header' | 'posts' | 'dates'> | null
  kind: SiteConfig['kind']
  /** The vault paths of notes that link to this one */
  linksTo(path: string): string[]
  /** The post slot's HTML (a note shown under every post), asked for once pages render */
  postSlot?(): string | undefined
}

/**
 * Works out every post's extras once for the whole site, then hands them out per page.
 * Data in a note's properties shows by itself (series, stage, updated); the rest are style settings
 */
export function blogExtras(o: ExtrasInput): (p: Page, root: string) => PostExtras {
  const { posts, frontmatters, style } = o
  // Series: oldest first, so part 1 is where it started
  const series = new Map<string, Page[]>()
  for (const p of [...posts].reverse()) {
    const name = seriesName(frontmatters.get(p.path)?.series)
    if (name) series.set(name, [...(series.get(name) ?? []), p])
  }
  const byPath = new Map(o.pages.map((p) => [p.path, p]))
  // For related posts: each tag's posts and each post's time, worked out once rather than per pair
  const time = new Map(posts.map((p) => [p, Date.parse(p.date!)]))
  const byTag = new Map<string, Page[]>()
  for (const p of posts) for (const t of new Set(p.tags)) byTag.set(t, [...(byTag.get(t) ?? []), p])
  // A short list under a post: years would leave mostly empty year cells, a table is too much
  const listed = (list: Page[], root: string) =>
    postList(list, root, !style || style.posts === 'table' || style.posts === 'years' || style.posts === 'columns' || style.posts === 'grid' ? 'rows' : style.posts, style?.views === 'show')
  return (p, root) => {
    if (!p.date) return NONE
    const out: PostExtras = { top: '', meta: [], before: '', after: '' }
    const fm = frontmatters.get(p.path) ?? {}
    // A garden note's stage (seedling, budding, evergreen, or any short word) and when it was last changed
    const stage = typeof fm.stage === 'string' ? fm.stage.trim().slice(0, 24) : ''
    if (stage) out.meta.push(`<span class="stage">${esc(stage.charAt(0).toUpperCase() + stage.slice(1))}</span>`)
    const updated = typeof fm.updated === 'string' && /^\d{4}-\d{2}-\d{2}/.test(fm.updated) && !Number.isNaN(Date.parse(fm.updated.slice(0, 10))) ? fm.updated.slice(0, 10) : ''
    if (updated > p.date && style?.dates !== 'hide') out.meta.push(`<span class="updated">Updated <time datetime="${updated}">${esc(day(updated))}</time></span>`)
    if (style?.readingTime === 'show') out.meta.push(`<span class="reading-time">${readingMinutes(p.html)} min read</span>`)
    if (style?.views === 'show') out.views = viewsMark(p.url)
    // With no header, a post still has a way back
    if (style?.header === 'none') out.top = `<p class="back"><a href="${root}${o.kind === 'blog' ? 'posts/' : ''}">← ${o.kind === 'blog' ? 'All posts' : 'Home'}</a></p>`
    const name = seriesName(fm.series)
    const parts = name ? (series.get(name) ?? []) : []
    if (parts.length > 1) {
      const at = parts.indexOf(p)
      out.before += `<nav class="series" aria-label="Series"><p class="series-head">Part ${at + 1} of ${parts.length} in <strong>${esc(name)}</strong></p><ol>${parts
        .map((x) => (x === p ? `<li><span aria-current="page">${esc(x.title)}</span></li>` : `<li><a href="${root}${x.url}">${esc(x.title)}</a></li>`))
        .join('')}</ol></nav>`
    }
    // The post slot: a note under every post, like an author card or a newsletter box made as a component
    const slot = o.postSlot?.()
    if (slot) out.after += `<div class="post-slot prose">${slot.replaceAll(ROOT_MARK, root)}</div>`
    if (style?.backlinks === 'show') {
      // Published pages that link here, never the home page or the post itself
      const from = [...new Set(o.linksTo(p.path))].flatMap((path) => byPath.get(path) ?? []).filter((x) => x !== p && x.url !== '')
      if (from.length) out.after += `<aside class="related backlinks" aria-label="Linked from"><h2 class="related-title">Linked from</h2>${listed(from.slice(0, 12), root)}</aside>`
    }
    if (style?.related === 'show' && p.tags.length) {
      // Most shared tags first, then the closest in time. Never the post itself or one already in its series
      // A tag on most posts (like "blog") says nothing about this one: it only counts when nothing rarer is shared
      const tags = [...new Set(p.tags)]
      const rare = tags.filter((t) => (byTag.get(t)?.length ?? 0) <= Math.max(8, posts.length / 2))
      const shared = new Map<Page, number>()
      for (const t of rare.length ? rare : tags) for (const x of byTag.get(t) ?? []) if (x !== p) shared.set(x, (shared.get(x) ?? 0) + 1)
      // The best three in one pass, not a sort of every candidate: more shared tags first, then the closest in time
      const at = time.get(p)!
      const list: { x: Page; n: number; d: number }[] = []
      for (const [x, n] of shared) {
        if (parts.includes(x)) continue
        const d = Math.abs(time.get(x)! - at)
        let i = list.length
        while (i > 0 && (n > list[i - 1]!.n || (n === list[i - 1]!.n && d < list[i - 1]!.d))) i--
        if (i >= 3) continue
        list.splice(i, 0, { x, n, d })
        if (list.length > 3) list.pop()
      }
      if (list.length)
        out.after += `<aside class="related" aria-label="Related posts"><h2 class="related-title">Related posts</h2>${listed(
          list.map((r) => r.x),
          root,
        )}</aside>`
    }
    return out
  }
}

/**
 * Which published notes link to a note, by the links a reader sees: a link written only
 * inside a %% comment %% doesn't count. `cleanLinks` holds what notes with comments link to
 * once those are gone
 */
export function publishedLinksTo(vault: Pick<Vault, 'backlinks' | 'resolveLink'>, cleanLinks: ReadonlyMap<string, string[]>): (path: string) => string[] {
  const resolves = (link: string, from: string, to: string) => {
    const t = link.split('#')[0]!.split('|')[0]!.trim()
    return !!t && (vault.resolveLink(t, from) ?? vault.resolveLink(stripExt(t), from)) === to
  }
  return (path) =>
    vault
      .backlinks(path)
      .map((b) => b.note.path)
      .filter((from) => !cleanLinks.has(from) || cleanLinks.get(from)!.some((l) => resolves(l, from, path)))
}

/** The RSS feed: the newest 50 posts */
export function rss(config: SiteConfig, posts: Page[]): string {
  const base = config.url ?? ''
  const abs = (u: string) => (base ? new URL(u, base).href : u)
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
<title>${esc(config.title)}</title>
<link>${esc(abs(''))}</link>
<description>${esc(config.description ?? '')}</description>
${posts
  .slice(0, 50)
  .map(
    (p) =>
      `<item><title>${esc(p.title)}</title><link>${esc(abs(p.url))}</link><guid>${esc(abs(p.url))}</guid><pubDate>${new Date(`${p.date}T12:00:00Z`).toUTCString()}</pubDate><description>${esc(p.description)}</description></item>`,
  )
  .join('\n')}
</channel></rss>
`
}
