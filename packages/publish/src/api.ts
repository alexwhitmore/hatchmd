import { coerceProperty, type Frontmatter, type FrontmatterValue, type PropertyTypes } from '@hatch/markdown'
import type { Page } from './templates.ts'

/**
 * A read-only content API, as plain files, so it works on any host:
 *
 *   api/pages.json                  every page: address, title, date, tags, typed properties
 *   api/pages/<address>index.json   one page, with its Markdown and HTML too
 *
 * Built only when the owner turns it on (`api: true` in the site settings),
 * because it hands out every published page's properties, not just what the
 * pages show. Never on careers sites, whose job notes hold hiring details. A
 * Hatch server lets any site read it (CORS) when the site is public.
 *
 * What goes out is what the site shows, plus properties: comments, HTML
 * comments, collections and forms are left out, and a [[link]] to a note
 * that isn't published becomes its plain name, in properties too. Properties
 * come back as their declared types (.obsidian/types.json). Links in
 * `markdown` are absolute when the site has an address and relative to the
 * site's root otherwise; links in `html` are relative to the page's own
 * address. A slide deck has no `markdown` (null), only its slides as `html`.
 */

/** Properties that only steer publishing, or that are already given resolved (cover) */
const LEFT_OUT = new Set(['publish', 'noindex', 'robots', 'cover', 'image'])
const WIKI = /\[\[([^\]|\n]+?)(?:\|([^\]\n]*))?\]\]/g

/** Where one page's JSON goes: "projects/cabin/" is api/pages/projects/cabin/index.json, home is api/pages/index.json */
const pageJsonPath = (url: string) => `api/pages/${url}index.json`

export interface ContentApiOptions {
  site: { title: string; url?: string }
  types: PropertyTypes
  /** The page's properties, read with its comments taken out */
  properties(p: Page): Frontmatter
  /** The page as Markdown, as the site shows it */
  markdown(p: Page): string | null
  /** A [[link]] target's address on the site, or null when it isn't published */
  link(target: string, from: string): string | null
}

export function contentApi(pages: Page[], o: ContentApiOptions): Map<string, string> {
  const files = new Map<string, string>()
  const list = []
  for (const p of [...pages].sort((a, b) => a.url.localeCompare(b.url))) {
    const links = (s: string) =>
      s.replace(WIKI, (_, target: string, alias?: string) => {
        const t = target.trim().split('#')[0]!
        const name = alias?.trim() || t.split('/').pop()!.replace(/\.md$/i, '')
        const url = o.link(t, p.path)
        return url === null ? name : url
      })
    const clean = (v: FrontmatterValue): FrontmatterValue => (typeof v === 'string' ? links(v).trim() : Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? links(x) : x)) : v)
    const data: Record<string, FrontmatterValue> = {}
    for (const [k, v] of Object.entries(o.properties(p))) {
      if (v === undefined || LEFT_OUT.has(k.toLowerCase())) continue
      const type = o.types[k]
      const c = type ? coerceProperty(v, type) : null
      data[k] = clean(c?.ok ? c.value : v)
    }
    const meta = { url: p.url, title: p.title, description: p.description, date: p.date, tags: p.tags, kind: p.kind, cover: p.cover, data, json: pageJsonPath(p.url) }
    list.push(meta)
    files.set(meta.json, JSON.stringify({ ...meta, markdown: o.markdown(p), html: p.html }))
  }
  files.set('api/pages.json', JSON.stringify({ title: o.site.title, ...(o.site.url ? { url: o.site.url } : {}), pages: list }))
  return files
}
