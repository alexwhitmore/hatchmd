/**
 * JSON Canvas 1.0 (https://jsoncanvas.org), the format of Obsidian's .canvas
 * files. Unknown fields are kept as they are, so a canvas edited in Hatch
 * still opens the same in Obsidian and anything else that reads the format.
 */

export type Side = 'top' | 'right' | 'bottom' | 'left'
export type CanvasColor = string // "1"-"6" preset, or "#rrggbb"

interface NodeBase {
  id: string
  x: number
  y: number
  width: number
  height: number
  color?: CanvasColor
  [extra: string]: unknown
}
export type CanvasNode =
  | (NodeBase & { type: 'text'; text: string })
  | (NodeBase & { type: 'file'; file: string; subpath?: string })
  | (NodeBase & { type: 'link'; url: string })
  | (NodeBase & { type: 'group'; label?: string; background?: string; backgroundStyle?: string })

export interface CanvasEdge {
  id: string
  fromNode: string
  fromSide?: Side
  fromEnd?: 'none' | 'arrow'
  toNode: string
  toSide?: Side
  toEnd?: 'none' | 'arrow'
  color?: CanvasColor
  label?: string
  [extra: string]: unknown
}

export interface CanvasDoc {
  nodes: CanvasNode[]
  edges: CanvasEdge[]
  [extra: string]: unknown
}

export const PRESET_COLORS: Record<string, string> = { '1': 'red', '2': 'orange', '3': 'yellow', '4': 'green', '5': 'cyan', '6': 'purple' }

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)

/** Parts of a file Hatch doesn't show (unknown node types, edges to them), kept so saving loses nothing */
const KEEP = Symbol('keep')
type Kept = { nodes: unknown[]; edges: unknown[] }

export class CanvasParseError extends Error {}

/**
 * Read a .canvas file. Throws CanvasParseError if the text isn't a canvas
 * (a half-written file, or a sync conflict), so callers never mistake it
 * for an empty board and save over it. Empty text is an empty board.
 */
export function parseCanvas(text: string): CanvasDoc {
  let raw: Record<string, unknown>
  try {
    raw = text.trim() ? (JSON.parse(text) as Record<string, unknown>) : {}
  } catch {
    throw new CanvasParseError('This canvas file isn’t valid JSON')
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new CanvasParseError('This file isn’t a canvas')
  const nodes: CanvasNode[] = []
  const kept: Kept = { nodes: [], edges: [] }
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? (v as unknown[]) : [])
  const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
  for (const n of list(raw.nodes)) {
    if (!isRecord(n) || typeof n.id !== 'string') {
      kept.nodes.push(n)
      continue
    }
    const base = { ...n, id: n.id, x: num(n.x, 0), y: num(n.y, 0), width: num(n.width, 250), height: num(n.height, 60) }
    if (n.type === 'text') nodes.push({ ...base, type: 'text', text: typeof n.text === 'string' ? n.text : '' })
    else if (n.type === 'file' && typeof n.file === 'string') nodes.push({ ...base, type: 'file', file: n.file })
    else if (n.type === 'link' && typeof n.url === 'string') nodes.push({ ...base, type: 'link', url: n.url })
    else if (n.type === 'group') nodes.push({ ...base, type: 'group' })
    else kept.nodes.push(n)
  }
  const ids = new Set(nodes.map((n) => n.id))
  const edges: CanvasEdge[] = []
  for (const e of list(raw.edges)) {
    if (isRecord(e) && typeof e.id === 'string' && typeof e.fromNode === 'string' && typeof e.toNode === 'string' && ids.has(e.fromNode) && ids.has(e.toNode)) edges.push(e as CanvasEdge)
    else kept.edges.push(e)
  }
  const doc: CanvasDoc = { ...raw, nodes, edges }
  Object.defineProperty(doc, KEEP, { value: kept, enumerable: true })
  return doc
}

/** Text that parses, or null; for checks that must not throw */
export function tryParseCanvas(text: string): CanvasDoc | null {
  try {
    return parseCanvas(text)
  } catch {
    return null
  }
}

/** Write a .canvas file the way Obsidian does: tab-indented JSON, with anything Hatch didn't show put back. */
export function serializeCanvas(doc: CanvasDoc): string {
  const kept = (doc as { [KEEP]?: Kept })[KEEP]
  // Edges kept aside stay only while both their ends exist somewhere in the file
  const all = new Set([...doc.nodes.map((n) => n.id), ...(kept?.nodes ?? []).map((n) => (n as { id?: string })?.id)])
  const keptEdges = (kept?.edges ?? []).filter((e) => {
    const x = e as { fromNode?: string; toNode?: string }
    return !x || typeof x !== 'object' || (all.has(x.fromNode) && all.has(x.toNode))
  })
  return JSON.stringify({ ...doc, nodes: [...doc.nodes, ...(kept?.nodes ?? [])], edges: [...doc.edges, ...keptEdges] }, null, '\t')
}

/**
 * A canvas's text with its file cards pointed at where the files went
 * (`where` maps old path to new). Null when nothing changes, or the text
 * isn't a canvas, so the caller never rewrites a file it has no reason to.
 */
export function remapCanvasFiles(text: string, where: ReadonlyMap<string, string>): string | null {
  const doc = tryParseCanvas(text)
  if (!doc || !doc.nodes.some((n) => n.type === 'file' && where.has(n.file))) return null
  return serializeCanvas({ ...doc, nodes: doc.nodes.map((n) => (n.type === 'file' && where.has(n.file) ? { ...n, file: where.get(n.file)! } : n)) })
}

export const newId = () => {
  const b = crypto.getRandomValues(new Uint8Array(8))
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
}

export function bounds(nodes: CanvasNode[]) {
  if (!nodes.length) return { x: 0, y: 0, width: 0, height: 0 }
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const n of nodes) {
    x0 = Math.min(x0, n.x)
    y0 = Math.min(y0, n.y)
    x1 = Math.max(x1, n.x + n.width)
    y1 = Math.max(y1, n.y + n.height)
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

/** The point on a node's side where an edge attaches. */
export function anchor(n: CanvasNode, side: Side) {
  switch (side) {
    case 'top':
      return { x: n.x + n.width / 2, y: n.y }
    case 'bottom':
      return { x: n.x + n.width / 2, y: n.y + n.height }
    case 'left':
      return { x: n.x, y: n.y + n.height / 2 }
    case 'right':
      return { x: n.x + n.width, y: n.y + n.height / 2 }
  }
}

/** The side of `a` that faces `b` best. */
export function facing(a: CanvasNode, b: CanvasNode): Side {
  const dx = b.x + b.width / 2 - (a.x + a.width / 2)
  const dy = b.y + b.height / 2 - (a.y + a.height / 2)
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'bottom' : 'top'
}

const out: Record<Side, [number, number]> = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] }

/** A smooth SVG path between two nodes, leaving and entering square to their sides. */
export function edgePath(from: CanvasNode, to: CanvasNode, e: Pick<CanvasEdge, 'fromSide' | 'toSide'>) {
  const fs = e.fromSide ?? facing(from, to)
  const ts = e.toSide ?? facing(to, from)
  const a = anchor(from, fs)
  const b = anchor(to, ts)
  const d = Math.max(40, Math.hypot(b.x - a.x, b.y - a.y) / 2.5)
  const c1 = { x: a.x + out[fs][0] * d, y: a.y + out[fs][1] * d }
  const c2 = { x: b.x + out[ts][0] * d, y: b.y + out[ts][1] * d }
  // Label sits at the curve's midpoint
  const mid = { x: 0.125 * a.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * b.x, y: 0.125 * a.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * b.y }
  return { d: `M${a.x},${a.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${b.x},${b.y}`, end: b, endSide: ts, mid }
}

export { canRedo, canUndo, emptyHistory, type History, HISTORY_LIMIT, recordHistory, redoHistory, undoHistory } from './history.ts'

/** Whether two boards would save as the same file. Cheap enough to run once per edit, not per pointer move. */
export function sameCanvas(a: CanvasDoc, b: CanvasDoc): boolean {
  return a === b || serializeCanvas(a) === serializeCanvas(b)
}
