import { type CanvasDoc, type CanvasNode, PRESET_COLORS, type Side } from '@hatch/canvas'

/** Canvas geometry: the grid, colors, and where nodes and edges sit. Part of CanvasView.tsx. */

export const GRID = 10
export const SIDES: Side[] = ['top', 'right', 'bottom', 'left']

/** Colors a node or edge: a preset number maps to a theme-aware variable. */
export function colorOf(c?: string): string | undefined {
  if (!c) return undefined
  if (PRESET_COLORS[c]) return `var(--h-canvas-${PRESET_COLORS[c]})`
  return /^#[0-9a-f]{3,8}$/i.test(c) ? c : undefined
}

/** Dot spacing on screen: doubles as you zoom out so the grid never turns to noise */
export function gridPx(zoom: number) {
  let s = 24 * zoom
  while (s < 14) s *= 2
  return s
}

export const snap = (n: number) => Math.round(n / GRID) * GRID

export function withColor<T extends { color?: string }>(x: T, color: string | undefined): T {
  const { color: _old, ...rest } = x
  return (color ? { ...rest, color } : rest) as T
}

export const box = (c: { x: number; y: number }, width: number, height: number) => ({ x: snap(c.x - width / 2), y: snap(c.y - height / 2), width, height })

export const opposite = (s: Side): Side => ({ top: 'bottom', bottom: 'top', left: 'right', right: 'left' })[s] as Side

export function nearestSide(n: CanvasNode, p: { x: number; y: number }): Side {
  const d = { top: Math.abs(p.y - n.y), bottom: Math.abs(p.y - n.y - n.height), left: Math.abs(p.x - n.x), right: Math.abs(p.x - n.x - n.width) }
  return (Object.keys(d) as Side[]).sort((a, b) => d[a] - d[b])[0]!
}

export function anchorOf(d: CanvasDoc, id: string, side: Side) {
  const n = d.nodes.find((x) => x.id === id)
  if (!n) return null
  return side === 'top'
    ? { x: n.x + n.width / 2, y: n.y }
    : side === 'bottom'
      ? { x: n.x + n.width / 2, y: n.y + n.height }
      : side === 'left'
        ? { x: n.x, y: n.y + n.height / 2 }
        : { x: n.x + n.width, y: n.y + n.height / 2 }
}
