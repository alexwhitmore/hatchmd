import { esc } from './shared.ts'
import { SKETCH_GLYPHS } from './sketchGlyphs.ts'
import { parseSketch, type Sketch, type SketchNode } from './sketchParse.ts'
import { SKETCH_NARROW } from './sketchStyle.ts'
import { SKETCH_WIDTHS } from './sketchWidths.ts'

/**
 * Draws sketches (see sketchParse.ts): layout, wobble and handwriting, as SVG
 * text, so a sketch draws the same in a note, on a published site and in an
 * export. Loaded on its own, with the handwriting, by `loadSketch()`.
 *
 * The handwriting is a single-line font (pen strokes, not outlines), so each
 * letter can be drawn the way a pen would.
 */

// -- the handwriting -------------------------------------------------------------------

/** Pixels per 100 font units: the text size */
const SIZE = 19
const LINE = 24
/** Where the middle of a lowercase letter sits above the baseline, in pixels */
const MID = SIZE * 0.3

type Pt = [number, number]
const decoded = new Map<string, Pt[][]>()

const strokesOf = (ch: string): Pt[][] => {
  let got = decoded.get(ch)
  if (got) return got
  got = (SKETCH_GLYPHS[ch] ?? '')
    .split('|')
    .filter(Boolean)
    .map((s) => {
      const n = s.split(' ').map(Number)
      const pts: Pt[] = []
      let x = 0
      let y = 0
      for (let i = 0; i + 1 < n.length; i += 2) {
        x += n[i]!
        y += n[i + 1]!
        pts.push([x, y])
      }
      return pts
    })
  decoded.set(ch, got)
  return got
}

/** Characters the handwriting has no strokes for (other scripts, emoji) are written in the interface font: about this wide */
const widthOf = (ch: string) => SKETCH_WIDTHS[ch] ?? (ch.codePointAt(0)! > 0x2e80 ? 100 : 60)
const handwritten = (s: string) => {
  for (const c of s) if (c !== ' ' && !SKETCH_GLYPHS[c]) return false
  return true
}
const textWidth = (s: string) => {
  let w = 0
  for (const c of s) w += widthOf(c)
  return (w * SIZE) / 100
}

/** Words in lines no wider than `max` pixels */
function wrap(s: string, max: number): string[] {
  const lines: string[] = []
  let cur = ''
  // A word too long for a line is broken where it fills one
  const words = s.split(' ').flatMap((word) => {
    const parts: string[] = []
    let part = ''
    for (const c of word) {
      if (part && textWidth(part + c) > max) {
        parts.push(part)
        part = ''
      }
      part += c
    }
    return [...parts, part]
  })
  for (const word of words) {
    const next = cur ? `${cur} ${word}` : word
    if (cur && textWidth(next) > max) {
      lines.push(cur)
      cur = word
    } else cur = next
  }
  if (cur) lines.push(cur)
  return lines
}

// -- wobble ------------------------------------------------------------------------------

/** The same wobble every time for the same thing, so redraws don't shimmer */
function rng(seed: string) {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619)
  return () => {
    h = (h + 0x6d2b79f5) | 0
    let t = Math.imul(h ^ (h >>> 15), 1 | h)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
type Rand = () => number
const f = (n: number) => String(Math.round(n * 10) / 10)
const P = (p: Pt) => `${f(p[0])} ${f(p[1])}`
const jit = (r: Rand, n: number) => (r() * 2 - 1) * n

/** A hand-drawn line from a to b: a gentle bow and shaky ends */
function shaky(r: Rand, a: Pt, b: Pt, move = true): string {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const len = Math.hypot(dx, dy) || 1
  const bow = Math.min(len * 0.025 + 0.8, 4)
  const nx = -dy / len
  const ny = dx / len
  const o1 = jit(r, bow)
  const o2 = jit(r, bow)
  const s: Pt = [a[0] + jit(r, 1.3), a[1] + jit(r, 1.3)]
  const e: Pt = [b[0] + jit(r, 1.3), b[1] + jit(r, 1.3)]
  return `${move ? `M${P(s)}` : ''}C${P([a[0] + dx * 0.3 + nx * o1, a[1] + dy * 0.3 + ny * o1])} ${P([a[0] + dx * 0.7 + nx * o2, a[1] + dy * 0.7 + ny * o2])} ${P(e)}`
}

/** A closed shape through `pts`, one side after another, each running a little past its corners the way quick pen lines do */
function loop(r: Rand, pts: Pt[]): string {
  let d = ''
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!
    const b = pts[(i + 1) % pts.length]!
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    const ux = (b[0] - a[0]) / len
    const uy = (b[1] - a[1]) / len
    const pre = 1 + r() * 3
    const post = 1 + r() * 4
    d += shaky(r, [a[0] - ux * pre, a[1] - uy * pre], [b[0] + ux * post, b[1] + uy * post])
  }
  return d
}

/** Points turned a little about a center, so no two boxes sit quite square */
const turn = (pts: Pt[], c: Pt, a: number): Pt[] => pts.map(([x, y]) => [c[0] + (x - c[0]) * Math.cos(a) - (y - c[1]) * Math.sin(a), c[1] + (x - c[0]) * Math.sin(a) + (y - c[1]) * Math.cos(a)])

/** A smooth closed curve through points (an ellipse's outline), running past its start */
function smooth(pts: Pt[]): string {
  let d = `M${P(pts[0]!)}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)]!
    const p1 = pts[i]!
    const p2 = pts[i + 1]!
    const p3 = pts[Math.min(pts.length - 1, i + 2)]!
    d += `C${P([p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6])} ${P([p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6])} ${P(p2)}`
  }
  return d
}

// -- layout ------------------------------------------------------------------------------

interface Placed {
  lines: string[]
  w: number
  h: number
  /** Center */
  x: number
  y: number
  layer: number
  order: number
}
const PAD_X = 18
const PAD_Y = 13
const GAP = 30

function sizeNodes(s: Sketch): Placed[] {
  return s.nodes.map((n) => {
    const lines = wrap(n.label, 150)
    const tw = Math.max(...lines.map(textWidth))
    const th = lines.length * LINE
    let w = Math.max(tw + PAD_X * 2, 76)
    let h = Math.max(th + PAD_Y * 2, 48)
    if (n.shape === 'round') {
      w = Math.max(w * 1.18, h * 1.4)
      h *= 1.12
    } else if (n.shape === 'diamond') {
      w = w * 1.45 + 8
      h = h * 1.5 + 6
    }
    return { lines, w, h, x: 0, y: 0, layer: 0, order: 0 }
  })
}

/** Which arrows go against the flow (they close a loop), found walking from the first thing written */
function backEdges(s: Sketch): Set<number> {
  const back = new Set<number>()
  const state = Array.from({ length: s.nodes.length }, () => 0)
  const out = s.nodes.map(() => [] as number[])
  s.edges.forEach((e, i) => out[e.from]!.push(i))
  const visit = (n: number) => {
    state[n] = 1
    for (const i of out[n]!) {
      const t = s.edges[i]!.to
      if (state[t] === 1) back.add(i)
      else if (state[t] === 0) visit(t)
    }
    state[n] = 2
  }
  for (let n = 0; n < s.nodes.length; n++) if (!state[n]) visit(n)
  return back
}

/** Lays things out in columns (or rows, going down), each arrow pointing to a later one */
function place(s: Sketch, boxes: Placed[], back: Set<number>, down: boolean) {
  const flow = s.edges.map((e, i) => (e.from === e.to ? null : back.has(i) ? [e.to, e.from] : [e.from, e.to])).filter((x): x is number[] => !!x)
  const layer = Array.from({ length: s.nodes.length }, () => 0)
  // Longest path: a thing sits one step after the furthest thing pointing at it
  for (let pass = 0; pass < s.nodes.length; pass++) {
    let moved = false
    for (const [a, b] of flow) {
      if (layer[b!]! < layer[a!]! + 1) {
        layer[b!] = layer[a!]! + 1
        moved = true
      }
    }
    if (!moved) break
  }
  const layers: number[][] = []
  layer.forEach((l, n) => (layers[l] ??= []).push(n))
  for (let l = 0; l < layers.length; l++) layers[l] ??= []
  // Fewer crossings: order each column by where its neighbours sit, a few times each way
  const pos = Array.from({ length: s.nodes.length }, () => 0)
  const setPos = () => layers.forEach((ns) => ns.forEach((n, i) => (pos[n] = i)))
  setPos()
  for (let sweep = 0; sweep < 4; sweep++) {
    const forward = sweep % 2 === 0
    for (let k = 1; k < layers.length; k++) {
      const l = forward ? k : layers.length - 1 - k
      const near = forward ? l - 1 : l + 1
      const ns = layers[l]!
      const score = (n: number) => {
        const ps = flow.filter(([a, b]) => (a === n && layer[b!] === near) || (b === n && layer[a!] === near)).map(([a, b]) => pos[a === n ? b! : a!]!)
        return ps.length ? ps.reduce((x, y) => x + y, 0) / ps.length : pos[n]!
      }
      const scored = ns.map((n) => [n, score(n)] as const)
      scored.sort((x, y) => x[1] - y[1])
      layers[l] = scored.map(([n]) => n)
      setPos()
    }
  }
  // Room between columns for the widest label on an arrow that crosses them
  const main = (b: Placed) => (down ? b.h : b.w)
  const cross = (b: Placed) => (down ? b.w : b.h)
  const gaps = layers.map((): number => (down ? 44 : 60))
  s.edges.forEach((e) => {
    if (!e.label) return
    const l = Math.min(layer[e.from]!, layer[e.to]!)
    if (l < gaps.length) gaps[l] = Math.max(gaps[l]!, (down ? LINE * 1.6 : textWidth(e.label)) + 28)
  })
  let at = 0
  layers.forEach((ns, l) => {
    const size = Math.max(0, ...ns.map((n) => main(boxes[n]!)))
    const total = ns.reduce((t, n) => t + cross(boxes[n]!), 0) + GAP * Math.max(0, ns.length - 1)
    let c = -total / 2
    ns.forEach((n, i) => {
      const b = boxes[n]!
      b.layer = l
      b.order = i
      const m = at + size / 2
      const k = c + cross(b) / 2
      b.x = down ? k : m
      b.y = down ? m : k
      c += cross(b) + GAP
    })
    at += size + gaps[l]!
  })
}

// -- drawing -----------------------------------------------------------------------------

interface Stroke {
  d: string
  cls: string
  /** Kept across redraws in a note, so what was already drawn isn't drawn again */
  key: string
  at: number
  dur: number
}

const cubicAt = (p: Pt[], t: number): Pt => {
  const u = 1 - t
  return [
    u * u * u * p[0]![0] + 3 * u * u * t * p[1]![0] + 3 * u * t * t * p[2]![0] + t * t * t * p[3]![0],
    u * u * u * p[0]![1] + 3 * u * u * t * p[1]![1] + 3 * u * t * t * p[2]![1] + t * t * t * p[3]![1],
  ]
}

/** The outline of a thing, as points, for its fill */
function outline(n: SketchNode, b: Placed, inset: number): Pt[] {
  const hw = b.w / 2 - inset
  const hh = b.h / 2 - inset
  if (n.shape === 'diamond')
    return [
      [b.x, b.y - hh],
      [b.x + hw, b.y],
      [b.x, b.y + hh],
      [b.x - hw, b.y],
    ]
  if (n.shape === 'round') return Array.from({ length: 24 }, (_, i) => [b.x + Math.cos((i / 24) * Math.PI * 2) * hw, b.y + Math.sin((i / 24) * Math.PI * 2) * hh] as Pt)
  return [
    [b.x - hw, b.y - hh],
    [b.x + hw, b.y - hh],
    [b.x + hw, b.y + hh],
    [b.x - hw, b.y + hh],
  ]
}

/** A scribbled fill: one zigzag line across the shape, the way a pen colors in */
function scribble(r: Rand, poly: Pt[], hole: { x0: number; y0: number; x1: number; y1: number } | null, gap = 5.5): string {
  const angle = (-38 * Math.PI) / 180
  const dir: Pt = [Math.cos(angle), Math.sin(angle)]
  const nrm: Pt = [-dir[1], dir[0]]
  const proj = poly.map((p) => p[0] * nrm[0] + p[1] * nrm[1])
  const lo = Math.min(...proj) + gap / 2
  const hi = Math.max(...proj)
  const segs: [Pt, Pt][] = []
  for (let c = lo; c < hi; c += gap) {
    const hits: Pt[] = []
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!
      const b = poly[(i + 1) % poly.length]!
      const pa = proj[i]! - c
      const pb = proj[(i + 1) % poly.length]! - c
      if ((pa <= 0 && pb > 0) || (pa > 0 && pb <= 0)) {
        const t = pa / (pa - pb)
        hits.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
      }
    }
    if (hits.length < 2) continue
    hits.sort((p, q) => p[0] * dir[0] + p[1] * dir[1] - (q[0] * dir[0] + q[1] * dir[1]))
    const a = hits[0]!
    const b = hits.at(-1)!
    // Around the words, never under them: the line stops at the hole and goes on past it
    const cut = hole ? clipOut(a, b, hole) : null
    if (cut) for (const piece of cut) segs.push(piece)
    else segs.push([a, b])
  }
  // One zigzag where it can go on, a lift of the pen where the words are in the way
  let d = ''
  let at: Pt | null = null
  segs.forEach(([a, b], i) => {
    const [s, e] = i % 2 ? [b, a] : [a, b]
    const near = at && Math.hypot(s[0] - at[0], s[1] - at[1]) < gap * 3
    d += `${near ? 'L' : 'M'}${P([s[0] + jit(r, 1.2), s[1] + jit(r, 1.2)])}L${P([e[0] + jit(r, 1.2), e[1] + jit(r, 1.2)])}`
    at = e
  })
  return d
}

/** The parts of the line a to b outside a box, or null when it misses the box */
function clipOut(a: Pt, b: Pt, h: { x0: number; y0: number; x1: number; y1: number }): [Pt, Pt][] | null {
  let t0 = 0
  let t1 = 1
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  for (const [p, q] of [
    [-dx, a[0] - h.x0],
    [dx, h.x1 - a[0]],
    [-dy, a[1] - h.y0],
    [dy, h.y1 - a[1]],
  ] as const) {
    if (p === 0) {
      if (q < 0) return null
      continue
    }
    const t = q / p
    if (p < 0) t0 = Math.max(t0, t)
    else t1 = Math.min(t1, t)
    if (t0 > t1) return null
  }
  const at = (t: number): Pt => [a[0] + dx * t, a[1] + dy * t]
  const out: [Pt, Pt][] = []
  if (t0 > 0.04) out.push([a, at(t0)])
  if (t1 < 0.96) out.push([at(t1), b])
  return out
}

/** Handwriting for a line of text, centered on x with its middle on y. One stroke list per letter */
function writeLine(text: string, x: number, y: number, seed: string): string[] {
  const r = rng(seed)
  const s = SIZE / 100
  let pen = x - textWidth(text) / 2
  const out: string[] = []
  for (const ch of text) {
    const w = (widthOf(ch) * SIZE) / 100
    const tilt = jit(r, 0.045)
    const lift = jit(r, 0.7)
    const cos = Math.cos(tilt)
    const sin = Math.sin(tilt)
    const cx = pen + w / 2
    let d = ''
    for (const stroke of strokesOf(ch)) {
      stroke.forEach(([gx, gy], i) => {
        const lx = gx * s - w / 2
        const ly = -gy * s + MID + lift
        d += `${i ? 'L' : 'M'}${f(cx + lx * cos - ly * sin)} ${f(y + lx * sin + ly * cos)}`
      })
    }
    if (d) out.push(d)
    pen += w
  }
  return out
}

interface Drawn {
  svg: string
  w: number
}

/** Where each thing goes: its size and center */
export function layoutSketch(s: Sketch, down: boolean): { boxes: Placed[]; back: Set<number> } {
  const boxes = sizeNodes(s)
  const back = backEdges(s)
  place(s, boxes, back, down)
  return { boxes, back }
}

function drawSketch(s: Sketch, down: boolean, idPrefix: string): Drawn {
  const { boxes, back } = layoutSketch(s, down)
  const strokes: Stroke[] = []
  const texts: { x: number; y: number; text: string; cls: string; key: string; at: number }[] = []
  // Words the handwriting can't write (other scripts, emoji) are set in the interface font instead
  const write = (text: string, x: number, y: number, cls: string, key: string, at: number): number => {
    if (!handwritten(text)) {
      texts.push({ x, y, text, cls, key, at })
      return at + 0.25
    }
    let t = at
    writeLine(text, x, y, key).forEach((d, i) => {
      strokes.push({ d, cls, key: `${key}:${i}`, at: t, dur: 0.1 })
      t += 0.045
    })
    return t + 0.06
  }
  const bounds = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  const grow = (x: number, y: number, pad = 0) => {
    bounds.x0 = Math.min(bounds.x0, x - pad)
    bounds.y0 = Math.min(bounds.y0, y - pad)
    bounds.x1 = Math.max(bounds.x1, x + pad)
    bounds.y1 = Math.max(bounds.y1, y + pad)
  }
  boxes.forEach((b) => {
    grow(b.x - b.w / 2, b.y - b.h / 2, 4)
    grow(b.x + b.w / 2, b.y + b.h / 2, 4)
  })

  // Where each arrow leaves and lands: the sides facing along the flow, spread out when several share one
  const side = new Map<string, number[]>()
  const ends = s.edges.map((e, i) => {
    const a = boxes[e.from]!
    const b = boxes[e.to]!
    const kind = e.from === e.to ? 'self' : back.has(i) ? 'back' : 'fwd'
    return { e, i, a, b, kind }
  })
  for (const x of ends) {
    if (x.kind !== 'fwd') continue
    ;(side.get(`${x.e.from}:out`) ?? side.set(`${x.e.from}:out`, []).get(`${x.e.from}:out`)!).push(x.i)
    ;(side.get(`${x.e.to}:in`) ?? side.set(`${x.e.to}:in`, []).get(`${x.e.to}:in`)!).push(x.i)
  }
  const crossOf = (b: Placed) => (down ? b.x : b.y)
  const spread = (key: string, i: number, b: Placed) => {
    const list = side.get(key) ?? [i]
    if (list.length < 2) return 0
    const sorted = [...list].sort((p, q) => {
      const op = (e: number) => crossOf(boxes[key.endsWith('out') ? s.edges[e]!.to : s.edges[e]!.from]!)
      return op(p) - op(q)
    })
    const room = (down ? b.w : b.h) * 0.5
    const step = Math.min(12, room / (list.length - 1))
    return (sorted.indexOf(i) - (list.length - 1) / 2) * step
  }
  const shapeOf = (n: number) => s.nodes[n]!.shape
  // How far in from a side an arrow stops: the tip of a diamond is further from where its box would be
  const edgeOf = (n: number, b: Placed, off: number) => {
    const half = down ? b.h / 2 : b.w / 2
    if (shapeOf(n) === 'diamond') return half * (1 - Math.abs(off) / ((down ? b.w : b.h) / 2))
    if (shapeOf(n) === 'round') return half * Math.sqrt(Math.max(0, 1 - (off / ((down ? b.w : b.h) / 2)) ** 2))
    return half
  }
  // How far the things in a run of columns reach across: an arrow going past them goes around
  const reach = (l0: number, l1: number, sign: 1 | -1) => {
    let r = -Infinity
    for (const b of boxes) if (b.layer >= Math.min(l0, l1) && b.layer <= Math.max(l0, l1)) r = Math.max(r, sign * (crossOf(b) + (sign * (down ? b.w : b.h)) / 2))
    return sign * r
  }
  // Loops back are stacked, so two never share a path or an end
  const backs = new Map<string, number>()
  const nth = (key: string) => {
    const n = backs.get(key) ?? 0
    backs.set(key, n + 1)
    return n
  }
  const geo = ends.map((x) => {
    const { a, b, e } = x
    let c: Pt[]
    if (x.kind === 'self') {
      const top: Pt = down ? [a.x + a.w / 2, a.y] : [a.x, a.y - a.h / 2]
      c = down
        ? [
            [top[0], top[1] - 10],
            [top[0] + 46, top[1] - 34],
            [top[0] + 46, top[1] + 34],
            [top[0], top[1] + 10],
          ]
        : [
            [top[0] - 10, top[1]],
            [top[0] - 34, top[1] - 46],
            [top[0] + 34, top[1] - 46],
            [top[0] + 10, top[1]],
          ]
    } else if (x.kind === 'back') {
      // Loops back under (or beside) everything it passes, each one a little further out
      const lane = nth('all')
      const oa = Math.min(a.w, a.h) * 0.2 * (nth(`o${e.from}`) % 2 ? 1 : -1)
      const ob = Math.min(b.w, b.h) * 0.2 * (nth(`i${e.to}`) % 2 ? -1 : 1)
      // Out of the side facing the loop, unless a neighbor is there: then out of the end, and around
      const blocked = (o: Placed) => boxes.some((x) => x !== o && x.layer === o.layer && crossOf(x) > crossOf(o))
      const port = (o: Placed, off: number, out: boolean): Pt =>
        !blocked(o)
          ? down
            ? [o.x + o.w / 2 + 6, o.y + off]
            : [o.x + off, o.y + o.h / 2 + 6]
          : down
            ? [o.x + o.w * 0.25, out ? o.y + o.h / 2 + 6 : o.y - o.h / 2 - 6]
            : [out ? o.x + o.w / 2 + 6 : o.x - o.w / 2 - 6, o.y + o.h * 0.25]
      const sa = port(a, oa, true)
      const sb = port(b, ob, false)
      const base = (down ? sa[0] + sb[0] : sa[1] + sb[1]) / 2
      const far = reach(a.layer, b.layer, 1) + 30 + lane * 14
      // A curve's middle gets three quarters of the way to its handles: put them past where it should reach
      const hand = (far - base * 0.25) / 0.75
      // Out of an end, the line first clears the row before it turns
      const ea = blocked(a) ? 90 : 0
      const eb = blocked(b) ? 90 : 0
      c = down ? [sa, [hand, sa[1] + ea], [hand, sb[1] - eb], sb] : [sa, [sa[0] + ea, hand], [sb[0] - eb, hand], sb]
    } else {
      const oa = spread(`${e.from}:out`, x.i, a)
      const ob = spread(`${e.to}:in`, x.i, b)
      const ga = edgeOf(e.from, a, oa) + 7
      const gb = edgeOf(e.to, b, ob) + 8
      const s0: Pt = down ? [a.x + oa, a.y + ga] : [a.x + ga, a.y + oa]
      const s3: Pt = down ? [b.x + ob, b.y - gb] : [b.x - gb, b.y + ob]
      const len = down ? s3[1] - s0[1] : s3[0] - s0[0]
      const k = Math.max(16, len * 0.45)
      c = down ? [s0, [s0[0], s0[1] + k], [s3[0], s3[1] - k], s3] : [s0, [s0[0] + k, s0[1]], [s3[0] - k, s3[1]], s3]
      // Skipping columns: when something sits in the way, go around it, over or under, whichever is nearer
      if (b.layer - a.layer > 1) {
        const crossA = down ? s0[0] : s0[1]
        const crossB = down ? s3[0] : s3[1]
        const lo = Math.min(crossA, crossB) - 8
        const hi = Math.max(crossA, crossB) + 8
        const between = boxes.filter((o) => o.layer > a.layer && o.layer < b.layer && crossOf(o) + (down ? o.w : o.h) / 2 > lo && crossOf(o) - (down ? o.w : o.h) / 2 < hi)
        if (between.length) {
          const over = reach(a.layer + 1, b.layer - 1, -1) - 24
          const under = reach(a.layer + 1, b.layer - 1, 1) + 24
          const base = (crossA + crossB) / 2
          const far = Math.abs(base - over) <= Math.abs(under - base) ? over : under
          const hand = (far - base * 0.25) / 0.75
          const m0 = down ? s0[1] : s0[0]
          const m3 = down ? s3[1] : s3[0]
          c = down ? [s0, [hand, m0 + (m3 - m0) * 0.15], [hand, m3 - (m3 - m0) * 0.15], s3] : [s0, [m0 + (m3 - m0) * 0.15, hand], [m3 - (m3 - m0) * 0.15, hand], s3]
        }
      }
    }
    for (let t = 0; t <= 1; t += 0.125) grow(...cubicAt(c, t), 6)
    return { ...x, c }
  })

  // The order they draw in: a column's things (box, fill, words), then the arrows leaving it
  let t = 0
  const drawnEdge = new Set<number>()
  const order = boxes.map((_, n) => n).sort((p, q) => boxes[p]!.layer - boxes[q]!.layer || boxes[p]!.order - boxes[q]!.order)
  const edge = (g: (typeof geo)[number]) => {
    if (drawnEdge.has(g.i)) return
    drawnEdge.add(g.i)
    const k = `e:${s.nodes[g.e.from]!.label.toLowerCase()}>${s.nodes[g.e.to]!.label.toLowerCase()}:${g.e.label}`
    const r = rng(k)
    const wob = (p: Pt): Pt => [p[0] + jit(r, 1.2), p[1] + jit(r, 1.2)]
    const c = g.c.map((p, i): Pt => (i === 0 || i === 3 ? wob(p) : [p[0] + jit(r, 3), p[1] + jit(r, 3)]))
    strokes.push({ d: `M${P(c[0]!)}C${P(c[1]!)} ${P(c[2]!)} ${P(c[3]!)}`, cls: 'hb-sk-line', key: k, at: t, dur: 0.32 })
    const head = (tip: Pt, from: Pt, hk: string, at: number) => {
      const ang = Math.atan2(tip[1] - from[1], tip[0] - from[0])
      const len = 13
      const wing = (sgn: number): Pt => [tip[0] - Math.cos(ang + sgn * 0.48) * len + jit(r, 0.8), tip[1] - Math.sin(ang + sgn * 0.48) * len + jit(r, 0.8)]
      strokes.push({ d: `M${P(wing(1))}L${P(tip)}L${P(wing(-1))}`, cls: 'hb-sk-line', key: hk, at, dur: 0.14 })
    }
    if (g.e.head) head(c[3]!, cubicAt(c, 0.9), `${k}:h`, t + 0.3)
    if (g.e.tail) head(c[0]!, cubicAt(c, 0.1), `${k}:t`, t + 0.3)
    let end = t + 0.42
    if (g.e.label) {
      const mid = cubicAt(c, 0.5)
      const below = g.kind === 'back'
      // Beside the line, on the side it bends away from: under a line going down, over one going up
      const tw = textWidth(g.e.label)
      const rise = down ? c[3]![0] - c[0]![0] : c[3]![1] - c[0]![1]
      const slant = below || Math.abs(rise) < 6 ? 0 : Math.sign(rise)
      const lx = down ? (below ? mid[0] : mid[0] + tw / 2 + 10) : slant ? mid[0] - tw / 2 - 4 : mid[0]
      const ly = down ? (below ? mid[1] + 16 : mid[1]) : slant ? mid[1] + slant * 10 : mid[1] + (below ? 16 : -16)
      grow(lx - textWidth(g.e.label) / 2, ly - 12, 4)
      grow(lx + textWidth(g.e.label) / 2, ly + 12, 4)
      end = write(g.e.label, lx, ly, 'hb-sk-note', `${k}:l`, t + 0.25)
    }
    t = Math.max(t + 0.3, end - 0.1)
  }
  let layerAt = -1
  for (const n of order) {
    const b = boxes[n]!
    if (b.layer !== layerAt) {
      // Arrows from the column before, once its things are drawn
      for (const g of geo) if (g.kind === 'fwd' && boxes[g.e.from]!.layer === layerAt) edge(g)
      layerAt = b.layer
    }
    const node = s.nodes[n]!
    // Named by what it says, so a line added above it doesn't draw it again
    const k = `n:${node.label.toLowerCase()}`
    const r = rng(k)
    const tilt = jit(r, 0.012)
    const box = turn(outline(node, b, 0), [b.x, b.y], tilt)
    if (node.shape === 'round') {
      const start = r() * Math.PI * 2
      const pass = (rr: Rand, extra: number) =>
        smooth(
          Array.from({ length: 14 }, (_, i) => {
            const a = start + (i / 12) * (Math.PI * 2 + extra)
            const wob = 1 + jit(rr, 0.025)
            return [b.x + (Math.cos(a) * b.w * wob) / 2, b.y + (Math.sin(a) * b.h * wob) / 2] as Pt
          }),
        )
      strokes.push({ d: pass(r, 0.3), cls: 'hb-sk-ink', key: `${k}:a`, at: t, dur: 0.38 })
    } else {
      strokes.push({ d: loop(r, box), cls: 'hb-sk-ink', key: `${k}:a`, at: t, dur: 0.38 })
      strokes.push({
        d: loop(
          r,
          box.map((p) => [p[0] + jit(r, 2), p[1] + jit(r, 2)] as Pt),
        ),
        cls: 'hb-sk-ink hb-sk-thin',
        key: `${k}:b`,
        at: t + 0.22,
        dur: 0.3,
      })
    }
    if (node.mark) {
      const tw = Math.max(...b.lines.map(textWidth)) / 2 + 6
      const th = (b.lines.length * LINE) / 2 + 1
      const hole = { x0: b.x - tw, y0: b.y - th, x1: b.x + tw, y1: b.y + th }
      strokes.push({ d: scribble(r, turn(outline(node, b, node.shape === 'box' ? 5 : 8), [b.x, b.y], tilt), hole), cls: 'hb-sk-fill', key: `${k}:f`, at: t + 0.3, dur: 0.5 })
    }
    let tt = t + 0.28
    const top = b.y - ((b.lines.length - 1) * LINE) / 2
    b.lines.forEach((line, i) => {
      tt = write(line, b.x, top + i * LINE, 'hb-sk-ink hb-sk-text', `${k}:t${i}:${line}`, tt)
    })
    t = Math.max(t + 0.42, tt - 0.12)
  }
  for (const g of geo) edge(g)

  // Long sketches draw faster, so the whole thing takes about three seconds at most
  const total = Math.max(0, ...strokes.map((x) => x.at + x.dur), ...texts.map((x) => x.at + 0.25))
  const speed = total > 3.2 ? 3.2 / total : 1
  // Room for the wobble above and below. Sideways the strokes start on the text column
  const mx = 0
  const my = 8
  const ox = mx - bounds.x0
  const oy = my - bounds.y0
  const w = Math.ceil(bounds.x1 - bounds.x0 + mx * 2)
  const h = Math.ceil(bounds.y1 - bounds.y0 + my * 2)
  const time = (at: number, dur: number) => (s.animate ? ` style="--d:${(at * speed).toFixed(2)}s;--t:${Math.max(0.05, dur * speed).toFixed(2)}s"` : '')
  const paths = strokes.map((x) => `<path class="${x.cls}" d="${x.d}" pathLength="1" data-k="${esc(x.key)}"${time(x.at, x.dur)}/>`).join('')
  const words = texts.map((x) => `<text class="${x.cls}" x="${f(x.x)}" y="${f(x.y)}" data-k="${esc(x.key)}"${time(x.at, 0.25)}>${esc(x.text)}</text>`).join('')
  const label = s.title || describe(s)
  const svg = `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-labelledby="${idPrefix}-t" class="${down ? 'hb-sk-down' : 'hb-sk-right'}"><title id="${idPrefix}-t">${esc(label)}</title><g transform="translate(${f(ox)} ${f(oy)})">${paths}${words}</g></svg>`
  return { svg, w }
}

/** The sketch in words, for screen readers: "Sketch: idea to draft, draft to ship" */
function describe(s: Sketch): string {
  const name = (n: number) => s.nodes[n]!.label
  const parts = s.edges.map((e) => `${name(e.from)} ${e.tail ? 'and' : e.head ? 'to' : 'with'} ${name(e.to)}${e.label ? ` (${e.label})` : ''}`)
  const alone = s.nodes.map((_, i) => i).filter((i) => !s.edges.some((e) => e.from === i || e.to === i))
  return `Sketch: ${[...parts, ...alone.map(name)].join(', ')}`
}

/** A sketch's HTML */
export function sketchHtml(src: string, id: string): string {
  const s = parseSketch(src)
  const error = s.problems.find((p) => p.severity === 'error')
  if (error) return `<div class="hb-error" role="note">Sketch: ${esc(error.message)} (line ${error.line + 1})</div>`
  if (!s.nodes.length) return '<div class="hb-error" role="note">Sketch: write what to draw, like "idea -&gt; draft -&gt; ship"</div>'
  const still = s.animate ? '' : ' hb-sk-still'
  if (s.direction === 'down') return `<figure class="hb-sketch${still}">${drawSketch(s, true, `${id}-d`).svg}</figure>`
  const right = drawSketch(s, false, `${id}-r`)
  if (s.direction === 'right' || right.w <= SKETCH_NARROW) return `<figure class="hb-sketch${still}">${right.svg}</figure>`
  const tall = drawSketch(s, true, `${id}-d`)
  return `<figure class="hb-sketch hb-sk-both${still}">${right.svg}${tall.svg}</figure>`
}
