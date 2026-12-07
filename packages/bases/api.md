# @hatchmd/bases public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/bases

```ts
function addDuration: (d: bases/values:BaseDate, dur: bases/values:Dur, sign: 1 | -1) => bases/values:BaseDate
function addView: (doc: bases/base:BaseDoc, type: bases/base:ViewType, name: string, copyFrom?: number) => bases/base:BaseDoc
type Aggregate = bases/base:Aggregate
const AGGREGATES: bases/base:Aggregate[]
function asDate: (v: bases/values:Value) => bases/values:BaseDate | null
interface BaseContext
  files: bases/values:FileInfo[]
  self: bases/values:FileInfo | null
  resolve: (target: string, from: string) => string | null
  backlinks: (path: string) => string[]
  now?: number | undefined
  budget?: number | undefined
class BaseDate
  new(ms: number, hasTime: boolean) => bases/values:BaseDate
  readonly ms: number
  readonly hasTime: boolean
  d: Date
interface BaseDoc
  data: yaml/index:YamlMap
class BaseDuration
  new(ms: number) => bases/values:BaseDuration
  readonly ms: number
class BaseFile
  new(info: bases/values:FileInfo) => bases/values:BaseFile
  readonly info: bases/values:FileInfo
  toString: () => string
class BaseLink
  new(target: string, display: string | null, path: string | null) => bases/values:BaseLink
  readonly target: string
  readonly display: string | null
  readonly path: string | null
  toString: () => string
class BaseParseError
  new(message: string) => bases/base:BaseParseError
  static captureStackTrace: (targetObject: object, constructorOpt?: Function) => void
  static prepareStackTrace: (err: Error, stackTraces: NodeJS.CallSite[]) => any
  static stackTraceLimit: number
  name: string
  message: string
  stack?: string | undefined
  cause?: unknown
function chartData: (rows: bases/base:Row[], chart: Pick<bases/base:ViewInfo["chart"], "kind" | "x" | "y" | "aggregate">, max?: number) => bases/base:ChartPoint[]
interface ChartPoint
  label: string
  value: number
function collectionChart: (doc: bases/base:BaseDoc, ctx: bases/base:BaseContext, o: { view: string | null; x: string | null; y: string | null; aggregate: string | null; }, keep?: (path: string) => boolean) => { labels: string[]; series: { title: string; data: number[]; }[]; } | string
function compare: (a: bases/values:Value, b: bases/values:Value) => number
function compileFilter: (v: yaml/index:YamlValue | undefined, depth?: number) => bases/base:FilterNode | null
function dateDiff: (a: bases/values:BaseDate, b: bases/values:BaseDate) => number
function displayName: (doc: bases/base:BaseDoc, id: string) => string
interface Dur
  months: number
  days: number
  ms: number
function durationField: (ms: number, name: string) => number | null
const durMs: (d: bases/values:Dur) => number
function equal: (a: bases/values:Value, b: bases/values:Value) => boolean
class EvalError
  new(message: string) => bases/values:EvalError
  static captureStackTrace: (targetObject: object, constructorOpt?: Function) => void
  static prepareStackTrace: (err: Error, stackTraces: NodeJS.CallSite[]) => any
  static stackTraceLimit: number
  name: string
  message: string
  stack?: string | undefined
  cause?: unknown
function evaluate: (n: bases/expr:Node, scope: bases/expr:Scope) => bases/values:Value
interface FileInfo
  path: string
  name: string
  basename: string
  ext: string
  folder: string
  size: number
  ctime: number
  mtime: number
  props: Record<string, unknown> | null
  tags: string[]
  links: string[]
  embeds: string[]
function filterErrors: (f: bases/base:FilterNode | null, out?: string[]) => string[]
type FilterNode = bases/base:FilterNode
function findCollection: (vault: vault/vault:Vault, target: string, from: string) => string | null
const folderRefsRewriter: vault/moves:FileRewriter
function formatDate: (d: bases/values:BaseDate, fmt: string) => string
function formulas: (doc: bases/base:BaseDoc) => Record<string, string>
interface Group
  key: bases/values:Value
  label: string
  rows: bases/base:Row[]
function groupByYaml: (rule: { property: string; direction: "ASC" | "DESC"; order?: string[]; }) => Record<string, yaml/index:YamlValue>
interface GroupRule
  order: string[]
  property: string
  direction: "ASC" | "DESC"
const isObj: (v: bases/values:Value) => v is { [k: string]: bases/values:Value; }
function mapBaseBlocks: (note: string, fn: (block: string) => string) => string
function moveFolderInExpr: (expr: string, moves: readonly (readonly [from: string, to: string])[]) => string
function moveFolderRefs: (src: string, moves: readonly (readonly [from: string, to: string])[]) => string
const moveFolderRefsInNote: (note: string, moves: readonly (readonly [from: string, to: string])[]) => string
const NEW_BASE: string
function newBaseText: (folder: string) => string
function newItemSeed: (doc: bases/base:BaseDoc, index: number) => { folder: string | null; properties: Record<string, string | number | boolean>; }
type Node = bases/expr:Node
function normalizeId: (id: string) => string
function parseBase: (text: string) => bases/base:BaseDoc
function parseDate: (s: string) => bases/values:BaseDate | null
function parseDuration: (s: string) => bases/values:Dur | null
class ParseError
  new(message: string, at: number) => bases/expr:ParseError
  static captureStackTrace: (targetObject: object, constructorOpt?: Function) => void
  static prepareStackTrace: (err: Error, stackTraces: NodeJS.CallSite[]) => any
  static stackTraceLimit: number
  readonly at: number
  name: string
  message: string
  stack?: string | undefined
  cause?: unknown
function parseExpr: (src: string) => bases/expr:Node
function propValue: (v: unknown, scope: Pick<bases/expr:Scope, "resolve">, from: string) => bases/values:Value
function referenced: (n: bases/expr:Node, out?: Set<string>) => Set<string>
function relativeDate: (d: bases/values:BaseDate, now?: number) => string
function removeView: (doc: bases/base:BaseDoc, index: number) => bases/base:BaseDoc
interface Result
  view: bases/base:ViewInfo
  columns: string[]
  rows: bases/base:Row[]
  groups: bases/base:Group[] | null
  total: number
  errors: string[]
interface Row
  file: bases/values:FileInfo
  get: (id: string) => bases/values:Value | bases/values:EvalError
function runView: (doc: bases/base:BaseDoc, index: number, ctx: bases/base:BaseContext) => bases/base:Result
function sameTarget: (a: bases/values:Value, b: bases/values:Value) => boolean
interface Scope
  file: bases/values:FileInfo
  self: bases/values:FileInfo | null
  formula: (name: string) => bases/values:Value
  fileAt: (path: string) => bases/values:FileInfo | null
  resolve: (target: string, from: string) => string | null
  backlinks: (path: string) => string[]
  locals?: Record<string, bases/values:Value> | undefined
  now: number
  budget?: { steps: number; limit?: number; } | undefined
function serializeBase: (doc: bases/base:BaseDoc) => string
function setDisplayName: (doc: bases/base:BaseDoc, id: string, name: string | null) => bases/base:BaseDoc
function setFormula: (doc: bases/base:BaseDoc, name: string, expr: string | null) => bases/base:BaseDoc
function simpleFilters: (v: yaml/index:YamlValue | undefined) => { mode: "and" | "or"; items: string[]; } | null
interface SortRule
  property: string
  direction: "ASC" | "DESC"
const SUMMARIES: readonly ["Count", "Filled", "Empty", "Unique", "Sum", "Average", "Median", "Stddev", "Min", "Max", "Range", "Earliest", "Latest", "Checked", "Unchecked"]
function summarize: (kind: string, values: bases/values:Value[]) => bases/values:Value
function toText: (v: bases/values:Value) => string
function truthy: (v: bases/values:Value) => boolean
function typeOf: (v: bases/values:Value) => string
function updateView: (doc: bases/base:BaseDoc, index: number, patch: Record<string, yaml/index:YamlValue | undefined>) => bases/base:BaseDoc
const validFormulaName: (n: string) => boolean
type Value = bases/values:Value
function vaultFiles: (vault: vault/vault:Vault) => bases/values:FileInfo[]
function viewFiltersRaw: (doc: bases/base:BaseDoc, index: number) => yaml/index:YamlValue | undefined
interface ViewInfo
  type: bases/base:ViewType
  name: string
  limit: number | null
  order: string[]
  sort: bases/base:SortRule[]
  groupBy: bases/base:GroupRule | null
  image: string | null
  summaries: Record<string, string>
  chart: { kind: "bar" | "hbar" | "line"; x: string | null; y: string | null; aggregate: bases/base:Aggregate; min: number | null; title: string | null; }
  date: string | null
  pinned: number
function views: (doc: bases/base:BaseDoc) => bases/base:ViewInfo[]
function viewTemplate: (doc: bases/base:BaseDoc, index: number) => string | null
type ViewType = bases/base:ViewType
```
