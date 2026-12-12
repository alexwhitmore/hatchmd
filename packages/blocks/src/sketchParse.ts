import { esc } from './shared.ts'
import { SKETCH_NARROW } from './sketchStyle.ts'

/**
 * The sketch block: plain lines like "idea -> draft -> ship" drawn as a
 * hand-drawn diagram, with wobbly boxes and arrows and handwriting that
 * writes itself in.
 *
 * Reading a sketch (for problem marks and the agent guide) is here and loads
 * with the editor. Drawing it (sketch.ts, with its handwriting) loads on its
 * own, only once a note has a sketch: `loadSketch()`. Site builds and exports
 * call it first, so they always draw the real thing.
 */

type Shape = 'box' | 'round' | 'diamond'
/** One thing in a sketch, named by its text */
export interface SketchNode {
  label: string
  shape: Shape
  /** Written as *text*: filled in with the accent color */
  mark: boolean
}
/** One line between two things */
interface SketchEdge {
  from: number
  to: number
  /** An arrowhead at `to` */
  head: boolean
  /** An arrowhead at `from` too */
  tail: boolean
  label: string
}
/** A sketch read from its text */
export interface Sketch {
  nodes: SketchNode[]
  edges: SketchEdge[]
  direction: 'auto' | 'right' | 'down'
  title: string
  animate: boolean
  problems: { line: number; message: string; severity: 'error' | 'warning' }[]
}

/** Past these, a sketch stops being readable */
const SKETCH_LIMITS = { nodes: 30, edges: 60, label: 60, note: 40 }

const ARROWS = /\s*(<-->|<->|-->|<--|->|<-|--)\s*/
const SETTING = /^(direction|title|animate)\s*:\s*(.*)$/i
const OFF = new Set(['false', 'off', 'no', 'none'])
const ON = new Set(['true', 'on', 'yes'])

/** Typographer's marks the handwriting doesn't have, as the plain ones it does */
const plain = (t: string) =>
  t
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')

/** Text cut to `max` characters, with ... at the end when cut */
const cut = (t: string, max: number) => (t.length > max ? `${t.slice(0, max - 3).trimEnd()}...` : t)

/** Read a sketch's text: one chain of arrows per line, a thing on its own line, or a setting */
export function parseSketch(src: string): Sketch {
  const out: Sketch = { nodes: [], edges: [], direction: 'auto', title: '', animate: true, problems: [] }
  const index = new Map<string, number>()
  const node = (raw: string, line: number): number | null => {
    let t = plain(raw.trim())
    let mark = false
    const unmark = () => {
      const m = /^\*{1,2}(.+?)\*{1,2}$/.exec(t)
      if (m) {
        mark = true
        t = m[1]!.trim()
      }
    }
    unmark()
    let shape: Shape | null = null
    const b = /^([[(<{])(.*)([\])>}])$/.exec(t)
    // Brackets around the whole name only: "(a) and (b)" is a name, not a rounded "a) and (b"
    if (b && '[(<{'.indexOf(b[1]!) === '])>}'.indexOf(b[3]!) && !b[2]!.includes(b[3]!)) {
      shape = b[1] === '(' ? 'round' : b[1] === '[' ? 'box' : 'diamond'
      t = b[2]!.trim()
      unmark()
    }
    if (!t) return null
    if (t.length > SKETCH_LIMITS.label) {
      out.problems.push({ line, message: `Keep names under ${SKETCH_LIMITS.label} characters`, severity: 'warning' })
      t = cut(t, SKETCH_LIMITS.label)
    }
    const key = t.toLowerCase().replace(/\s+/g, ' ')
    let i = index.get(key)
    if (i === undefined) {
      if (out.nodes.length >= SKETCH_LIMITS.nodes) {
        if (!out.problems.some((p) => p.severity === 'error')) out.problems.push({ line, message: `A sketch holds up to ${SKETCH_LIMITS.nodes} things`, severity: 'error' })
        return null
      }
      i = out.nodes.push({ label: t, shape: 'box', mark: false }) - 1
      index.set(key, i)
    }
    const n = out.nodes[i]!
    if (shape) n.shape = shape
    if (mark) n.mark = true
    return i
  }
  src.split('\n').forEach((text, line) => {
    const raw = text.trim()
    if (!raw || raw.startsWith('//') || raw.startsWith('%%')) return
    const parts = raw.split(ARROWS)
    if (parts.length === 1) {
      const s = SETTING.exec(raw)
      if (s) {
        const key = s[1]!.toLowerCase()
        const value = s[2]!.trim()
        if (key === 'title') out.title = value
        else if (key === 'animate' && (OFF.has(value.toLowerCase()) || ON.has(value.toLowerCase()))) out.animate = !OFF.has(value.toLowerCase())
        else if (key === 'animate') out.problems.push({ line, message: 'animate is on or off', severity: 'warning' })
        else if (['auto', 'right', 'down'].includes(value.toLowerCase())) out.direction = value.toLowerCase() as Sketch['direction']
        else out.problems.push({ line, message: 'direction is right, down or auto', severity: 'warning' })
        return
      }
      node(raw, line)
      return
    }
    // "a -> b: why" labels the last arrow on the line
    let label = ''
    const last = /^(.*?)\s*:\s+(.+)$/.exec(parts.at(-1)!)
    if (last) {
      parts[parts.length - 1] = last[1]!
      label = plain(last[2]!.trim())
      if (label.length > SKETCH_LIMITS.note) {
        out.problems.push({ line, message: `Keep notes on arrows under ${SKETCH_LIMITS.note} characters`, severity: 'warning' })
        label = cut(label, SKETCH_LIMITS.note)
      }
    }
    let prev = node(parts[0]!, line)
    if (prev === null && !parts[0]!.trim()) out.problems.push({ line, message: 'Put a name before the arrow', severity: 'warning' })
    for (let i = 1; i < parts.length; i += 2) {
      const op = parts[i]!.replace('-->', '->').replace('<--', '<-')
      const next = node(parts[i + 1]!, line)
      if (next === null) {
        if (!parts[i + 1]!.trim()) out.problems.push({ line, message: 'Put a name after the arrow', severity: 'warning' })
        prev = null
        continue
      }
      if (prev !== null) {
        const back = op === '<-'
        const e: SketchEdge = { from: back ? next : prev, to: back ? prev : next, head: op !== '--', tail: op === '<->', label: i + 2 >= parts.length ? label : '' }
        const same = out.edges.find((x) => x.from === e.from && x.to === e.to && x.label === e.label)
        // Written twice: one line, with every arrowhead either one asked for
        if (same) {
          same.head ||= e.head
          same.tail ||= e.tail
        } else {
          if (out.edges.length < SKETCH_LIMITS.edges) out.edges.push(e)
          else if (!out.problems.some((p) => p.severity === 'error')) out.problems.push({ line, message: `A sketch holds up to ${SKETCH_LIMITS.edges} arrows`, severity: 'error' })
        }
      }
      prev = next
    }
  })
  return out
}

/** What is wrong with a sketch, for the editor's problem marks */
export const sketchProblems = (src: string) => {
  const s = parseSketch(src)
  if (!s.nodes.length && !s.problems.length) return [{ line: 0, message: 'Write what to draw, like: idea -> draft -> ship', severity: 'warning' as const }]
  return s.problems
}

let draw: ((src: string, id: string) => string) | null = null
let loading: Promise<void> | null = null
/** Loads the code that draws sketches, with its handwriting. A failed load (offline) is tried again next time */
export function loadSketch(): Promise<void> {
  return (loading ??= import('./sketch.ts').then(
    (m) => void (draw = m.sketchHtml),
    (e: unknown) => {
      loading = null
      throw e
    },
  ))
}

/** A sketch's HTML. Before `loadSketch()` is done, a stand-in about its size that asks to be drawn again */
export function sketchMarkup(src: string, id: string): string {
  if (draw) return draw(src, id)
  const s = parseSketch(src)
  const g = guessSize(s)
  const box = (cls: string, h: number) => `<div class="${cls}" style="height:${h}px"></div>`
  const alt = `<figcaption class="hb-sk-alt">${esc(s.title || src.trim())}</figcaption>`
  // Like the drawing, a wide one that flows right brings the version that flows down for narrow screens
  const both = s.direction === 'auto' && g.wide
  return `<figure class="hb-sketch${both ? ' hb-sk-both' : ''}" data-hb-wait="" aria-busy="true">${s.direction === 'down' ? box('hb-sk-down', g.down) : box('hb-sk-right', g.right)}${both ? box('hb-sk-down', g.down) : ''}${alt}</figure>`
}

/** How big a sketch will be, near enough, before the code that lays it out arrives */
function guessSize(s: Sketch): { right: number; down: number; wide: boolean } {
  if (!s.nodes.length) return { right: 40, down: 40, wide: false }
  const layer = s.nodes.map(() => 0)
  for (let pass = 0; pass < s.nodes.length; pass++) for (const e of s.edges) if (e.to !== e.from && layer[e.to]! <= layer[e.from]! && layer[e.from]! < s.nodes.length) layer[e.to] = layer[e.from]! + 1
  const per = new Map<number, number>()
  for (const l of layer) per.set(l, (per.get(l) ?? 0) + 1)
  const loops = s.edges.some((e) => layer[e.to]! <= layer[e.from]!)
  return { right: Math.max(...per.values()) * 78 - 4 + (loops ? 64 : 0), down: per.size * 88 - 2, wide: per.size * 150 > SKETCH_NARROW }
}
