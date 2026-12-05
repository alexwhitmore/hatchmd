# @hatchmd/canvas public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/canvas

```ts
function anchor: (n: CanvasNode, side: Side) => { x: number; y: number; }
function bounds: (nodes: CanvasNode[]) => { x: number; y: number; width: number; height: number; }
const canRedo: (h: canvas/history:History<unknown>) => boolean
const canUndo: (h: canvas/history:History<unknown>) => boolean
type CanvasColor = string
interface CanvasDoc
  nodes: CanvasNode[]
  edges: CanvasEdge[]
interface CanvasEdge
  id: string
  fromNode: string
  fromSide?: Side | undefined
  fromEnd?: "none" | "arrow" | undefined
  toNode: string
  toSide?: Side | undefined
  toEnd?: "none" | "arrow" | undefined
  color?: string | undefined
  label?: string | undefined
type CanvasNode = (itself)
class CanvasParseError
  new(message?: string) => CanvasParseError
  new(message?: string, options?: ErrorOptions) => CanvasParseError
  static captureStackTrace: (targetObject: object, constructorOpt?: Function) => void
  static prepareStackTrace: (err: Error, stackTraces: NodeJS.CallSite[]) => any
  static stackTraceLimit: number
  name: string
  message: string
  stack?: string | undefined
  cause?: unknown
function edgePath: (from: CanvasNode, to: CanvasNode, e: Pick<CanvasEdge, "fromSide" | "toSide">) => { d: string; end: { x: number; y: number; }; endSide: Side; mid: { x: number; y: number; }; }
function emptyHistory: <T>(limit?: number) => canvas/history:History<T>
function facing: (a: CanvasNode, b: CanvasNode) => Side
interface History
  readonly past: readonly T[]
  readonly future: readonly T[]
  readonly limit: number
const HISTORY_LIMIT: 200
const newId: () => string
function parseCanvas: (text: string) => CanvasDoc
const PRESET_COLORS: Record<string, string>
function recordHistory: <T>(h: canvas/history:History<T>, before: T, after?: T, same?: (a: T, b: T) => boolean) => canvas/history:History<T>
function redoHistory: <T>(h: canvas/history:History<T>, current: T) => { history: canvas/history:History<T>; value: T; } | null
function remapCanvasFiles: (text: string, where: ReadonlyMap<string, string>) => string | null
function sameCanvas: (a: CanvasDoc, b: CanvasDoc) => boolean
function serializeCanvas: (doc: CanvasDoc) => string
type Side = (itself)
function tryParseCanvas: (text: string) => CanvasDoc | null
function undoHistory: <T>(h: canvas/history:History<T>, current: T) => { history: canvas/history:History<T>; value: T; } | null
```
