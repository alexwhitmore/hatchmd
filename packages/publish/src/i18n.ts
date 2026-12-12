import { normalizePath, type NoteMeta, type Vault } from '@hatch/vault'
import type { SiteConfig } from './config.ts'
import type { BuiltSite } from './buildTypes.ts'
import { esc } from '@hatch/text'
import { hash10 } from './fingerprint.ts'
import { siteWords, translatePage, translateScript } from './siteWords.ts'

/**
 * Sites in more than one language (site.json `languages`, the first is the default). A translation is a note beside
 * the original with the language before `.md` (`Guide.ja.md`), or the same path under a folder named for the
 * language at the top of a published folder (`Docs/ja/Guide.md`). The default language builds at the site's root,
 * each other one under its code (`/ja/guide/`), from the same notes with each translated note's words in place.
 * A page with no translation yet shows the original, asks search engines to skip it and names the original as the
 * page to index. Every page says its language, lists the others for search engines, and has a menu to switch.
 *
 * The idea of a file per language beside the original, and of falling back to it, is from Fumadocs and Starlight.
 */

/** Where the header's language menu goes: templates.ts and docsTheme.ts put it before the light and dark switch */
export const LANG_MARK = '<!--hatch-languages-->'

/** The script every demo page loads, the same in every language */
const FRAME_SCRIPT = 'frames/hb-frame.js'
const CODE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i

/** The site's languages, lower case, without repeats or ones that aren't language codes. Fewer than two: none */
export function siteLanguages(config: Pick<SiteConfig, 'languages'>): string[] {
  const out: string[] = []
  for (const c of Array.isArray(config.languages) ? config.languages : []) {
    const code = typeof c === 'string' ? c.trim().toLowerCase() : ''
    if (CODE.test(code) && !out.includes(code)) out.push(code)
  }
  return out.length > 1 ? out.slice(0, 30) : []
}

/** Whether a build goes through buildLanguages: more than one language, one that isn't English, or words of its own */
export function needsLanguages(config: Pick<SiteConfig, 'languages' | 'words'>): boolean {
  const first = Array.isArray(config.languages) && typeof config.languages[0] === 'string' ? config.languages[0].trim().toLowerCase() : ''
  return siteLanguages(config).length > 1 || (CODE.test(first) && first !== 'en' && !first.startsWith('en-')) || !!(config.words && Object.keys(config.words).length)
}

/** A language's own name for itself, like 日本語 for ja, or its code when the runtime doesn't know it */
export function languageName(code: string): string {
  try {
    const name = new Intl.DisplayNames([code], { type: 'language' }).of(code)
    return name && name.toLowerCase() !== code ? name.charAt(0).toLocaleUpperCase(code) + name.slice(1) : code
  } catch {
    return code
  }
}

/** The note a translation translates, and into which language. Null for a note that isn't a translation */
export function translationOf(path: string, codes: readonly string[], folders: readonly string[]): { of: string; code: string } | null {
  const dot = /^(.*)\.([a-z]{2,3}(?:-[a-z0-9]{2,8})*)\.md$/i.exec(path)
  if (dot && codes.includes(dot[2]!.toLowerCase())) return { of: `${dot[1]}.md`, code: dot[2]!.toLowerCase() }
  for (const f of folders.length ? folders : ['']) {
    const base = f ? `${f}/` : ''
    if (!path.startsWith(base)) continue
    const rest = path.slice(base.length)
    const slash = rest.indexOf('/')
    if (slash > 0 && codes.includes(rest.slice(0, slash).toLowerCase())) return { of: base + rest.slice(slash + 1), code: rest.slice(0, slash).toLowerCase() }
  }
  return null
}

/** The note with a property added in front of its own, unless it sets that one itself */
function withProperty(text: string, name: string, value: string | true): string {
  const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  if (!value || (head && new RegExp(`^${name}:`, 'm').test(head[1]!))) return text
  const line = `${name}: ${value === true ? 'true' : JSON.stringify(value)}\n`
  return head ? text.replace(/^---\r?\n/, `---\n${line}`) : `---\n${line}---\n${text}`
}

/**
 * The vault as one language's build sees it. Translations of other languages and of this one are hidden; a note this
 * language translates shows the translation at the original's path, so addresses, links and the sidebar line up
 * between languages. `code` null is the default language: only the hiding. `missing` collects notes shown untranslated
 */
function languageVault(vault: Vault, codes: readonly string[], folders: readonly string[], code: string | null): { vault: Vault; missing: Set<string> } {
  const translated = new Map<string, NoteMeta>()
  const hidden = new Set<string>()
  for (const n of vault.allNotes()) {
    const t = translationOf(n.path, codes, folders)
    if (!t) continue
    hidden.add(n.path)
    if (t.code === code) translated.set(t.of, n)
  }
  const missing = new Set<string>()
  if (!hidden.size) return { vault, missing }
  const shown = (n: NoteMeta): NoteMeta => {
    const t = translated.get(n.path)
    return t ? { ...t, path: n.path, name: n.name, folder: n.folder } : n
  }
  const own = vault.allNotes().filter((n) => !hidden.has(n.path))
  if (code) for (const n of own) if (!translated.has(n.path)) missing.add(n.path)
  const overlay = new Proxy(vault, {
    get(target, prop) {
      if (prop === 'allNotes') return () => own.map(shown)
      if (prop === 'get')
        return (p: string) => {
          const k = key(p)
          if (hidden.has(k)) return undefined
          const n = target.get(p)
          return n ? shown(n) : n
        }
      if (prop === 'read')
        return async (p: string) => {
          const k = key(p)
          const t = translated.get(k)
          // A translation sorts in the sidebar as its original does, so every language lists pages in the same order
          if (t) return withProperty(await target.read(t.path), 'sort_title', target.get(k)?.title ?? '')
          // A page shown untranslated asks search engines to skip it
          return code && missing.has(k) ? withProperty(await target.read(p), 'noindex', true) : target.read(p)
        }
      if (prop === 'resolveLink')
        return (t: string, from?: string) => {
          const hit = target.resolveLink(t, from)
          if (!hit || !hidden.has(hit)) return hit
          // A link written to a translation by name ([[Guide.ja]]) leads to the page it translates
          return translationOf(hit, codes, folders)?.of ?? null
        }
      const v = Reflect.get(target, prop, target) as unknown
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v
    },
  })
  return { vault: overlay, missing }
}

type Built = { code: string; site: BuiltSite; missing: Set<string> }

/**
 * Builds the site once per language and puts the builds together: the default at the root, each other one under its
 * code. `build` is the one-language build (site.ts)
 */
export async function buildLanguages(vault: Vault, config: SiteConfig, build: (vault: Vault, config: SiteConfig) => Promise<BuiltSite>): Promise<BuiltSite> {
  const one = Array.isArray(config.languages) && typeof config.languages[0] === 'string' && CODE.test(config.languages[0].trim()) ? config.languages[0].trim().toLowerCase() : 'en'
  const codes = siteLanguages(config).length ? siteLanguages(config) : [one]
  const folders = (config.folders ?? []).map(key).filter(Boolean)
  const url = config.url ? (config.url.endsWith('/') ? config.url : `${config.url}/`) : ''
  const builds: Built[] = []
  for (const [i, code] of codes.entries()) {
    // One language: nothing to hide or swap, only the site's words to put in it
    const lv = codes.length > 1 ? languageVault(vault, codes, folders, i ? code : null) : { vault, missing: new Set<string>() }
    // The agent skill is the site's, at its root: other languages' builds leave it out (their pages are in llms.txt there)
    const site = await build(lv.vault, { ...config, ...(url ? { url: i ? `${url}${code}/` : url } : {}), ...(i ? { skill: false } : {}) })
    builds.push({ code, site, missing: lv.missing })
  }
  const def = builds[0]!
  // Every demo's folder on the site, by the vault folder it's built from, across the languages; and every folder
  // the default build has under frames/ (a page may have its address there), so no new demo takes one
  const demoAt = new Map<string, string>()
  const demoDirs = new Set([...def.site.files.keys()].filter((f) => /^frames\/[^/]+\//.test(f)).map((f) => f.slice(0, f.indexOf('/', 7) + 1)))
  // Each page's address in every language, by note path
  const where = new Map<string, Map<string, string>>()
  for (const b of builds) for (const p of b.site.pages) (where.get(p.path) ?? where.set(p.path, new Map()).get(p.path)!).set(b.code, (b === def ? '' : `${b.code}/`) + p.url)
  const files = new Map<string, Uint8Array>()
  const dec = new TextDecoder()
  const enc = new TextEncoder()
  const warnings = [...def.site.warnings]
  const pages = [...def.site.pages]
  for (const b of builds) {
    const prefix = b === def ? '' : `${b.code}/`
    const byFile = new Map(b.site.pages.map((p) => [`${p.url}index.html`, p]))
    const words = siteWords(b.code, config)
    // Scripts in the language's words, under a name for their new content (fingerprint.ts)
    const renamed = new Map<string, string>()
    // Demos stay under the site's one frames/ folder, where the frames rules in _headers and the server reach them,
    // and their code is never put into other words. A demo built from the same vault folder as one already placed
    // is that one; a translation's own demo goes beside the others, under a name of its own
    const move = new Map<string, string>() // b's demo folder -> the site's
    const mine = new Set<string>() // folders b writes
    for (const [at, dir] of b.site.demos ?? []) {
      let to = demoAt.get(dir)
      if (!to) {
        to = b === def ? at : `${at.slice(0, -1)}-${b.code}/`
        if (b !== def) for (let i = 2; demoDirs.has(to); i++) to = `${at.slice(0, -1)}-${b.code}-${i}/`
        demoAt.set(dir, to)
        demoDirs.add(to)
        mine.add(to)
      }
      move.set(at, to)
    }
    const demoOf = (file: string) => [...move.keys()].find((at) => file.startsWith(at))
    const isDemo = (file: string) => file === FRAME_SCRIPT || !!demoOf(file)
    for (const [file, data] of b.site.files) {
      if (!words.size || !file.endsWith('.js') || isDemo(file)) continue
      const js = enc.encode(translateScript(dec.decode(data), words))
      const named = /^(.+)\.[0-9a-f]{10}\.js$/.exec(file)
      const to = named && dec.decode(data) !== dec.decode(js) ? `${named[1]}.${await hash10(js)}.js` : file
      if (to !== file) renamed.set(file, to)
      files.set(prefix + to, js)
    }
    for (const [file, data] of b.site.files) {
      if (b !== def && (file === 'robots.txt' || file === 'api-connect.json' || file === '_headers' || file === '_redirects')) continue
      if (isDemo(file)) {
        const at = demoOf(file)
        const to = at ? move.get(at)! + file.slice(at.length) : file
        if (!at || mine.has(move.get(at)!)) files.set(to, data)
        continue
      }
      if (!file.endsWith('.html')) {
        if (!(words.size && file.endsWith('.js'))) files.set(prefix + file, data)
        continue
      }
      const page = byFile.get(file)
      const at = page ? where.get(page.path) : undefined
      const depth = (prefix + file).split('/').length - 1
      const root = '../'.repeat(depth)
      const links = codes.map((c) => ({ code: c, href: at?.get(c) ?? (c === codes[0] ? '' : `${c}/`) }))
      let html = dec.decode(data)
      html = translatePage(html.replace(/<html lang="[^"]*"/, `<html lang="${b.code}"`), words, b.code)
      for (const [from, to] of renamed) html = html.replaceAll(`/${from}"`, `/${to}"`).replaceAll(`"${from}"`, `"${to}"`)
      // A translated page's demos are in the site's frames/, one folder further up
      if (prefix)
        html = html.replace(/(<iframe data-hb-demo[^>]*? src=")((?:\.\.\/)*)(frames\/[^/"]+\/)([^"]*)"/g, (m, start: string, up: string, at: string, rest: string) =>
          up === '../'.repeat(depth - 1) && move.has(at) ? `${start}${root}${move.get(at)}${rest}"` : m,
        )
      if (html.includes(LANG_MARK)) html = html.replace(LANG_MARK, switcher(b.code, links, root))
      const head: string[] = []
      if (url && page && !page.noindex && codes.length > 1) {
        for (const l of links)
          if (at?.has(l.code) && !(l.code !== codes[0] && builds.find((x) => x.code === l.code)?.missing.has(page.path)))
            head.push(`<link rel="alternate" hreflang="${l.code}" href="${esc(new URL(l.href, url).href)}">`)
        if (head.length) head.push(`<link rel="alternate" hreflang="x-default" href="${esc(new URL(links[0]!.href, url).href)}">`)
      }
      // An untranslated page names the original as the one to index
      if (url && page && b.missing.has(page.path)) html = html.replace(/<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${esc(new URL(links[0]!.href, url).href)}">`)
      if (head.length) html = html.replace('</head>', `${head.join('\n')}\n</head>`)
      if (html.includes('class="lang-menu"')) html = html.replace('</body>', `<script src="${root}lang.js" defer></script></body>`)
      files.set(prefix + file, enc.encode(html))
    }
    if (b !== def) {
      for (const w of b.site.warnings) if (!warnings.includes(w)) warnings.push(w)
      for (const p of b.site.pages) pages.push({ ...p, url: prefix + p.url })
    }
  }
  if (codes.length > 1) files.set('lang.js', enc.encode(LANG_JS))
  // One sitemap for every language, without the pages that only show the original
  const map = files.get('sitemap.xml')
  if (map) {
    const more = builds.slice(1).flatMap((b) => {
      const m = b.site.files.get('sitemap.xml')
      return m ? (dec.decode(m).match(/<url>[\s\S]*?<\/url>/g) ?? []) : []
    })
    files.set('sitemap.xml', enc.encode(dec.decode(map).replace('</urlset>', `${more.join('')}</urlset>`)))
    for (const b of builds.slice(1)) files.delete(`${b.code}/sitemap.xml`)
  }
  return { ...def.site, files, pages, warnings }
}

function key(p: string): string {
  try {
    return normalizePath(p)
  } catch {
    return ''
  }
}

/** The header's language menu: the language you're reading, and each language's copy of this page */
function switcher(code: string, links: { code: string; href: string }[], root: string): string {
  const items = links.map((l) => `<a href="${esc(root + l.href)}" hreflang="${l.code}" lang="${l.code}"${l.code === code ? ' aria-current="true"' : ''}>${esc(languageName(l.code))}</a>`).join('')
  return `<div class="lang-menu"><button type="button" class="lang-open" popovertarget="lang-list" aria-label="Language: ${esc(languageName(code))}"><svg class="i" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M2 8h12M8 2c1.8 1.7 2.6 3.7 2.6 6S9.8 12.3 8 14M8 2C6.2 3.7 5.4 5.7 5.4 8s.8 4.3 2.6 6"/></svg><span>${esc(code.toUpperCase())}</span></button><div id="lang-list" class="lang-list" popover>${items}</div></div>`
}

/** Places the menu under its button, starts on the current language, and moves through it with the arrow keys */
const LANG_JS = `(function(){var m=document.getElementById('lang-list'),b=document.querySelector('.lang-open');if(!m||!b||!m.showPopover)return;
var a=function(){return [].slice.call(m.querySelectorAll('a'))};
m.addEventListener('toggle',function(e){if(e.newState!=='open')return;var r=b.getBoundingClientRect();m.style.top=(r.bottom+6)+'px';m.style.left=Math.max(8,Math.min(r.right-m.offsetWidth,innerWidth-m.offsetWidth-8))+'px';var c=m.querySelector('[aria-current]')||a()[0];if(c)c.focus()});
m.addEventListener('keydown',function(e){var l=a(),i=l.indexOf(document.activeElement),n=l.length,t=-1;if(e.key==='ArrowDown')t=(i+1)%n;else if(e.key==='ArrowUp')t=(i-1+n)%n;else if(e.key==='Home')t=0;else if(e.key==='End')t=n-1;if(t>=0){e.preventDefault();l[t].focus()}});})();`

/** The menu's look: the button sits with the header's other icons, the list is a popover like the page menu */
export const LANG_CSS = `.lang-menu{display:inline-flex}
.lang-open{display:inline-flex;align-items:center;gap:4px;height:32px;padding:0 8px;border:0;border-radius:var(--h-radius-sm);background:none;color:var(--h-text-muted);font:inherit;font-size:var(--h-text-sm);cursor:pointer}
.lang-open .i{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.3}
@media (hover:hover) and (pointer:fine){.lang-open:hover{background:var(--h-surface-hover);color:var(--h-text)}}
.lang-list{position:fixed;inset:auto;margin:0;min-width:160px;padding:4px;border:0;border-radius:var(--h-radius-lg);background:var(--h-surface-elevated);color:var(--h-text);box-shadow:var(--h-shadow-md),0 0 0 1px var(--h-border)}
.lang-list:popover-open{display:grid;gap:2px}
.lang-list a{display:flex;align-items:center;height:32px;padding:0 10px;border-radius:var(--h-radius-sm);color:var(--h-text);text-decoration:none;font-size:var(--h-text-base)}
.lang-list a[aria-current]{font-weight:600}
.lang-list a:focus{outline:none;background:var(--h-surface-hover)}
@media (hover:hover) and (pointer:fine){.lang-list a:hover{background:var(--h-surface-hover)}}
@media (pointer:coarse){.lang-open,.lang-list a{min-height:44px}}`
