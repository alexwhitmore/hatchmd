import type { Node } from 'prosemirror-model'
import type { EditorView } from 'prosemirror-view'
import { katexStyle } from './katexStyle.ts'

/**
 * Math (KaTeX) and Mermaid diagrams, shown rendered and edited as source.
 *
 *  - $$…$$ blocks and ```mermaid blocks show their result. Put the caret in
 *    one (click it, or arrow into it) and its source opens under the result.
 *  - $…$ inline math renders in the line until the caret enters it.
 *
 * The Markdown never changes: rendering is only a view. KaTeX and Mermaid
 * load the first time a note needs them, so other notes pay nothing.
 */

type Katex = { render(tex: string, el: HTMLElement, opts: Record<string, unknown>): void }
type Mermaid = (typeof import('mermaid'))['default']
let katexP: Promise<Katex> | null = null
let mermaidP: Promise<Mermaid> | null = null
/** KaTeX's own CSS goes in the lowest layer, so the app's math styles still apply on top of it */
/** Whether KaTeX's stylesheet is in the page. Without it, math is drawn as MathML, which browsers lay out themselves */
let katexStyled = true
async function katexCss() {
  const css = await katexStyle()
  if (!css) {
    const probe = document.createElement('span')
    probe.className = 'katex'
    probe.innerHTML = '<span class="katex-mathml"></span>'
    document.body.append(probe)
    katexStyled = getComputedStyle(probe.firstElementChild!).position === 'absolute'
    probe.remove()
    return
  }
  const style = document.createElement('style')
  style.dataset.hatch = 'katex'
  style.textContent = `@layer hatch.vendor{${css}}`
  document.head.append(style)
}
const katex = () => (katexP ??= Promise.all([import('katex'), katexCss()]).then(([m]) => (m as unknown as { default?: Katex }).default ?? (m as unknown as Katex)))
const mermaid = () => (mermaidP ??= import('mermaid').then((m) => m.default))

/** Math and diagrams still drawing, and who is waiting for them to finish */
let drawing = 0
const waiting: (() => void)[] = []
async function drawn<T>(work: Promise<T>): Promise<T> {
  drawing++
  try {
    return await work
  } finally {
    if (--drawing === 0) for (const done of waiting.splice(0)) done()
  }
}

/** Resolves once no math or diagram is still drawing: true if it had to wait for one */
export function whenDrawn(): Promise<boolean> {
  if (!drawing) return Promise.resolve(false)
  return new Promise((r) => {
    waiting.push(() => r(true))
  })
}

/** Whether `el` shows dark: the app's appearance, or the package's `.dark`, `data-theme="dark"` or `data-theme="system"` on an ancestor */
const dark = (el: HTMLElement) => {
  if (document.documentElement.dataset.appearance === 'dark') return true
  const themed = el.closest('.dark, [data-theme]')
  if (!themed) return false
  const mode = themed.getAttribute('data-theme')
  if (mode === 'system') return matchMedia('(prefers-color-scheme: dark)').matches
  return mode === 'dark' || (mode === null && themed.classList.contains('dark'))
}
let mermaidTheme: string | null = null
let mermaidSeq = 0
/** Diagram ids differ from one load to the next: the last frame shown over a reload (in the app) holds the last load's diagrams, ids and all, and a diagram must never pick up another's styles */
const mermaidLoad = Math.random().toString(36).slice(2, 8)

/** Draw TeX into `el` (a canvas card uses it too) */
export function renderMath(el: HTMLElement, tex: string, display: boolean) {
  return drawn(drawMath(el, tex, display))
}

async function drawMath(el: HTMLElement, tex: string, display: boolean) {
  const k = await katex()
  try {
    k.render(tex, el, { displayMode: display, throwOnError: true, output: katexStyled ? 'htmlAndMathml' : 'mathml', strict: 'ignore', trust: false })
    el.classList.remove('h-render-error')
  } catch (e) {
    el.textContent = e instanceof Error ? e.message.replace(/^KaTeX parse error: /, '') : String(e)
    el.classList.add('h-render-error')
  }
}

/** Draw a Mermaid diagram into `el`, in the app's theme (a canvas card uses it too) */
export function renderMermaid(el: HTMLElement, src: string) {
  return drawn(drawMermaid(el, src))
}

/**
 * Each diagram's and equation's drawn size, by its source, kept on this device:
 * a diagram's SVG viewBox, an equation's height. Until Mermaid or KaTeX has
 * loaded and drawn it, one drawn before holds an empty box of its final size,
 * so the note doesn't jump when it lands.
 */
const DIAGRAM_SIZES_KEY = 'hatch:diagram-sizes'
const MAX_DIAGRAM_SIZES = 500
let diagramSizes: Map<string, [number, number]> | null = null
const diagramKey = (src: string, kind: 'math' | 'mermaid' = 'mermaid') => {
  // FNV-1a, enough to tell them apart without keeping their text
  let h = 0x811c9dc5
  for (let i = 0; i < src.length; i++) h = Math.imul(h ^ src.charCodeAt(i), 0x01000193)
  return `${kind === 'math' ? 'm' : ''}${(h >>> 0).toString(36)}:${src.length}`
}
function sizeMap() {
  if (diagramSizes) return diagramSizes
  diagramSizes = new Map()
  try {
    const raw = JSON.parse(localStorage.getItem(DIAGRAM_SIZES_KEY) ?? '[]') as unknown
    if (Array.isArray(raw))
      for (const e of raw as unknown[])
        if (Array.isArray(e) && typeof e[0] === 'string' && Number.isFinite(e[1]) && Number.isFinite(e[2]) && e[1] >= 0 && e[2] > 0) diagramSizes.set(e[0], [e[1] as number, e[2] as number])
  } catch {
    // Storage blocked or a bad entry: diagrams measure themselves again
  }
  return diagramSizes
}
let savingSizes: ReturnType<typeof setTimeout> | null = null
function keepSize(key: string, width: number, height: number) {
  if (!(width >= 0) || !(height > 0)) return
  const map = sizeMap()
  const old = map.get(key)
  const size: [number, number] = [Math.round(width * 100) / 100, Math.round(height * 100) / 100]
  if (old?.[0] === size[0] && old[1] === size[1]) return
  map.delete(key)
  map.set(key, size)
  for (const k of map.keys()) {
    if (map.size <= MAX_DIAGRAM_SIZES) break
    map.delete(k)
  }
  savingSizes ??= setTimeout(() => {
    savingSizes = null
    try {
      localStorage.setItem(DIAGRAM_SIZES_KEY, JSON.stringify([...map].map(([k, [w, h]]) => [k, w, h])))
    } catch {
      // Storage full or blocked: sizes are only a head start
    }
  }, 500)
}
function keepDiagramSize(src: string, svg: SVGSVGElement | null) {
  const box = svg?.viewBox?.baseVal
  if (box) keepSize(diagramKey(src), box.width, box.height)
}
/** Once an equation has drawn: its held height goes, and its real height is kept for next time */
async function keepEquationSize(out: HTMLElement, done: Promise<unknown>, src: string, current: () => boolean) {
  await done
  out.style.minHeight = ''
  // Measured once it's on the page: a warm KaTeX can draw before the note is attached
  requestAnimationFrame(() => {
    if (current() && out.isConnected && !out.classList.contains('h-render-error')) keepSize(diagramKey(src, 'math'), 0, out.getBoundingClientRect().height)
  })
}
/**
 * Before the first drawing: an empty box the size it drew last time. A diagram is as wide as it
 * was, never wider than the note, with its shape; an equation is as tall as it was
 */
function holdSpace(el: HTMLElement, kind: 'math' | 'mermaid', src: string) {
  const size = sizeMap().get(diagramKey(src, kind))
  if (!size) return
  if (kind === 'math') {
    el.style.minHeight = `${size[1]}px`
    return
  }
  const hold = document.createElement('div')
  hold.className = 'h-rendered-hold'
  hold.style.maxWidth = `${size[0]}px`
  hold.style.aspectRatio = `${size[0]} / ${size[1]}`
  el.replaceChildren(hold)
}

async function drawMermaid(el: HTMLElement, src: string) {
  const m = await mermaid()
  const theme = dark(el) ? 'dark' : 'neutral'
  if (mermaidTheme !== theme) {
    // strict: no scripts, no clicks, labels escaped
    m.initialize({ startOnLoad: false, securityLevel: 'strict', theme, fontFamily: 'var(--h-font-ui)' })
    mermaidTheme = theme
  }
  try {
    const { svg } = await m.render(`h-mermaid-${mermaidLoad}-${++mermaidSeq}`, src)
    el.innerHTML = svg
    el.classList.remove('h-render-error')
    keepDiagramSize(src, el.querySelector('svg'))
  } catch (e) {
    el.textContent = e instanceof Error ? e.message.split('\n')[0]! : 'This diagram has an error'
    el.classList.add('h-render-error')
  }
}

/**
 * Block view: the rendered result on top, the source (editable) below it.
 * `actions` draws the bar under the source (the Done button), the same one components have.
 */
export function renderedBlock(kind: 'math' | 'mermaid', actionsFor?: (view: EditorView, getPos: () => number | undefined) => HTMLElement) {
  return (node: Node, view: EditorView, getPos: () => number | undefined) => {
    const dom = document.createElement('div')
    dom.className = `h-rendered h-rendered-${kind}`
    const out = document.createElement('div')
    out.className = 'h-rendered-out'
    out.contentEditable = 'false'
    out.setAttribute('role', 'img')
    const pre = document.createElement('pre')
    pre.className = kind === 'math' ? 'h-math' : 'h-code'
    if (kind === 'mermaid') pre.dataset.lang = 'mermaid'
    const code = document.createElement('code')
    pre.append(code)
    const actions = actionsFor?.(view, getPos)
    dom.append(out, pre, ...(actions ? [actions] : []))
    let last = ''
    let drew = false
    const draw = (n: Node) => {
      const src = n.textContent
      if (src === last) return
      last = src
      out.setAttribute('aria-label', kind === 'math' ? `Equation: ${src}` : `Diagram: ${src.split('\n')[0]}`)
      if (!src.trim()) {
        out.textContent = kind === 'math' ? 'Empty equation' : 'Empty diagram'
        out.classList.add('h-render-empty')
        return
      }
      out.classList.remove('h-render-empty')
      const first = !drew
      drew = true
      if (first) holdSpace(out, kind, src)
      const done = kind === 'math' ? renderMath(out, src, true) : renderMermaid(out, src)
      if (kind === 'math') void keepEquationSize(out, done, src, () => last === src)
    }
    draw(node)
    // Clicking the result puts the caret in the source
    out.addEventListener('mousedown', (e) => {
      e.preventDefault()
      const pos = getPos()
      if (pos === undefined) return
      const sel = view.state.selection.constructor as unknown as { near(p: unknown): never }
      view.dispatch(view.state.tr.setSelection(sel.near(view.state.doc.resolve(pos + 1))))
      view.focus()
    })
    return {
      dom,
      contentDOM: code,
      update(n: Node) {
        if (n.type !== node.type || (kind === 'mermaid' && n.attrs.lang !== 'mermaid')) return false
        node = n
        draw(n)
        return true
      },
      stopEvent: (e: Event) => !!actions?.contains(e.target as globalThis.Node),
      ignoreMutation: (m: { target: globalThis.Node }) => out.contains(m.target) || !!actions?.contains(m.target),
    }
  }
}

/** Mermaid source to an SVG string (for publishing). Uses the light "neutral" look. */
export async function renderMermaidSvg(src: string): Promise<string> {
  const m = await mermaid()
  m.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'neutral', fontFamily: 'system-ui, sans-serif' })
  mermaidTheme = 'neutral'
  const { svg } = await m.render(`h-publish-${++mermaidSeq}`, src)
  return svg
}
