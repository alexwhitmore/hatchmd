import type { LocalVaultReader, PluginContext } from '@hatch/plugin-api'
import { type IconName, iconButton, row, segmented, toolbar } from '@hatch/ui-dom'

/**
 * Graph view: notes as dots, links as lines. Starts on the open note and its
 * neighbours (what you usually want), with the whole vault one click away.
 *
 * Canvas plus a tiny force simulation: repulsion on a grid (so thousands of
 * notes stay smooth), springs on links, a pull to the centre. The layout is
 * worked out before it is drawn, so the graph opens still. When the open note
 * changes, notes already on screen keep their place, new ones start beside
 * their neighbours, and the picture eases to the new layout in one short
 * move. Only dragging a dot runs the simulation live. Keyboard and screen
 * reader users get the same notes as a list of buttons that highlight their dot.
 */

interface Node {
  id: string
  title: string
  x: number
  y: number
  vx: number
  vy: number
  degree: number
  fixed?: boolean
}
interface Graph {
  nodes: Node[]
  edges: [number, number][]
  byId: Map<string, number>
}

/** Where notes were in the last layout, by path */
export type Positions = ReadonlyMap<string, { x: number; y: number }>

/**
 * The notes and links to show. With `prev`, notes that were already laid out
 * keep their place and new ones start next to a neighbour that has one.
 */
export function buildGraph(vault: LocalVaultReader, center: string | null, depth: number, prev?: Positions): Graph {
  const notes = vault.notes()
  const adj = new Map<string, Set<string>>()
  const link = (a: string, b: string) => {
    if (a === b) return
    ;(adj.get(a) ?? adj.set(a, new Set()).get(a)!).add(b)
    ;(adj.get(b) ?? adj.set(b, new Set()).get(b)!).add(a)
  }
  for (const n of notes) {
    for (const t of n.links) {
      const to = vault.resolveLink(t, n.path)
      if (to && to.endsWith('.md')) link(n.path, to)
    }
  }
  let keep: Set<string>
  if (center && depth > 0) {
    keep = new Set([center])
    let frontier = [center]
    for (let d = 0; d < depth; d++) {
      const next: string[] = []
      for (const p of frontier)
        for (const q of adj.get(p) ?? [])
          if (!keep.has(q)) {
            keep.add(q)
            next.push(q)
          }
      frontier = next
    }
  } else keep = new Set(notes.map((n) => n.path))

  const titles = new Map(notes.map((n) => [n.path, n.title]))
  const nodes: Node[] = []
  const byId = new Map<string, number>()
  // Deterministic start positions (a spiral) so the layout doesn't jump between opens
  let i = 0
  for (const id of keep) {
    if (!titles.has(id)) continue
    const a = i * 2.39996
    const r = 12 * Math.sqrt(i + 1)
    byId.set(id, nodes.length)
    nodes.push({ id, title: titles.get(id)!, x: Math.cos(a) * r, y: Math.sin(a) * r, vx: 0, vy: 0, degree: 0 })
    i++
  }
  const edges: [number, number][] = []
  for (const [a, set] of adj) {
    const ia = byId.get(a)
    if (ia === undefined) continue
    for (const b of set) {
      const ib = byId.get(b)
      if (ib !== undefined && ia < ib) {
        edges.push([ia, ib])
        nodes[ia]!.degree++
        nodes[ib]!.degree++
      }
    }
  }
  const kept = prev ? nodes.map((n) => prev.has(n.id)) : []
  if (prev && kept.some(Boolean)) {
    const near: number[][] = nodes.map(() => [])
    for (const [a, b] of edges) {
      near[a]!.push(b)
      near[b]!.push(a)
    }
    // Notes with no placed neighbour start around the middle of what is already there
    let mx = 0
    let my = 0
    let count = 0
    nodes.forEach((n, k) => {
      if (!kept[k]) return
      const at = prev.get(n.id)!
      n.x = at.x
      n.y = at.y
      mx += at.x
      my += at.y
      count++
    })
    mx /= count
    my /= count
    const placed = [...kept]
    // Closest to the placed notes first, so a chain of new notes grows outwards from them
    let todo = nodes.map((_, k) => k).filter((k) => !placed[k])
    while (todo.length) {
      const ready = todo.filter((k) => near[k]!.some((j) => placed[j]))
      const batch = ready.length ? ready : todo
      for (const k of batch) {
        const around = near[k]!.filter((j) => placed[j])
        const a = k * 2.39996
        const n = nodes[k]!
        if (around.length) {
          n.x = around.reduce((sum, j) => sum + nodes[j]!.x, 0) / around.length + Math.cos(a) * 24
          n.y = around.reduce((sum, j) => sum + nodes[j]!.y, 0) / around.length + Math.sin(a) * 24
        } else {
          n.x = mx + Math.cos(a) * 12 * Math.sqrt(k + 1)
          n.y = my + Math.sin(a) * 12 * Math.sqrt(k + 1)
        }
      }
      for (const k of batch) placed[k] = true
      todo = todo.filter((k) => !placed[k])
    }
  } else if (center && byId.has(center)) {
    const c = nodes[byId.get(center)!]!
    c.x = c.y = 0
  }
  return { nodes, edges, byId }
}

/**
 * Run the simulation to rest without drawing. Stops early once the notes
 * barely move, after `maxTicks`, or when `budgetMs` runs out (a huge vault).
 * Returns the alpha it stopped at and whether it came to rest.
 */
export function settle(g: Graph, opts: { alpha?: number; decay?: number; maxTicks?: number; budgetMs?: number } = {}): { alpha: number; settled: boolean; ticks: number } {
  const { decay = 0.97, maxTicks = 300, budgetMs = Infinity } = opts
  let alpha = opts.alpha ?? 1
  const t0 = performance.now()
  let ticks = 0
  let settled = false
  while (ticks < maxTicks) {
    const moved = tick(g, alpha)
    ticks++
    alpha = Math.max(ALPHA_MIN, alpha * decay)
    if (moved <= REST * g.nodes.length || alpha <= ALPHA_MIN) {
      settled = true
      break
    }
    if (performance.now() - t0 > budgetMs) break
  }
  for (const n of g.nodes) n.vx = n.vy = 0
  return { alpha, settled, ticks }
}

const ALPHA_MIN = 0.02
/** Average movement per note in one tick below which the layout counts as at rest */
const REST = 0.05
/** One short ease when the layout changes. Under the 300ms the design rules allow */
const EASE_MS = 200

/** One step of the simulation. Returns the total movement, to know when it settled. */
export function tick(g: Graph, alpha: number): number {
  const { nodes, edges } = g
  const REPEL = 900
  const CELL = 80
  // Grid buckets: each node only feels nodes in neighbouring cells
  const grid = new Map<string, number[]>()
  nodes.forEach((n, i) => {
    const k = `${Math.floor(n.x / CELL)},${Math.floor(n.y / CELL)}`
    ;(grid.get(k) ?? grid.set(k, []).get(k)!).push(i)
  })
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i]!
    const cx = Math.floor(a.x / CELL)
    const cy = Math.floor(a.y / CELL)
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        for (const j of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (j <= i) continue
          const b = nodes[j]!
          let x = a.x - b.x
          let y = a.y - b.y
          let d2 = x * x + y * y
          if (d2 < 0.01) {
            x = Math.random() - 0.5
            y = Math.random() - 0.5
            d2 = 0.25
          }
          const f = (REPEL * alpha) / d2
          a.vx += x * f
          a.vy += y * f
          b.vx -= x * f
          b.vy -= y * f
        }
      }
  }
  for (const [i, j] of edges) {
    const a = nodes[i]!
    const b = nodes[j]!
    const x = b.x - a.x
    const y = b.y - a.y
    const d = Math.sqrt(x * x + y * y) || 1
    const f = ((d - 60) / d) * 0.06 * alpha
    a.vx += x * f
    a.vy += y * f
    b.vx -= x * f
    b.vy -= y * f
  }
  let moved = 0
  for (const n of nodes) {
    n.vx -= n.x * 0.004 * alpha
    n.vy -= n.y * 0.004 * alpha
    n.vx *= 0.6
    n.vy *= 0.6
    if (n.fixed) {
      n.vx = n.vy = 0
      continue
    }
    n.x += n.vx
    n.y += n.vy
    moved += Math.abs(n.vx) + Math.abs(n.vy)
  }
  return moved
}

const css = (name: string, fallback: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback

/** What drawing the graph uses of the plugin's context */
export type GraphContext = Pick<PluginContext, 'settings' | 'workspace'> & { vault: LocalVaultReader; ui: NonNullable<PluginContext['ui']> }

/** Draws the graph panel into `root`. Returns what stops it */
export function renderGraph(root: HTMLElement, ctx: GraphContext): () => void {
  let scope = ctx.settings.get<'local' | 'all'>('scope', 'local')
  const wrap = document.createElement('div')
  wrap.className = 'h-graph'

  const bar = document.createElement('div')
  bar.className = 'h-graph-bar'
  // The shared segmented control, as in settings
  const seg = segmented<'local' | 'all'>({
    label: 'Show',
    value: scope,
    options: [
      { value: 'local', label: 'This note' },
      { value: 'all', label: 'Whole vault' },
    ],
    onChange(value) {
      scope = value
      ctx.settings.set('scope', value)
      rebuild()
    },
  })
  const count = document.createElement('span')
  count.className = 'h-graph-count'
  count.setAttribute('aria-live', 'polite')
  const zoomBtn = (label: string, icon: IconName, fn: () => void) => iconButton({ label, icon, size: 'sm', onClick: fn })
  const zoomBy = (f: number) => {
    userView = true
    view.k = Math.max(0.2, Math.min(4, view.k * f))
    draw()
  }
  bar.append(seg.el, count)
  // Zoom sits on the graph itself, like map controls, so the bar fits a narrow panel.
  // A shared small toolbar of icon buttons
  const zoombar = toolbar({ label: 'Zoom', role: 'group', size: 'sm', className: 'h-graph-zoombar' })
  zoombar.append(
    zoomBtn('Zoom out', 'minus', () => zoomBy(1 / 1.25)),
    zoomBtn('Zoom in', 'plus', () => zoomBy(1.25)),
    zoomBtn('Fit to view', 'expand', () => {
      userView = false
      fit()
      draw()
    }),
  )

  const canvas = document.createElement('canvas')
  canvas.className = 'h-graph-canvas'
  canvas.setAttribute('role', 'img')
  const list = document.createElement('ul')
  list.className = 'h-graph-list'
  list.setAttribute('aria-label', 'Notes in the graph')
  const stage = document.createElement('div')
  stage.className = 'h-graph-stage'
  stage.append(canvas, zoombar)
  wrap.append(bar, stage, list)
  root.replaceChildren(wrap)

  const c2d = canvas.getContext('2d')!
  let g: Graph = { nodes: [], edges: [], byId: new Map() }
  let alpha = ALPHA_MIN
  let raf = 0
  let hover = -1
  let focus = -1
  let view = { x: 0, y: 0, k: 1 }
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  let colors = { dot: '', line: '', accent: '', text: '', bg: '' }
  // Links are the content: they need 3:1 against the canvas
  const readColors = () => ({
    dot: css('--h-text-faint', '#999'),
    line: css('--h-border-control', '#999'),
    accent: css('--h-accent', '#36f'),
    text: css('--h-text-muted', '#555'),
    bg: css('--h-bg-subtle', '#fafafa'),
  })

  const size = () => {
    const r = canvas.getBoundingClientRect()
    const dpr = Math.min(devicePixelRatio || 1, 2)
    canvas.width = Math.max(1, Math.round(r.width * dpr))
    canvas.height = Math.max(1, Math.round(r.height * dpr))
    c2d.setTransform(dpr, 0, 0, dpr, 0, 0)
    return r
  }
  const toScreen = (n: Node, r: DOMRect) => [r.width / 2 + (n.x + view.x) * view.k, r.height / 2 + (n.y + view.y) * view.k] as const

  const draw = () => {
    const r = canvas.getBoundingClientRect()
    c2d.clearRect(0, 0, r.width, r.height)
    const active = ctx.workspace.activeNote()
    const ai = active ? (g.byId.get(active) ?? -1) : -1
    const lit = hover >= 0 ? hover : focus
    const near = new Set<number>()
    if (lit >= 0)
      for (const [a, b] of g.edges)
        if (a === lit) near.add(b)
        else if (b === lit) near.add(a)
    c2d.lineWidth = 1
    for (const [a, b] of g.edges) {
      const on = lit >= 0 && (a === lit || b === lit)
      c2d.strokeStyle = on ? colors.accent : colors.line
      c2d.globalAlpha = lit >= 0 && !on ? 0.35 : 1
      const [x1, y1] = toScreen(g.nodes[a]!, r)
      const [x2, y2] = toScreen(g.nodes[b]!, r)
      c2d.beginPath()
      c2d.moveTo(x1, y1)
      c2d.lineTo(x2, y2)
      c2d.stroke()
    }
    const labels: number[] = []
    g.nodes.forEach((n, i) => {
      const [x, y] = toScreen(n, r)
      if (x < -20 || y < -20 || x > r.width + 20 || y > r.height + 20) return
      const rad = (2.5 + Math.min(6, Math.sqrt(n.degree) * 1.4)) * Math.max(0.7, Math.min(1.4, view.k))
      const dim = lit >= 0 && i !== lit && !near.has(i)
      c2d.globalAlpha = dim ? 0.3 : 1
      c2d.fillStyle = i === ai || i === lit ? colors.accent : colors.dot
      c2d.beginPath()
      c2d.arc(x, y, rad, 0, Math.PI * 2)
      c2d.fill()
      if (i === ai) {
        c2d.strokeStyle = colors.accent
        c2d.globalAlpha = 0.35
        c2d.lineWidth = 3
        c2d.beginPath()
        c2d.arc(x, y, rad + 3, 0, Math.PI * 2)
        c2d.stroke()
        c2d.lineWidth = 1
      }
      if (i === ai || i === lit || near.has(i) || (lit < 0 && (view.k > 1.3 || g.nodes.length <= 24 || n.degree >= 4))) labels.push(i)
    })
    c2d.font = '500 11px ' + css('--h-font-ui', 'system-ui')
    c2d.textAlign = 'center'
    c2d.textBaseline = 'top'
    const boxes: [number, number, number, number][] = []
    // Important labels first, and never two on top of each other
    labels.sort((a, b) => Number(b === lit || b === ai) - Number(a === lit || a === ai) || g.nodes[b]!.degree - g.nodes[a]!.degree)
    for (const i of labels) {
      const n = g.nodes[i]!
      const [x, y] = toScreen(n, r)
      const w = Math.min(28, n.title.length) * 6.2
      const box: [number, number, number, number] = [x - w / 2, y + 8, x + w / 2, y + 22]
      if (boxes.some((o) => box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1])) continue
      boxes.push(box)
      const dim = lit >= 0 && i !== lit && !near.has(i)
      c2d.globalAlpha = dim ? 0.3 : 1
      const text = n.title.length > 28 ? n.title.slice(0, 27) + '…' : n.title
      // a halo in the background colour keeps labels readable over lines
      c2d.lineWidth = 3
      c2d.strokeStyle = colors.bg
      c2d.strokeText(text, x, y + 9)
      c2d.fillStyle = colors.text
      c2d.fillText(text, x, y + 9)
    }
    c2d.globalAlpha = 1
    c2d.lineWidth = 1
  }

  // Keep everything in view until the user pans or zooms themselves
  let userView = false
  const fit = () => {
    if (userView || !g.nodes.length) return
    const r = canvas.getBoundingClientRect()
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity
    for (const n of g.nodes) {
      x0 = Math.min(x0, n.x)
      y0 = Math.min(y0, n.y)
      x1 = Math.max(x1, n.x)
      y1 = Math.max(y1, n.y)
    }
    const pad = 56
    const k = Math.min(2, (r.width - pad * 2) / Math.max(1, x1 - x0), (r.height - pad * 2) / Math.max(1, y1 - y0))
    view = { x: -(x0 + x1) / 2, y: -(y0 + y1) / 2, k: Math.max(0.15, k) }
  }
  // The live simulation: only while a dot is dragged, or to finish a layout too big to settle in one go
  const loop = () => {
    raf = 0
    const moved = tick(g, alpha)
    alpha = Math.max(ALPHA_MIN, alpha * 0.9)
    if (finishing) fit()
    draw()
    if (moved > REST * g.nodes.length && alpha > ALPHA_MIN) raf = requestAnimationFrame(loop)
    else {
      finishing = false
      for (const n of g.nodes) n.vx = n.vy = 0
    }
  }
  /** A big layout is still coming to rest in view, so keep it framed. A dragged dot never moves the frame */
  let finishing = false
  const kick = (a = 0.3) => {
    finishEase()
    finishing = false
    alpha = Math.max(alpha, a)
    if (reduced) {
      // No motion: neighbours take their new places at once
      alpha = settle(g, { alpha, decay: 0.8, maxTicks: 24, budgetMs: 30 }).alpha
      draw()
    } else if (!raf) raf = requestAnimationFrame(loop)
  }

  // One eased move from the old picture to the new layout. No physics on screen, so nothing wobbles
  let ease: { t0: number; from: Float64Array; to: Float64Array; v0: typeof view; v1: typeof view } | null = null
  const place = (at: Float64Array) => g.nodes.forEach((n, i) => ((n.x = at[i * 2]!), (n.y = at[i * 2 + 1]!)))
  const finishEase = () => {
    if (!ease) return
    cancelAnimationFrame(raf)
    raf = 0
    place(ease.to)
    view = ease.v1
    ease = null
  }
  const easeFrame = (now: number) => {
    raf = 0
    if (!ease) return
    const t = Math.min(1, (now - ease.t0) / EASE_MS)
    if (t >= 1) finishEase()
    else {
      const e = 1 - (1 - t) ** 3
      const { from, to, v0, v1 } = ease
      g.nodes.forEach((n, i) => {
        n.x = from[i * 2]! + (to[i * 2]! - from[i * 2]!) * e
        n.y = from[i * 2 + 1]! + (to[i * 2 + 1]! - from[i * 2 + 1]!) * e
      })
      view = { x: v0.x + (v1.x - v0.x) * e, y: v0.y + (v1.y - v0.y) * e, k: v0.k + (v1.k - v0.k) * e }
      raf = requestAnimationFrame(easeFrame)
    }
    draw()
  }
  const flat = () => Float64Array.from(g.nodes.flatMap((n) => [n.x, n.y]))

  /** What the layout depends on. The same notes and links need no new layout */
  let shape = ''
  let names = ''
  const rebuild = () => {
    finishEase()
    cancelAnimationFrame(raf)
    raf = 0
    finishing = false
    const active = ctx.workspace.activeNote()
    const local = scope === 'local' && !!active
    const prev = new Map(g.nodes.map((n) => [n.id, { x: n.x, y: n.y }]))
    const next = buildGraph(ctx.vault, local ? active : null, local ? 2 : 0, prev)
    const nextShape = `${local ? active : ''}\n${next.nodes.map((n) => n.id).join('\n')}\n${next.edges.join(' ')}`
    const nextNames = next.nodes.map((n) => n.title).join('\n')
    if (nextShape === shape && nextNames === names) {
      // A save that changed no link: nothing moves, and your zoom stays
      g = next
      draw()
      return
    }
    const same = nextShape === shape
    shape = nextShape
    names = nextNames
    g = next
    hover = focus = -1
    if (!same) layout(prev, local ? active : null)
    seg.set(scope)
    count.textContent = `${g.nodes.length} ${g.nodes.length === 1 ? 'note' : 'notes'}`
    canvas.setAttribute('aria-label', `Graph of ${g.nodes.length} notes and ${g.edges.length} links${local ? ' around the open note' : ''}. The list below has the same notes.`)
    colors = readColors()
    // Accessible twin: same notes, most connected first
    const order = g.nodes
      .map((_, i) => i)
      .sort((a, b) => g.nodes[b]!.degree - g.nodes[a]!.degree)
      .slice(0, 200)
    const more = g.nodes.length - order.length
    const moreItem = () => {
      const li = document.createElement('li')
      li.className = 'h-panel-empty'
      li.textContent = `And ${more} more. Use search to open them.`
      return li
    }
    list.replaceChildren(
      ...order.map((i) => {
        const n = g.nodes[i]!
        const li = document.createElement('li')
        const b = row({ children: [`${n.title}, ${n.degree} ${n.degree === 1 ? 'link' : 'links'}`], onClick: () => ctx.workspace.openNote(n.id) })
        b.addEventListener('focus', () => ((focus = i), draw()))
        b.addEventListener('blur', () => ((focus = -1), draw()))
        li.append(b)
        return li
      }),
      ...(more > 0 ? [moreItem()] : []),
    )
    draw()
  }

  /** Work out where everything goes, off screen, then show it: at once the first time, in one short ease after that */
  const layout = (prev: Positions, center: string | null) => {
    size()
    if (!g.nodes.some((n) => prev.has(n.id))) {
      view = { x: 0, y: 0, k: g.nodes.length > 400 ? 0.5 : g.nodes.length > 100 ? 0.8 : 1 }
      userView = false
      const r = settle(g, { alpha: 1, budgetMs: reduced ? 400 : 60 })
      fit()
      // Only a vault too big to settle in one go carries on in view, and slowly
      if (!r.settled && !reduced) {
        finishing = true
        alpha = Math.min(0.3, r.alpha)
        raf = requestAnimationFrame(loop)
      }
      return
    }
    // Put the open note in the middle without moving the picture: shift the notes one way and the view the other
    const c = center ? g.nodes[g.byId.get(center) ?? -1] : undefined
    if (c) {
      const { x, y } = c
      for (const n of g.nodes) {
        n.x -= x
        n.y -= y
      }
      view = { ...view, x: view.x + x, y: view.y + y }
    }
    const from = flat()
    const v0 = view
    // New notes find room first, while the ones you were looking at hold still. Then everything relaxes a little
    const old = g.nodes.filter((n) => prev.has(n.id))
    if (old.length < g.nodes.length) {
      for (const n of old) n.fixed = true
      settle(g, { alpha: 0.5, decay: 0.94, maxTicks: 40, budgetMs: 30 })
      for (const n of old) n.fixed = false
    }
    settle(g, { alpha: 0.3, decay: 0.96, maxTicks: 120, budgetMs: 40 })
    userView = false
    fit()
    if (reduced) return
    const to = flat()
    ease = { t0: performance.now(), from, to, v0, v1: view }
    place(from)
    view = v0
    raf = requestAnimationFrame(easeFrame)
  }

  // -- pointer: hover, click to open, drag a dot, drag to pan, wheel to zoom
  const pick = (e: PointerEvent | MouseEvent) => {
    const r = canvas.getBoundingClientRect()
    const mx = e.clientX - r.left
    const my = e.clientY - r.top
    let best = -1
    let bd = 14 * 14
    g.nodes.forEach((n, i) => {
      const [x, y] = toScreen(n, r)
      const d = (x - mx) ** 2 + (y - my) ** 2
      if (d < bd) {
        bd = d
        best = i
      }
    })
    return best
  }
  let drag: { i: number; x: number; y: number; moved: boolean; vx: number; vy: number } | null = null
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId)
    const i = pick(e)
    drag = { i, x: e.clientX, y: e.clientY, moved: false, vx: view.x, vy: view.y }
    if (i >= 0) g.nodes[i]!.fixed = true
  })
  canvas.addEventListener('pointermove', (e) => {
    if (drag) {
      const dx = (e.clientX - drag.x) / view.k
      const dy = (e.clientY - drag.y) / view.k
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true
      if (drag.i >= 0) {
        const n = g.nodes[drag.i]!
        const r = canvas.getBoundingClientRect()
        finishEase()
        n.x = (e.clientX - r.left - r.width / 2) / view.k - view.x
        n.y = (e.clientY - r.top - r.height / 2) / view.k - view.y
        kick(0.3)
      } else {
        userView = true
        view.x = drag.vx + dx
        view.y = drag.vy + dy
        draw()
      }
      return
    }
    const h = pick(e)
    if (h !== hover) {
      hover = h
      canvas.style.cursor = h >= 0 ? 'pointer' : 'grab'
      draw()
    }
  })
  canvas.addEventListener('pointerup', (e) => {
    if (!drag) return
    if (drag.i >= 0) g.nodes[drag.i]!.fixed = false
    if (!drag.moved && drag.i >= 0) ctx.workspace.openNote(g.nodes[drag.i]!.id)
    drag = null
    canvas.releasePointerCapture(e.pointerId)
  })
  canvas.addEventListener('pointerleave', () => {
    if (hover !== -1 && !drag) {
      hover = -1
      draw()
    }
  })
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      userView = true
      view.k = Math.max(0.2, Math.min(4, view.k * Math.exp(-e.deltaY * 0.0015)))
      draw()
    },
    { passive: false },
  )

  const ro = new ResizeObserver(() => {
    size()
    finishEase()
    fit()
    draw()
  })
  ro.observe(canvas)
  rebuild()

  // Rebuild when the open note changes (local view) or links change
  let t: ReturnType<typeof setTimeout> | null = null
  const later = () => {
    if (t) clearTimeout(t)
    t = setTimeout(rebuild, 400)
  }
  const a = ctx.workspace.onActiveNoteChange(() => (scope === 'local' ? rebuild() : draw()))
  const b = ctx.vault.on((e) => (e.type === 'changed' ? later() : rebuild()))
  // Theme changes swap colours
  const mo = new MutationObserver(() => {
    colors = readColors()
    draw()
  })
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class', 'data-theme'] })
  return () => {
    cancelAnimationFrame(raf)
    if (t) clearTimeout(t)
    ro.disconnect()
    mo.disconnect()
    a.dispose()
    b.dispose()
  }
}
