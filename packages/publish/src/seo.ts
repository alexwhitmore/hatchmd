import { esc } from '@hatch/text'
import type { Page, Shell } from './templates.ts'

/**
 * What search engines and link previews read: canonical address, Open Graph
 * and Twitter tags, and structured data. Addresses only become absolute when
 * the site has a public address (`url` in its settings): without one, only
 * the tags that work with relative paths are written.
 */

export interface SeoInput {
  site: Shell['site'] & { url?: string }
  /** Site-relative address of this page ('' for home), or null for pages with no address (404) */
  path: string | null
  title: string
  description: string
  page?: Page
  noindex?: boolean
}

const abs = (base: string | undefined, rel: string) => {
  if (!base) return null
  try {
    return new URL(rel, base.endsWith('/') ? base : `${base}/`).href
  } catch {
    return null
  }
}

/** JSON for a script tag: "</" can't close the tag early */
const jsonForScript = (v: unknown) =>
  JSON.stringify(v)
    .replace(/</g, '\\u003c')
    .replace(/[\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16)}`)

export function seoTags(s: SeoInput): string {
  const { site, page } = s
  const url = s.path === null ? null : abs(site.url, s.path)
  const own = page?.cover || page?.card
  const image = own || site.image ? abs(site.url, (own || site.image)!) : null
  const video = page?.video ? abs(site.url, page.video) : null
  const description = s.description.trim().slice(0, 300)
  const article = page?.kind === 'post' || (page?.kind === 'page' && !!page.date)
  const tags: string[] = []
  const meta = (attr: 'name' | 'property', key: string, value: string | null | undefined) => {
    if (value) tags.push(`<meta ${attr}="${key}" content="${esc(value)}">`)
  }

  if (s.noindex || page?.noindex) tags.push('<meta name="robots" content="noindex">')
  if (url) tags.push(`<link rel="canonical" href="${esc(url)}">`)
  meta('property', 'og:site_name', site.title)
  meta('property', 'og:title', s.title)
  meta('property', 'og:description', description)
  meta('property', 'og:type', article ? 'article' : 'website')
  meta('property', 'og:url', url)
  meta('property', 'og:image', image)
  // Link previews that play video (Slack, Discord, iMessage) fetch it with byte ranges, which site hosting answers
  if (video) {
    meta('property', 'og:video', video)
    if (video.startsWith('https:')) meta('property', 'og:video:secure_url', video)
    meta('property', 'og:video:type', 'video/mp4')
  }
  if (article && page?.date) meta('property', 'article:published_time', page.date)
  for (const t of page?.tags.slice(0, 6) ?? []) meta('property', 'article:tag', t)
  meta('name', 'twitter:card', image ? 'summary_large_image' : 'summary')
  meta('name', 'twitter:title', s.title)
  meta('name', 'twitter:description', description)
  meta('name', 'twitter:image', image)
  if (site.author) meta('name', 'author', site.author)

  // Structured data: the site on its home page, an article on dated pages
  const data: Record<string, unknown>[] = []
  if (s.path === '' && site.url)
    data.push({ '@context': 'https://schema.org', '@type': 'WebSite', name: site.title, url: abs(site.url, ''), ...(site.description ? { description: site.description } : {}) })
  if (article && page) {
    data.push({
      '@context': 'https://schema.org',
      '@type': page.kind === 'post' ? 'BlogPosting' : 'Article',
      headline: s.title.slice(0, 110),
      ...(description ? { description } : {}),
      ...(page.date ? { datePublished: page.date } : {}),
      ...(site.author ? { author: { '@type': 'Person', name: site.author } } : {}),
      ...(image ? { image } : {}),
      ...(url ? { mainEntityOfPage: url } : {}),
      ...(page.tags.length ? { keywords: page.tags.join(', ') } : {}),
    })
  }
  for (const d of data) tags.push(`<script type="application/ld+json">${jsonForScript(d)}</script>`)
  return tags.join('\n')
}

/** robots.txt: everything may be crawled, and here's the sitemap */
export function robotsTxt(siteUrl: string | undefined): string {
  const map = abs(siteUrl, 'sitemap.xml')
  return `User-agent: *\nAllow: /\n${map ? `Sitemap: ${map}\n` : ''}`
}

/** Text for a Markdown link label: brackets and backslashes escaped, on one line */
const mdLabel = (s: string) =>
  s
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\[\]]/g, '\\$&')

/**
 * llms.txt (llmstxt.org): the site for AI agents, as a Markdown list of its
 * pages. Pages marked noindex stay out, like in the sitemap.
 */
export interface LlmsSections {
  /** Top-level folders, each listed under its own heading, with its own llms-full.txt when it has one */
  groups: { label: string; pages: Pick<Page, 'title' | 'url' | 'description' | 'noindex' | 'deck'>[]; full?: string }[]
  /** Every page in one file */
  full: string
  /** The agent skill's index, when the site has one (agentSkill.ts) */
  skill?: string
}

export function llmsTxt(
  site: { title: string; description: string; url?: string },
  pages: Pick<Page, 'title' | 'url' | 'description' | 'noindex' | 'deck'>[],
  path: (p: Pick<Page, 'url' | 'deck'>) => string = (p) => p.url,
  sections?: LlmsSections,
): string {
  const link = (url: string) => abs(site.url, url) ?? `./${url}`
  const lines = [`# ${site.title.replace(/\s+/g, ' ').trim() || 'Site'}`, '']
  if (site.description.trim()) lines.push(`> ${site.description.replace(/\s+/g, ' ').trim()}`, '')
  if (sections) lines.push(`Every page in one file: [llms-full.txt](${link(sections.full)})`, '')
  if (sections?.skill)
    lines.push(
      `Agent skill for these docs: [${sections.skill}](${link(sections.skill)}). Install it with \`npx skills add ${link('')
        .replace(/^https?:\/\//, '')
        .replace(/\/$/, '')}\`.`,
      '',
    )
  const item = (p: Pick<Page, 'title' | 'url' | 'description' | 'deck'>) => {
    const about = p.description?.replace(/\s+/g, ' ').trim()
    return `- [${mdLabel(p.title) || 'Untitled'}](${link(path(p))})${about ? `: ${about}` : ''}`
  }
  // Pages outside the folders first, then each folder under its own name
  const grouped = new Set(sections?.groups.flatMap((g) => g.pages) ?? [])
  const loose = pages.filter((p) => !p.noindex && !grouped.has(p))
  if (loose.length || !sections) lines.push('## Pages', '', ...loose.map(item), '')
  for (const g of sections?.groups ?? []) {
    const listed = g.pages.filter((p) => !p.noindex)
    if (!listed.length) continue
    lines.push(`## ${mdLabel(g.label) || 'Pages'}`, '')
    if (g.full) lines.push(`- [All of ${mdLabel(g.label)} in one file](${link(g.full)})`)
    lines.push(...listed.map(item), '')
  }
  return `${lines.join('\n').replace(/\n+$/, '')}\n`
}
