/**
 * Runs before the app's code loads, right after <div id="root"> (the hatchBoot
 * Vite plugin adds it to the page). It paints the last frame (see lastFrame.ts)
 * over the page, so a reload shows the app at once, not a blank page. Without one, it paints
 * the chosen theme's background. Plain, small and synchronous on purpose.
 */
import { adoptFonts } from './bootFonts.ts'
import { cleanFrame, LAST_FRAME_KEY, type LastFrame, restoreScrolls, sameOriginFont, WIDTH_VARS } from './lastFrame.ts'
import { restoreWidths } from './panelWidths.ts'

const doc = document.documentElement

let frameWidths: LastFrame['widths']

const showLastFrame = (): boolean => {
  const f = JSON.parse(localStorage.getItem(LAST_FRAME_KEY) ?? 'null') as LastFrame | null
  // Only for the same address: a link to another note opens that note, not a picture of the last one.
  // Test runs (?e2e) drive the live app, and a picture of it would answer their selectors first
  if (!f || f.url !== location.href || typeof f.html !== 'string' || location.search.includes('e2e')) return false
  const t = document.createElement('template')
  t.innerHTML = f.html
  cleanFrame(t.content)
  // The styles the app had added while it ran. Text only, so nothing in them runs
  for (const css of Array.isArray(f.styles) ? f.styles : []) {
    const style = document.createElement('style')
    style.dataset.lastFrame = ''
    style.textContent = String(css)
    document.head.append(style)
  }
  // Its fonts start loading now, not once the copy is laid out (math fonts hide their text until they load)
  for (const href of Array.isArray(f.fonts) ? f.fonts.filter(sameOriginFont) : []) {
    const link = document.createElement('link')
    link.rel = 'preload'
    link.as = 'font'
    link.crossOrigin = ''
    link.href = href
    document.head.append(link)
  }
  // A still picture: nothing in it plays again (a panel sliding in, a fade)
  const still = document.createElement('style')
  still.dataset.lastFrame = ''
  still.textContent = '.h-last-frame,.h-last-frame *{animation:none!important;transition:none!important}'
  document.head.append(still)
  // Over the page, outside #root: the live app opens underneath and takes it away when it's drawn (mount.tsx).
  // Inert, so clicks and keys go to the live app
  const cover = document.createElement('div')
  cover.className = 'h-last-frame'
  cover.inert = true
  cover.style.cssText = 'position:fixed;inset:0;z-index:2147483647;overflow:hidden;background:var(--h-bg);contain:strict;will-change:transform'
  cover.append(t.content)
  document.body.append(cover)
  if (typeof f.style === 'string') doc.style.cssText = f.style
  // The sidebar and panel at the widths they were drawn at. The live app works out the same ones, so nothing moves when it takes over
  frameWidths = f.widths
  if (f.appearance === 'light' || f.appearance === 'dark') doc.dataset.appearance = f.appearance
  // Scrolled where it was. The live app is scrolled the same way before it's shown (mount.tsx)
  restoreScrolls(cover, f.scrolls)
  cover.dataset.scrolls = JSON.stringify(Array.isArray(f.scrolls) ? f.scrolls : [])
  holdForFonts(cover)
  return true
}

/** The longest the copy waits for its fonts. They come from the cache, so this is only for a slow disk */
const FONT_WAIT_MS = 300

/**
 * Keeps the copy hidden until its text can be drawn in the fonts it had. Shown
 * at once, it would draw in a stand-in font and then reflow when the real one
 * landed a frame later, which is the jump a reload showed. While it's hidden the
 * browser keeps the old page on screen, so the wait doesn't show.
 */
function holdForFonts(cover: HTMLElement) {
  if (!document.fonts) return
  const text = cover.textContent ?? ''
  const fonts = new Set<string>()
  const seen = new Set<Element>()
  const walk = document.createTreeWalker(cover, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const el = n.parentElement
    if (!el || seen.has(el) || !n.nodeValue?.trim()) continue
    seen.add(el)
    const s = getComputedStyle(el)
    fonts.add(`${s.fontStyle} ${s.fontWeight} 16px ${s.fontFamily}`)
  }
  const pending = [...fonts].filter((font) => {
    try {
      return !document.fonts.check(font, text)
    } catch {
      return false
    }
  })
  if (!pending.length) return
  cover.style.visibility = 'hidden'
  const show = () => cover.style.removeProperty('visibility')
  setTimeout(show, FONT_WAIT_MS)
  void Promise.all(pending.map((font) => document.fonts.load(font, text).catch(() => []))).then(show)
}

const paintTheme = () => {
  const p = JSON.parse(localStorage.getItem('hatch:paint') ?? 'null') as { bg?: string; appearance?: string } | null
  if (p?.bg && CSS.supports('color', p.bg) && (p.appearance === 'light' || p.appearance === 'dark')) doc.style.cssText = `--h-bg:${p.bg};background:${p.bg};color-scheme:${p.appearance}`
}

// Before anything paints, so no stylesheet the app adds later can drop its fonts for a frame (see bootFonts.ts)
try {
  adoptFonts()
} catch {
  // Left in the stylesheets, as before
}

// Until the app has drawn, what is already open on load shows as it is, without sliding in (mount.tsx takes it off)
doc.classList.add('h-opening')

// The contrast picked on this device, before the first paint
try {
  const c = JSON.parse(localStorage.getItem('hatch:contrast') ?? 'null') as unknown
  // Left to the system (the default): what the system asks for now, so tokens.css's fallback for other pages never applies here
  doc.dataset.contrast = c === 'standard' || c === 'more' ? c : matchMedia('(prefers-contrast: more)').matches ? 'more' : 'standard'
} catch {
  // Left to the app, which sets it as it opens
}

try {
  if (!showLastFrame()) paintTheme()
} catch {
  // Storage blocked or a bad entry: start blank, as before
}

// The sidebar and panel widths set on this device, so the first paint (the last frame or the app)
// is already at those widths, never the default first. Read the way the app's settings keep them
try {
  restoreWidths(<T>(key: string, fallback: T): T => {
    const raw = localStorage.getItem(`hatch:${key}`)
    return raw === null ? fallback : (JSON.parse(raw) as T)
  })
  // The last frame's own widths win: they include any widening the app did to fit a panel's tabs
  for (const v of WIDTH_VARS) {
    const w = frameWidths?.[v]
    if (typeof w === 'string' && /^\d+(\.\d+)?px$/.test(w)) document.body.style.setProperty(v, w)
  }
} catch {
  // Storage blocked or a bad entry: the app puts them back as it starts
}
