/**
 * Nothing in the head waits on the network: a page carries its style sheet
 * and the line that sets the reader's light or dark pick, so the first paint
 * needs only the page itself. On a slow phone connection that is one round
 * trip instead of two (whitmore.io, Lighthouse with real throttling: first
 * paint 1.41 s to 0.76 s).
 *
 * - `<link rel="stylesheet" href="site.….css">` becomes a `<style>` with the
 *   same rules. The file stays too: forms, embeds and old pages link it.
 * - The light or dark pick is set by `THEME_JS`, inline, and mode.js (the
 *   switch, demo frames) loads with `defer`. Its policy hash is in every
 *   site policy (`INLINE_SCRIPT_HASHES`). On a site whose mode.js does more before
 *   the page draws (closed announcements, the docs sidebar), mode.js stays
 *   as it is.
 *
 * - The page's first picture, when it shows near the top (less than
 *   `NEAR_TOP` characters of text before it), loads right away and first
 *   (`fetchpriority="high"`) instead of waiting until layout finds it on
 *   screen: it is usually the biggest thing the reader sees.
 *
 * A style sheet bigger than `MAX_INLINE_CSS` stays a file: every page would
 * carry it, and past that size the cache saves more than the round trip.
 */

/** Sets the reader's light or dark pick before the page draws (the rest of mode.js can wait) */
export const THEME_JS = "(function(){try{var t=localStorage.getItem('hatch-theme');if(t==='light'||t==='dark')document.documentElement.setAttribute('data-theme',t)}catch(e){}})()"
/**
 * Hashes for script-src: THEME_JS's, and the speculation rules' (templates.ts). Once a
 * policy names a hash, Chromium stops taking 'inline-speculation-rules' alone, so
 * the rules need theirs too. inlineHead.test.ts checks both against the text
 */
export const INLINE_SCRIPT_HASHES = "'sha256-UJqtaJCK6L92H6hYvKS9hetYUtarcm/pfMJ1c8XVK0I=' 'sha256-7jkUNpnUrToFxDwI5QpFZe222KTaSlt5xs56AGbBkpo='"

const MAX_INLINE_CSS = 160_000
const NEAR_TOP = 600

/** The first picture in <main>, when little text comes before it: loaded now, ahead of the rest */
export function firstPictureFirst(html: string): string {
  const main = html.search(/<main\b/)
  if (main < 0) return html
  const at = html.indexOf('<img', main)
  if (at < 0) return html
  const before = html
    .slice(main, at)
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
  if (before.length > NEAR_TOP) return html
  const end = html.indexOf('>', at)
  const tag = html.slice(at, end)
  if (!/\sloading="lazy"/.test(tag) || /\sfetchpriority=/.test(tag)) return html
  return html.slice(0, at) + tag.replace(/\sloading="lazy"/, ' fetchpriority="high"') + html.slice(end)
}

const CSS_LINK = /<link rel="stylesheet" href="((?:\.\.\/)*)(site\.[0-9a-f]{10}\.css)">/
const MODE_SCRIPT = /<script src="((?:\.\.\/)*)(mode\.[0-9a-f]{10}\.js)"><\/script>/

/** The site's root style sheet, as a page `up` folders deep reads it: its url("assets/…") made relative to that page */
const cssFor = (css: string, up: string) => (up ? css.replace(/url\("(assets\/[^"]+)"\)/g, `url("${up}$1")`) : css).replace(/<\/style/gi, '<\\/style')

export function inlineHead(files: Map<string, Uint8Array>, opts: { deferMode: boolean }): void {
  const dec = new TextDecoder()
  const enc = new TextEncoder()
  const sheet = [...files.keys()].find((p) => /^site\.[0-9a-f]{10}\.css$/.test(p))
  const css = sheet ? dec.decode(files.get(sheet)) : null
  const inlineCss = css !== null && css.length <= MAX_INLINE_CSS
  for (const [path, data] of files) {
    if (!path.endsWith('.html') || path.startsWith('frames/')) continue
    let html = dec.decode(data)
    const head = html.indexOf('</head>')
    if (head < 0) continue
    let top = html.slice(0, head)
    if (inlineCss) top = top.replace(CSS_LINK, (m, up: string, name: string) => (name === sheet ? `<style>${cssFor(css, up)}</style>` : m))
    if (opts.deferMode) top = top.replace(MODE_SCRIPT, (_m, up: string, name: string) => `<script>${THEME_JS}</script>\n<script src="${up}${name}" defer></script>`)
    html = firstPictureFirst(top + html.slice(head))
    files.set(path, enc.encode(html))
  }
}
