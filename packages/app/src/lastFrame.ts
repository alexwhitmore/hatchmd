/**
 * The last frame: what was on screen as the page went away, kept so the next
 * load can show it before any script runs (see boot.ts). It covers the page
 * while the live app opens underneath, and goes once the live app has finished
 * drawing (mount.tsx), so a reload never shows a blank or half-drawn page.
 *
 * It is a copy of our own DOM, kept on this device in localStorage, like the
 * index in @hatch/platform/snapshots. Nothing in it runs: it is cleaned on the way out and
 * again on the way in, and shown inert.
 */

export const LAST_FRAME_KEY = 'hatch:last-frame'
/** Bigger than this (characters) isn't worth the storage, and the app is quick anyway */
const MAX = 2_000_000

export interface LastFrame {
  /** The address it was taken at. Only that address shows it */
  url: string
  html: string
  /** The theme's tokens on <html>, so the copy has the same colors */
  style: string
  /** Styles the app adds while it runs (components, math, controls, tag colors), which the copy needs too */
  styles: string[]
  /** Fonts the page had loaded (math fonts among them), fetched early next time so the copy's text isn't blank while they load */
  fonts: string[]
  /** How far its scrolled boxes (the note, the sidebar) were scrolled, so the copy and the live app open where it was */
  scrolls: Scroll[]
  appearance: string
  /** The sidebar and panel widths on <body>, as drawn. The app may have widened one past its saved width to fit its row of tabs */
  widths?: Record<string, string>
}

/** The CSS variables on <body> that size the sidebar and the right panel (panelWidths.ts) */
export const WIDTH_VARS = ['--h-sidebar-width', '--h-panel-width']

/** A scrolled box, by its place under #root (counting only elements a cleaned copy keeps), and how far it was scrolled */
export type Scroll = [path: number[], top: number, left: number]

/** Elements that would load, run or play something, or only make sense live. SVG animate and set can change a link into a script address */
const DROP = 'script, iframe, object, embed, frame, video, audio, dialog, link, meta, base, template, animate, set'

const STRIP = new Set(['contenteditable', 'autofocus', 'srcset'])
const URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'xlink:href'])
/** Script addresses never run, and blob: addresses are gone after a reload */
const UNSAFE_URL = /^\s*(java|vb)script:|^\s*blob:/i

/** Strip anything that could run or load. Used on the copy we save and again on the one we show */
export function cleanFrame(root: ParentNode) {
  for (const el of root.querySelectorAll(DROP)) el.remove()
  for (const el of root.querySelectorAll('*')) {
    for (const a of [...el.attributes]) {
      if (a.name.startsWith('on') || STRIP.has(a.name) || (URL_ATTRS.has(a.name) && UNSAFE_URL.test(a.value))) el.removeAttribute(a.name)
    }
  }
}

const kept = (el: Element) => [...el.children].filter((c) => !c.matches(DROP))

/** Where each scrolled box under `root` is scrolled to */
function scrollsOf(root: Element): Scroll[] {
  const out: Scroll[] = []
  const walk = (el: Element, path: number[]) =>
    kept(el).forEach((c, i) => {
      const at = [...path, i]
      if (c.scrollTop || c.scrollLeft) out.push([at, c.scrollTop, c.scrollLeft])
      walk(c, at)
    })
  walk(root, [])
  return out
}

/** Scroll the boxes under `root` back to where they were. A path that leads nowhere is skipped */
export function restoreScrolls(root: Element, scrolls: unknown) {
  if (!Array.isArray(scrolls)) return
  for (const s of scrolls as unknown[]) {
    if (!Array.isArray(s) || !Array.isArray(s[0]) || typeof s[1] !== 'number' || typeof s[2] !== 'number') continue
    let el: Element | undefined = root
    for (const i of s[0] as unknown[]) el = typeof i === 'number' && el ? kept(el)[i] : undefined
    if (!el) continue
    el.scrollTop = s[1]
    el.scrollLeft = s[2]
  }
}

/** Only our own font files: nothing else is fetched ahead of the app */
export function sameOriginFont(url: unknown): url is string {
  if (typeof url !== 'string' || !/\.(woff2?|ttf|otf)(\?|$)/i.test(url)) return false
  try {
    return new URL(url, location.href).origin === location.origin
  } catch {
    return false
  }
}

/** Displays whose box an empty copy can stand in for at a fixed size */
const KEEPS_SIZE = new Set(['block', 'flow-root', 'flex', 'grid', 'list-item', 'inline-block', 'inline-flex', 'inline-grid'])

/** How far past the window's edges (px) the copy keeps everything */
const OFFSCREEN_MARGIN = 100

/**
 * Empties what lies wholly below or right of the window (a long list of
 * backlinks below the fold, sidebar rows past the bottom), keeping only its box at the size it
 * had, so the copy stays small and quick to draw at the next start and nothing
 * in view moves or scrolls differently. `copy` is a clone of `root`, child for child.
 */
function trimOffscreen(root: Element, copy: Element) {
  const live = root.children
  const out = copy.children
  if (live.length !== out.length) return
  for (let i = 0; i < live.length; i++) {
    const el = live[i]!
    const c = out[i]!
    const r = el.getBoundingClientRect()
    // Only below or right of the window: a box emptied above it could lose a margin that collapsed through it, and move what's in view
    const outside = r.top > innerHeight + OFFSCREEN_MARGIN || r.left > innerWidth + OFFSCREEN_MARGIN
    if (!outside || !r.width || !r.height) {
      trimOffscreen(el, c)
      continue
    }
    // Only boxes that keep a size of their own: not inline text, nor table rows and cells, whose columns are sized by every row
    if (!el.firstElementChild || !(el instanceof HTMLElement) || !(c instanceof HTMLElement) || !KEEPS_SIZE.has(getComputedStyle(el).display)) continue
    c.replaceChildren()
    // Its layout size (before any transform), not grown or shrunk by a flex parent
    c.style.cssText += `;box-sizing:border-box!important;width:${el.offsetWidth}px!important;height:${el.offsetHeight}px!important;flex:none!important;min-width:0!important;min-height:0!important;max-width:none!important;max-height:none!important;padding:0!important;border:0!important;overflow:hidden!important;visibility:hidden!important`
  }
}

/** How much of the frame (characters) pictures of images may take */
const IMAGE_BUDGET = 900_000

/**
 * Images in the app come from blob: addresses, which are gone after a reload,
 * so the copy would show them as empty, collapsed boxes and the note would
 * jump when the live app replaced it. Every image keeps the size it had on
 * screen, and the ones in view (or near it) keep a picture of themselves.
 */
function keepImages(root: HTMLElement, copy: HTMLElement): HTMLImageElement[] {
  const pictured: HTMLImageElement[] = []
  const live = [...root.querySelectorAll('img')]
  const copies = [...copy.querySelectorAll('img')]
  if (copies.length !== live.length) return pictured
  const scale = Math.min(2, devicePixelRatio || 1)
  const near = innerHeight * 1.5
  let budget = IMAGE_BUDGET
  live.forEach((img, i) => {
    const out = copies[i]!
    const w = img.clientWidth
    const h = img.clientHeight
    if (!w || !h) return
    // The size it was drawn at, so nothing around it moves
    out.style.width = `${w}px`
    out.style.height = `${h}px`
    if (!/^\s*blob:/i.test(img.getAttribute('src') ?? '') || !img.complete || !img.naturalWidth) return
    const r = img.getBoundingClientRect()
    if (r.bottom < -near || r.top > innerHeight + near || budget <= 0) return
    try {
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(w * scale)
      canvas.height = Math.round(h * scale)
      const ctx = canvas.getContext('2d')
      const part = visiblePart(img, w, h)
      if (!ctx || !part) return
      ctx.drawImage(img, ...part, 0, 0, canvas.width, canvas.height)
      const url = canvas.toDataURL('image/webp', 0.8)
      if (!url.startsWith('data:image/') || url.length > budget) return
      budget -= url.length
      out.setAttribute('src', url)
      pictured.push(out)
    } catch {
      // A picture the browser won't copy: the box keeps its size and stays empty
    }
  })
  return pictured
}

/** The part of the picture its box shows: all of it, or the crop that object-fit: cover makes */
function visiblePart(img: HTMLImageElement, w: number, h: number): [number, number, number, number] | null {
  const nw = img.naturalWidth
  const nh = img.naturalHeight
  const style = getComputedStyle(img)
  if (style.objectFit === 'contain' || style.objectFit === 'none' || style.objectFit === 'scale-down') return null
  if (style.objectFit !== 'cover') return [0, 0, nw, nh]
  const s = Math.max(w / nw, h / nh)
  const sw = w / s
  const sh = h / s
  const [x = 50, y = 50] = style.objectPosition.split(' ').map((v) => (v.endsWith('%') ? parseFloat(v) : 50))
  return [((nw - sw) * x) / 100, ((nh - sh) * y) / 100, sw, sh]
}

/** Keep what's on screen now. Called as the page goes away */
export function saveLastFrame() {
  try {
    const root = document.getElementById('root')
    if (!root?.firstElementChild) return
    const copy = root.cloneNode(true) as HTMLElement
    const pictured = keepImages(root, copy)
    // Canvases (the graph, charts) come back blank in a copy: keep them as pictures
    const live = root.querySelectorAll('canvas')
    copy.querySelectorAll('canvas').forEach((c, i) => {
      const src = live[i]
      const img = document.createElement('img')
      try {
        if (src) img.src = src.toDataURL()
      } catch {}
      img.className = c.className
      img.style.cssText = c.style.cssText
      if (src) {
        img.width = src.clientWidth
        img.height = src.clientHeight
      }
      c.replaceWith(img)
    })
    trimOffscreen(root, copy)
    cleanFrame(copy)
    let html = copy.innerHTML
    // The dev server's copies of the stylesheet are linked from the page already
    const styles = [...document.head.querySelectorAll('style')].filter((s) => !s.hasAttribute('data-vite-dev-id') && !s.hasAttribute('data-last-frame')).map((s) => s.textContent ?? '')
    // A long note fills the frame by itself: then its images keep only their size
    if (pictured.length && html.length + styles.reduce((n, s) => n + s.length, 0) > MAX) {
      for (const img of pictured) img.removeAttribute('src')
      html = copy.innerHTML
    }
    if (html.length + styles.reduce((n, s) => n + s.length, 0) > MAX) return localStorage.removeItem(LAST_FRAME_KEY)
    const doc = document.documentElement
    const fonts = performance
      .getEntriesByType('resource')
      .map((e) => e.name)
      .filter(sameOriginFont)
    const widths: Record<string, string> = {}
    for (const v of WIDTH_VARS) {
      const w = document.body.style.getPropertyValue(v)
      if (w) widths[v] = w
    }
    const frame: LastFrame = { url: location.href, html, style: doc.style.cssText, appearance: doc.dataset.appearance ?? '', styles, fonts, scrolls: scrollsOf(root), widths }
    localStorage.setItem(LAST_FRAME_KEY, JSON.stringify(frame))
  } catch {
    // Storage is full or blocked: the next load starts blank, as it would anyway
  }
}
