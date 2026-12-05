import { labelOf } from './mdxText.ts'

/*
 * Sidebars written in a site's JavaScript config: VitePress (.vitepress/config) and Starlight
 * (astro.config). The config isn't run. Its sidebar is read as a plain literal (objects, arrays,
 * strings, numbers), and anything computed is skipped. The result has the shape of Mintlify's
 * navigation, so one walker places the pages for every tool.
 */

type Lit = string | number | boolean | null | Lit[] | { [k: string]: Lit }

/** A JavaScript literal starting at `at`, and where it ends. Code it can't read is null */
function literal(src: string, at: number, depth = 0): { value: Lit; end: number } {
  let i = at
  const ws = () => {
    for (;;) {
      while (i < src.length && /\s/.test(src[i]!)) i++
      if (src.startsWith('//', i)) i = src.includes('\n', i) ? src.indexOf('\n', i) : src.length
      else if (src.startsWith('/*', i)) i = src.includes('*/', i) ? src.indexOf('*/', i) + 2 : src.length
      else return
    }
  }
  ws()
  const c = src[i]
  if (depth > 40 || c === undefined) return { value: null, end: i }
  if (c === '"' || c === "'" || c === '`') {
    let out = ''
    for (i++; i < src.length && src[i] !== c; i++) {
      if (src[i] === '\\') i++
      if (c === '`' && src.startsWith('${', i)) return { value: null, end: skip(src, at) }
      out += src[i] ?? ''
    }
    return { value: out, end: i + 1 }
  }
  if (c === '[' || c === '{') {
    const list: Lit[] = []
    const o: Record<string, Lit> = {}
    i++
    for (;;) {
      ws()
      if (i >= src.length) return { value: c === '[' ? list : o, end: i }
      if (src[i] === (c === '[' ? ']' : '}')) return { value: c === '[' ? list : o, end: i + 1 }
      if (src.startsWith('...', i)) i += 3
      if (c === '[') {
        const v = literal(src, i, depth + 1)
        list.push(v.value)
        i = v.end
      } else {
        const k = /^(?:"([^"]*)"|'([^']*)'|([\w$-]+))\s*/.exec(src.slice(i, i + 200))
        if (!k) return { value: o, end: skip(src, at) }
        i += k[0].length
        const key = k[1] ?? k[2] ?? k[3]!
        if (src[i] === ':') {
          const v = literal(src, i + 1, depth + 1)
          o[key] = v.value
          i = v.end
        } else o[key] = null
      }
      ws()
      if (src[i] === ',') i++
      else if (src[i] !== (c === '[' ? ']' : '}')) i = skipTo(src, i, c === '[' ? ']' : '}')
    }
  }
  const word = /^(-?\d+(?:\.\d+)?|true|false|null)\b/.exec(src.slice(i, i + 40))
  if (word) return { value: word[1] === 'true' ? true : word[1] === 'false' ? false : word[1] === 'null' ? null : Number(word[1]), end: i + word[0].length }
  return { value: null, end: skip(src, i) }
}

/** Past an expression it can't read: to the next comma or close at its own depth */
function skip(src: string, from: number): number {
  let d = 0
  for (let i = from; i < src.length; i++) {
    const ch = src[i]!
    if (ch === '"' || ch === "'" || ch === '`') {
      for (i++; i < src.length && src[i] !== ch; i++) if (src[i] === '\\') i++
    } else if ('([{'.includes(ch)) d++
    else if (')]}'.includes(ch)) {
      if (d === 0) return i
      d--
    } else if (ch === ',' && d === 0) return i
  }
  return src.length
}
const skipTo = (src: string, from: number, close: string) => {
  const end = skip(src, from)
  return src[end] === ',' ? end + 1 : src[end] === close ? end : end + 1
}

/** What a module exports by default, like a Fumadocs meta.ts: export default { title, pages } */
export function exportDefault(src: string): Lit {
  const m = /\bexport\s+default\s+(?:[\w.]+\s*\()?/.exec(src)
  return m ? literal(src, m.index + m[0].length).value : null
}

/** The value written for a name: `name: value` or `const name = value`, following a name that refers to a const */
export function findValue(src: string, name: string, seen = 0): Lit {
  const m = new RegExp(`(?:\\b(?:const|let|var)\\s+${name}\\b[^=\\n]*=|[{,\\s]${name}\\s*:)\\s*`).exec(src)
  if (!m) return null
  const at = m.index + m[0].length
  const ref = /^([A-Za-z_$][\w$]*)\s*[,}\n]/.exec(src.slice(at, at + 80))
  if (ref && !/^(true|false|null)$/.test(ref[1]!) && seen < 3) return findValue(src, ref[1]!, seen + 1)
  return literal(src, at).value
}

export type Nav = string | { group: string; pages: Nav[] }
const asObj = (v: Lit | undefined): Record<string, Lit> => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
const str = (v: Lit | undefined) => (typeof v === 'string' ? v : '')
/** A link inside the site as a page address: /guide/intro.html → guide/intro */
const route = (link: string) =>
  /^[a-z]+:|^\/\//i.test(link)
    ? ''
    : link
        .replace(/[#?].*$/, '')
        .replace(/^\.?\//, '')
        .replace(/\.(html|md)$/, '')
        .replace(/\/$/, '')
        .replace(/(^|\/)index$/, '') || '.'
const titled = (key: string) =>
  labelOf(
    key
      .replace(/^\/|\/$/g, '')
      .split('/')
      .pop()!,
  )

/** VitePress: one list of groups, or a list for each part of the site (each a tab) */
export function vitepressNav(sidebar: Lit): { tabs?: { tab: string; groups: Nav[] }[]; groups?: Nav[] } {
  const item = (v: Lit): Nav[] => {
    const o = asObj(v)
    const pages = Array.isArray(o.items) ? o.items.flatMap(item) : []
    const link = str(o.link) ? route(str(o.link)) : ''
    const own = link && link !== '.' ? [link] : link === '.' ? [''] : []
    if (pages.length) return [{ group: str(o.text) || 'Pages', pages: [...own, ...pages] }]
    return own
  }
  if (Array.isArray(sidebar)) return { groups: sidebar.flatMap(item) }
  const parts = Object.entries(asObj(sidebar)).map(([key, list]) => ({
    tab: titled(key) || 'Docs',
    groups: (Array.isArray(list) ? list : asObj(list).items && Array.isArray(asObj(list).items) ? (asObj(list).items as Lit[]) : []).flatMap(item),
  }))
  return { tabs: parts.filter((p) => p.groups.length) }
}

/**
 * Starlight: slugs, links, groups with items, and folders it lists by itself (autogenerate),
 * which `folder` fills in from the pages
 */
export function starlightNav(sidebar: Lit, folder: (dir: string) => Nav[]): { groups: Nav[] } {
  const item = (v: Lit): Nav[] => {
    if (typeof v === 'string') return [route(v)]
    const o = asObj(v)
    const auto = str(asObj(o.autogenerate).directory)
    const pages = Array.isArray(o.items) ? o.items.flatMap(item) : auto ? folder(auto.replace(/^\/|\/$/g, '')) : null
    if (pages) return str(o.label) ? [{ group: str(o.label), pages }] : pages
    const r = str(o.slug) ? route(str(o.slug)) : str(o.link) ? route(str(o.link)) : ''
    return r ? [r === '.' ? '' : r] : []
  }
  return { groups: Array.isArray(sidebar) ? sidebar.flatMap(item) : [] }
}

/** Docusaurus sidebars.js: each sidebar a tab when there are several. Doc ids, categories and folders it lists by itself */
export function docusaurusNav(src: string, folder: (dir: string) => Nav[]): { tabs?: { tab: string; groups: Nav[] }[]; groups?: Nav[] } {
  let value = exportDefault(src)
  if (!value || typeof value !== 'object') value = findValue(src, 'sidebars')
  if (!value || typeof value !== 'object') {
    const m = /module\.exports\s*=\s*/.exec(src)
    value = m ? literal(src, m.index + m[0].length).value : null
  }
  const item = (v: Lit): Nav[] => {
    if (typeof v === 'string') return [route(v)]
    const o = asObj(v)
    const type = str(o.type)
    if (type === 'doc' || type === 'ref') return str(o.id) ? [route(str(o.id))] : []
    if (type === 'autogenerated') return folder(str(o.dirName).replace(/^\.\/?|\/$/g, ''))
    if (type === 'category' || Array.isArray(o.items)) {
      const link = asObj(o.link)
      const own = str(link.type) === 'doc' && str(link.id) ? [route(str(link.id))] : []
      return [{ group: str(o.label) || 'Pages', pages: [...own, ...(Array.isArray(o.items) ? o.items.flatMap(item) : [])] }]
    }
    // The shorthand { 'Category name': ['doc-a', 'doc-b'] }
    const keys = Object.keys(o).filter((k) => Array.isArray(o[k]))
    if (!type && keys.length) return keys.map((k) => ({ group: k, pages: (o[k] as Lit[]).flatMap(item) }))
    return []
  }
  const list = (v: Lit): Nav[] => (Array.isArray(v) ? v.flatMap(item) : item(v))
  const sidebars = Object.entries(asObj(value)).filter(([, v]) => v && typeof v === 'object')
  if (sidebars.length === 1) return { groups: list(sidebars[0]![1]) }
  return { tabs: sidebars.map(([k, v]) => ({ tab: titled(k), groups: list(v) })).filter((t) => t.groups.length) }
}

/**
 * A site's look from its own config and CSS, for a site that didn't set it some other way: the logo a
 * VitePress, Starlight or Docusaurus config names (logo: '/logo.svg', { light, dark }, { src, srcDark }),
 * looked for in public/ first, then anywhere its path ends, and the brand color its CSS sets
 * (--vp-c-brand-1, --ifm-color-primary, --sl-color-accent) when written as #rrggbb
 */
export function configBrand(
  site: { title?: string; logo?: string; logoDark?: string; accent?: string },
  out: Map<string, Uint8Array>,
  assets: Map<string, string>,
  src: string,
  files: { path: string; data: Uint8Array }[],
): void {
  const v = src ? findValue(src, 'logo') : null
  const pick = (p: Lit | undefined) => {
    if (typeof p !== 'string' || !/\.(svg|png|jpe?g|webp|gif|avif)$/i.test(p) || /^[a-z]+:/i.test(p)) return undefined
    const q = p.replace(/^\.?\//, '')
    return files.find((f) => f.path.endsWith(`public/${q}`) || f.path.endsWith(`static/${q}`)) ?? files.find((f) => f.path === q || f.path.endsWith(`/${q}`))
  }
  const o = v && typeof v === 'object' && !Array.isArray(v) ? v : {}
  const layout = v ? {} : layoutLogo(files)
  const found = { logo: pick(typeof v === 'string' ? v : (o.light ?? o.src)), logoDark: pick(o.dark ?? o.srcDark), ...layout }
  if (!site.title && 'name' in layout && layout.name) site.title = layout.name
  for (const k of ['logo', 'logoDark'] as const) {
    const f = found[k]
    if (!f || site[k]) continue
    const to = `assets/${f.path.split('/').pop()}`
    site[k] = to
    out.set(to, f.data)
    assets.set(to, to)
  }
  if (site.accent) return
  const dec = new TextDecoder()
  for (const f of files) {
    if (!/\.(css|scss)$/i.test(f.path) || /node_modules/.test(f.path)) continue
    const css = dec.decode(f.data)
    // Fumadocs themes set --color-fd-primary, or --primary as shadcn/ui does
    const decl = /--(?:vp-c-brand-1|vp-c-brand|ifm-color-primary|sl-color-accent|color-fd-primary|primary)\s*:\s*([^;}]+);?[ \t]*(?:\/\*\s*(#[0-9a-f]{3,6})\b)?/i.exec(css)
    const raw = decl?.[1]
    // One level of var(--x), from the same file or another: hsl(var(--site-primary-hue-saturation) 30%)
    const lookup = (name: string) =>
      [css, ...files.filter((g) => g !== f && /\.css$/i.test(g.path)).map((g) => dec.decode(g.data))].map((t) => new RegExp(`${name}\\s*:\\s*([^;}]+)`).exec(t)?.[1]?.trim()).find(Boolean)
    const hex = raw && cssHex(raw.replace(/\/\*.*?\*\//g, '').replace(/var\(\s*(--[\w-]+)\s*\)/g, (all, name: string) => lookup(name) ?? all))
    // A color from a package that isn't here can still be named in a comment beside it: var(--brand-600); /* #009aaa */
    const named = hex || (decl?.[2] ? cssHex(decl[2]) : null)
    if (named) return void (site.accent = named)
  }
}

const decode = new TextDecoder()

/**
 * Fumadocs sets its logo in JSX (layout.shared.tsx or layout.config.tsx): images imported from files with logo in
 * their path. One named for dark or white is the dark mode logo, the first other one the light. Their alt text is the site's name
 */
function layoutLogo(files: { path: string; data: Uint8Array }[]): { name?: string; logo?: { path: string; data: Uint8Array }; logoDark?: { path: string; data: Uint8Array } } {
  const layout = files.find((f) => /(^|\/)layout\.(shared|config)\.[jt]sx?$/.test(f.path) && !f.path.includes('node_modules'))
  if (!layout) return {}
  const dir = layout.path.split('/').slice(0, -1)
  const resolve = (rel: string) => {
    const parts = [...dir]
    for (const seg of rel.split('/')) seg === '..' ? parts.pop() : seg !== '.' && parts.push(seg)
    return files.find((f) => f.path === parts.join('/'))
  }
  const text = decode.decode(layout.data)
  const imported = [...text.matchAll(/import\s+\w+\s+from\s+["'](\.{1,2}\/[^"']*logo[^"']*\.(?:svg|png|jpe?g|webp))["']/gi)].map((m) => m[1]!)
  const dark = imported.find((p) => /dark|white/i.test(p.split('/').pop()!))
  const light = imported.find((p) => p !== dark && !/mark|icon/i.test(p.split('/').pop()!)) ?? imported.find((p) => p !== dark)
  // The logo's alt text names the site
  const name = imported.length ? /<(?:Image|img)\b[^>]*\balt=["']([^"']+)["']/.exec(text)?.[1] : undefined
  return { ...(name ? { name } : {}), ...(light && resolve(light) ? { logo: resolve(light) } : {}), ...(dark && resolve(dark) ? { logoDark: resolve(dark) } : {}) }
}

/** A CSS color written as #rgb, #rrggbb, rgb() or hsl(), as #rrggbb. Anything else is null */
export function cssHex(value: string): string | null {
  const v = value.trim().toLowerCase()
  const h = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(v)?.[1]
  if (h) return `#${h.length === 3 ? h.replace(/./g, '$&$&') : h}`
  const m = /^(rgba?|hsla?)\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%?[\s,]+([\d.]+)%?\s*(?:[,/]\s*[\d.]+%?\s*)?\)$/.exec(v)
  if (!m) return null
  const [a, b, c] = [Number(m[2]), Number(m[3]), Number(m[4])]
  const rgb = m[1]!.startsWith('rgb')
    ? [a, b, c]
    : ((s: number, l: number) => {
        const k = (n: number) => (n + a / 30) % 12,
          t = s * Math.min(l, 1 - l)
        return [0, 8, 4].map((n) => 255 * (l - t * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))))
      })(b / 100, c / 100)
  return `#${rgb
    .map((x) =>
      Math.round(Math.max(0, Math.min(255, x)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
}
