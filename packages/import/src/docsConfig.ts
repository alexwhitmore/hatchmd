import { dirname, normalizePath } from '@hatch/vault'

/** Reading a docs site's JSON settings: Mintlify's docs.json and its navigation */

interface JsonFile {
  path: string
  data: Uint8Array
}

const dec = new TextDecoder()

export const json = (f: JsonFile | undefined): unknown => {
  if (!f) return null
  try {
    return JSON.parse(dec.decode(f.data)) as unknown
  } catch {
    return null
  }
}
export type Obj = Record<string, unknown>
export const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
export const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
export const s = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')

export function safeNormalize(p: string): string | null {
  try {
    return normalizePath(p) || null
  } catch {
    return null
  }
}

/** A JSON settings file with Mintlify's { "$ref": "./fr.json" } parts read in place. Adds the files it read to `read` */
export function readConfig(files: JsonFile[], config: JsonFile | undefined, read: Set<string>): Obj {
  const deref = (x: unknown, dir: string, depth: number): unknown => {
    if (Array.isArray(x)) return x.map((y) => deref(y, dir, depth))
    if (!x || typeof x !== 'object') return x
    const ref = s((x as Obj).$ref)
    if (ref && depth < 4) {
      const path = safeNormalize(`${dir}/${ref}`)
      if (path) read.add(path)
      return path ? deref(json(files.find((f) => f.path === path)), dirname(path), depth + 1) : null
    }
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, deref(v, dir, depth)]))
  }
  return obj(deref(json(config), config ? dirname(config.path) : '', 0))
}

/** Every page address a piece of navigation names */
const named = (x: unknown): string[] => (typeof x === 'string' ? [x] : Array.isArray(x) ? x.flatMap(named) : x && typeof x === 'object' ? Object.values(x).flatMap(named) : [])

/**
 * The one navigation to import. Languages and versions wrap it: take the default one (or
 * English, or the first). Products, dropdowns and anchors that hold their own tabs or groups
 * become tabs. Also returns the pages only the others name, and the other languages' codes,
 * whose translations stay out so they don't fill the sidebar with copies
 */
export function mintlifyNav(nav: unknown): { nav: Obj; others: string[]; languages: string[] } {
  const pickOne = (list: unknown[]) => obj(list.find((x) => obj(x).default === true) ?? list.find((x) => s(obj(x).language) === 'en') ?? list[0])
  let navObj = obj(nav)
  const others = new Set<string>()
  const languages: string[] = []
  for (let i = 0; i < 4; i++) {
    const list = arr(navObj.languages).length ? arr(navObj.languages) : arr(navObj.versions).length && !arr(navObj.tabs).length && !arr(navObj.groups).length ? arr(navObj.versions) : []
    if (!list.length) break
    const picked = pickOne(list)
    for (const o of list) {
      if (o === picked) continue
      for (const r of named(o)) others.add(r)
      if (s(obj(o).language)) languages.push(s(obj(o).language))
    }
    navObj = picked
  }
  for (const r of named(navObj)) others.delete(r)
  for (const key of ['products', 'dropdowns', 'anchors'] as const) {
    const list = arr(navObj[key])
    if (!arr(navObj.tabs).length && !arr(navObj.groups).length && list.length && list.every((x) => arr(obj(x).tabs).length || arr(obj(x).groups).length || arr(obj(x).pages).length)) {
      const label = key === 'products' ? 'product' : key === 'dropdowns' ? 'dropdown' : 'anchor'
      navObj = { ...navObj, [key]: [], tabs: list.flatMap((x) => (arr(obj(x).tabs).length ? arr(obj(x).tabs) : [{ tab: s(obj(x)[label]), groups: obj(x).groups, pages: obj(x).pages }])) }
    }
  }
  // A hidden tab's pages are published but not listed. A tab with a menu lists each menu item as a group
  if (arr(navObj.tabs).length) {
    const tabs = arr(navObj.tabs).filter((t) => obj(t).hidden !== true)
    const menu = (t: Obj) => {
      const items = arr(t.menu)
        .map(obj)
        .filter((m) => arr(m.groups).length || arr(m.pages).length)
      // One item with pages: its groups are the tab's own
      return items.length === 1 ? [...arr(items[0]!.groups), ...arr(items[0]!.pages)] : items.map((m) => ({ group: s(m.item), pages: [...arr(m.groups), ...arr(m.pages)] }))
    }
    navObj = { ...navObj, tabs: tabs.map((t) => (arr(obj(t).menu).length && !arr(obj(t).groups).length && !arr(obj(t).pages).length ? { ...obj(t), groups: menu(obj(t)) } : t)) }
  }
  return { nav: navObj, others: [...others], languages }
}

/**
 * The pages that are translations, of paths without their extension: in a folder named like a
 * language (fr, pt-br, zh-cn) at the top whose pages mostly match the top-level ones, or named
 * with the language before the extension (page.ja.mdx, page.zh-TW.mdx) beside page.mdx
 */
export function translations(paths: string[]): Set<string> {
  const all = new Set(paths)
  const top = new Set(paths.filter((p) => !/^[a-z]{2}(-[a-z]{2,4})?\//i.test(p)))
  const groups = new Map<string, string[]>()
  for (const p of paths) {
    const m = /^([a-z]{2}(?:-[a-z]{2,4})?)\/(.+)$/i.exec(p)
    if (m) groups.set(m[1]!, [...(groups.get(m[1]!) ?? []), m[2]!])
  }
  const folders = new Set([...groups].filter(([, rest]) => rest.length >= 2 && rest.filter((r) => top.has(r)).length * 2 >= rest.length).map(([dir]) => dir))
  return new Set(paths.filter((p) => folders.has(p.split('/')[0]!) || (/\.[a-z]{2}(-[a-z]{2,4})?$/i.test(p) && all.has(p.replace(/\.[a-z]{2}(-[a-z]{2,4})?$/i, '')))))
}

/** Mintlify's name, primary color, logos, navbar links and button, as a docs site's settings */
export function mintlifySettings(conf: Obj): {
  title: string
  accent?: string
  logo?: string
  logoDark?: string
  links?: { label: string; url: string; primary?: boolean }[]
  redirects?: { from: string; to: string }[]
  favicon?: string
  footer?: { links: { label: string; url: string }[] }
} {
  const site: ReturnType<typeof mintlifySettings> = { title: s(conf.name) }
  const accent = s(obj(conf.colors).primary)
  if (/^#[0-9a-f]{6}$/i.test(accent)) site.accent = accent
  const logo = conf.logo
  const light = typeof logo === 'string' ? logo : s(obj(logo).light)
  const dark = typeof logo === 'string' ? '' : s(obj(logo).dark)
  if (light) site.logo = light.replace(/^\//, '')
  if (dark && dark !== light) site.logoDark = dark.replace(/^\//, '')
  const navbar = obj(conf.navbar)
  const links: NonNullable<typeof site.links> = []
  for (const l of arr(navbar.links).length ? arr(navbar.links) : arr(conf.topbarLinks)) {
    const o = obj(l)
    const label = s(o.label) || s(o.name)
    const url = s(o.href) || s(o.url)
    if (label && url) links.push({ label, url })
  }
  const cta = obj(navbar.primary).href ? obj(navbar.primary) : obj(conf.topbarCtaButton)
  if (s(cta.href) || s(cta.url)) links.push({ label: s(cta.label) || s(cta.name) || 'Get started', url: s(cta.href) || s(cta.url), primary: true })
  if (links.length) site.links = links.slice(0, 6)
  const icon = s(conf.favicon) || s(obj(conf.favicon).light)
  if (icon) site.favicon = icon.replace(/^\//, '')
  // The footer: social profiles, then link columns, flattened into one row of links
  const foot = obj(conf.footer)
  const socials = Object.entries({ ...obj(conf.footerSocials), ...obj(foot.socials) }).flatMap(([k, v]) => (s(v) ? [{ label: k === 'x' ? 'X' : k[0]!.toUpperCase() + k.slice(1), url: s(v) }] : []))
  const columns = arr(foot.links).flatMap((col) => arr(obj(col).items).map((i) => ({ label: s(obj(i).label), url: s(obj(i).href) })))
  const footLinks = [...columns, ...socials].filter((l) => l.label && l.url)
  if (footLinks.length) site.footer = { links: footLinks.slice(0, 24) }
  // Old addresses the site already sends on. Wildcards (/old/:slug*) have no one page to point to
  const redirects = arr(conf.redirects)
    .map((r) => ({ from: s(obj(r).source), to: s(obj(r).destination) }))
    .filter((r) => r.from && r.to && !/[:*]/.test(r.from + r.to.replace(/^https?:/, '')))
  if (redirects.length) site.redirects = redirects
  return site
}

/**
 * A name for a site that doesn't set one: its home page's title ("Next.js Docs"), unless that
 * is a word any site could use ("Introduction"), then the name its README opens with, else none
 */
export function siteName(homeTitle: string, readme: string | null, layouts: string[] = []): string {
  if (homeTitle && !/^(introduction|intro|overview|home|welcome|index|docs|documentation|getting started|get started|quick ?start)$/i.test(homeTitle.trim())) return homeTitle
  // The page title the app adds to every page: template: '%s | Ark UI'
  for (const code of layouts) {
    const t = /template:\s*['"`]%s\s*[|·–-]\s*([^'"`]+)['"`]/.exec(code)?.[1]?.trim()
    if (t && !t.includes('${')) return t
  }
  // Whichever comes first: a top heading, or a logo's alt text
  const m = readme ? [/^#\s+(.+)$/m.exec(readme), /<img[^>]*\balt="([^"]+)"/.exec(readme)].filter((x) => x !== null).toSorted((a, b) => a.index - b.index)[0] : undefined
  // "[SWR website](https://…)" → SWR
  const name = m
    ? m[1]!
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\s+(website|docs|documentation|site)$/i, '')
        .trim()
    : ''
  if (name && !/^(banner|logo|hero|cover|header)$/i.test(name)) return name
  // A README that opens with a banner: its link to the docs, [Documentation](https://fumadocs.dev) gives Fumadocs
  const site = readme && /\[(?:documentation|docs|website)\]\(https?:\/\/(?:www\.|docs\.)?([a-z0-9-]+)\.[a-z.]+\/?\)/i.exec(readme)?.[1]
  return site ? site[0]!.toUpperCase() + site.slice(1) : ''
}
