import { parseYaml, stringifyYaml, type YamlMap, type YamlValue } from '@hatch/yaml'
import { evaluate, type Node, ParseError, parseExpr, propValue, type Scope } from './expr.ts'
import { asDate, compare, EvalError, type FileInfo, toText, truthy, type Value } from './values.ts'

/**
 * Obsidian Bases: a `.base` file is YAML with filters, formulas, property
 * names and views. The parsed YAML is the source of truth, so fields Hatch
 * doesn't know are written back as they were.
 */

export class BaseParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BaseParseError'
  }
}

export interface BaseDoc {
  data: YamlMap
}

export type ViewType = 'table' | 'cards' | 'list' | (string & {})

export interface SortRule {
  property: string
  direction: 'ASC' | 'DESC'
}

/** Grouping (a board's columns). `order` (a Hatch addition) puts these values first, in this order, and shows them even with no notes */
export interface GroupRule extends SortRule {
  order: string[]
}

export interface ViewInfo {
  type: ViewType
  name: string
  limit: number | null
  order: string[]
  sort: SortRule[]
  groupBy: GroupRule | null
  image: string | null
  summaries: Record<string, string>
  /** Chart views (a Hatch addition): what goes along the bottom, what is measured, and how */
  chart: {
    kind: 'bar' | 'hbar' | 'line'
    x: string | null
    y: string | null
    aggregate: Aggregate
    /** Where the scale starts: 1 for a 1 to 5 score. 0 unless set */
    min: number | null
    /** The caption over the chart. Made from what it measures unless set */
    title: string | null
  }
  /** Calendar views (a Hatch addition): the property that places each note on a day */
  date: string | null
  /** Table views (a Hatch addition): how many columns from the left stay in view while the table scrolls sideways. The first, unless set */
  pinned: number
}

export type Aggregate = 'count' | 'sum' | 'average' | 'min' | 'max'
export const AGGREGATES: Aggregate[] = ['count', 'sum', 'average', 'min', 'max']

export function parseBase(text: string): BaseDoc {
  let v: YamlValue
  try {
    v = parseYaml(text)
  } catch (e) {
    throw new BaseParseError(e instanceof Error ? e.message : String(e))
  }
  if (v === null) return { data: {} }
  if (typeof v !== 'object' || Array.isArray(v)) throw new BaseParseError('A base file must be a map of settings')
  for (const k of ['filters', 'formulas', 'properties', 'views'] as const) {
    const x = v[k]
    if (x === undefined || x === null) continue
    if (k === 'views' ? !Array.isArray(x) : k === 'filters' ? typeof x !== 'string' && (typeof x !== 'object' || Array.isArray(x)) : typeof x !== 'object' || Array.isArray(x))
      throw new BaseParseError(`"${k}" isn't in the shape a base expects`)
  }
  return { data: v }
}

export function serializeBase(doc: BaseDoc): string {
  return stringifyYaml(doc.data)
}

/** A new base: a table of the notes in a folder, or the whole vault (notes only, so it never lists itself) */
export function newBaseText(folder: string): string {
  const doc: YamlMap = {}
  doc.filters = { and: [...(folder ? [`file.inFolder(${JSON.stringify(folder)})`] : []), 'file.ext == "md"'] }
  doc.views = [{ type: 'table', name: 'Table', order: ['file.name', 'file.mtime'] }]
  return stringifyYaml(doc)
}

export const NEW_BASE = `views:
  - type: table
    name: Table
    order:
      - file.name
      - file.mtime
`

const clone = <T>(v: T): T => structuredClone(v)

// -- reading settings --------------------------------------------------------------

const asMap = (v: YamlValue | undefined): YamlMap => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
const asStr = (v: YamlValue | undefined): string | null => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null)

/** "status" and "note.status" are the same property */
export function normalizeId(id: string): string {
  const s = id.trim()
  return /^(file|formula|note)\./.test(s) ? s : `note.${s}`
}

function sortRule(v: YamlValue | undefined): SortRule | null {
  const m = asMap(v)
  const p = asStr(m.property)
  if (!p) return null
  return { property: normalizeId(p), direction: asStr(m.direction)?.toUpperCase() === 'DESC' ? 'DESC' : 'ASC' }
}

/** groupBy as it's written to the file, leaving out an empty column order */
export function groupByYaml(rule: { property: string; direction: 'ASC' | 'DESC'; order?: string[] }): Record<string, YamlValue> {
  return rule.order?.length ? { property: rule.property, direction: rule.direction, order: rule.order } : { property: rule.property, direction: rule.direction }
}

function groupRule(v: YamlValue | undefined): GroupRule | null {
  const rule = sortRule(v)
  if (!rule) return null
  const order = asMap(v).order
  return { ...rule, order: [...new Set((Array.isArray(order) ? order : []).flatMap((o) => (o === null || typeof o === 'object' ? [] : [String(o)])))] }
}

export function views(doc: BaseDoc): ViewInfo[] {
  const list = Array.isArray(doc.data.views) ? doc.data.views : []
  const out = list.map((raw, i): ViewInfo => {
    const v = asMap(raw)
    const limit = typeof v.limit === 'number' && v.limit > 0 ? Math.floor(v.limit) : null
    return {
      type: asStr(v.type) ?? 'table',
      name: asStr(v.name) ?? `View ${i + 1}`,
      limit,
      order: [...new Set((Array.isArray(v.order) ? v.order : []).flatMap((o) => (asStr(o) ? [normalizeId(asStr(o)!)] : [])))],
      sort: (Array.isArray(v.sort) ? v.sort : []).flatMap((s) => sortRule(s) ?? []),
      groupBy: groupRule(v.groupBy),
      image: asStr(v.image) ? normalizeId(asStr(v.image)!) : null,
      chart: {
        kind: v.chart === 'hbar' || v.chart === 'line' ? v.chart : 'bar',
        x: asStr(v.x) ? normalizeId(asStr(v.x)!) : null,
        y: asStr(v.y) ? normalizeId(asStr(v.y)!) : null,
        aggregate: AGGREGATES.includes(v.aggregate as Aggregate) ? (v.aggregate as Aggregate) : v.y ? 'sum' : 'count',
        min: typeof v.min === 'number' && Number.isFinite(v.min) ? v.min : null,
        title: asStr(v.title) ?? null,
      },
      date: asStr(v.date) ? normalizeId(asStr(v.date)!) : null,
      pinned: typeof v.pinned === 'number' && Number.isInteger(v.pinned) && v.pinned >= 0 ? v.pinned : 1,
      summaries: Object.fromEntries(Object.entries(asMap(v.summaries)).flatMap(([k, s]) => (asStr(s) ? [[normalizeId(k), asStr(s)!]] : []))),
    }
  })
  return out.length
    ? out
    : [
        {
          type: 'table',
          name: 'Table',
          limit: null,
          order: ['file.name'],
          sort: [],
          groupBy: null,
          image: null,
          summaries: {},
          chart: { kind: 'bar', x: null, y: null, aggregate: 'count', min: null, title: null },
          date: null,
          pinned: 1,
        },
      ]
}

export function formulas(doc: BaseDoc): Record<string, string> {
  return Object.fromEntries(Object.entries(asMap(doc.data.formulas)).flatMap(([k, v]) => (asStr(v) !== null ? [[k, asStr(v)!]] : [])))
}

const FILE_NAMES = new Map(
  Object.entries({ mtime: 'Modified', ctime: 'Created', ext: 'Extension', folder: 'Folder', path: 'Path', size: 'Size', tags: 'Tags', links: 'Links', backlinks: 'Backlinks' }),
)

/** Formula names: letters, numbers and underscores, and nothing that names a built-in object property */
export const validFormulaName = (n: string) => /^[\p{L}_][\p{L}\p{N}_]{0,63}$/u.test(n) && !['__proto__', 'constructor', 'prototype'].includes(n)

export function displayName(doc: BaseDoc, id: string): string {
  const props = asMap(doc.data.properties)
  const bare = id.replace(/^note\./, '')
  const named = asStr(asMap(props[id]).displayName) ?? asStr(asMap(props[bare]).displayName)
  if (named) return named
  if (id === 'file.name') return 'Name'
  if (id === 'file.basename') return 'Name'
  const short = id.replace(/^(note|formula)\./, '')
  if (id.startsWith('file.')) return FILE_NAMES.get(short.slice(5)) ?? short
  return short
}

// -- editing (each returns a new doc) ----------------------------------------------

function viewsArray(d: YamlMap): YamlValue[] {
  if (!Array.isArray(d.views) || !d.views.length) d.views = [{ type: 'table', name: 'Table', order: ['file.name'] }]
  return d.views
}

/** Change one view's settings. `null` removes a setting. */
export function updateView(doc: BaseDoc, index: number, patch: Record<string, YamlValue | undefined>): BaseDoc {
  const data = clone(doc.data)
  const list = viewsArray(data)
  const v = asMap(list[index])
  if (!list[index] || typeof list[index] !== 'object') list[index] = v
  for (const [k, val] of Object.entries(patch)) {
    if (val === undefined || val === null) delete v[k]
    else v[k] = val
  }
  return { data }
}

export function addView(doc: BaseDoc, type: ViewType, name: string, copyFrom?: number): BaseDoc {
  const data = clone(doc.data)
  const list = viewsArray(data)
  const base = copyFrom !== undefined && list[copyFrom] ? clone(asMap(list[copyFrom])) : { order: ['file.name'] }
  list.push({ ...base, type, name })
  return { data }
}

export function removeView(doc: BaseDoc, index: number): BaseDoc {
  const data = clone(doc.data)
  const list = viewsArray(data)
  if (list.length > 1) list.splice(index, 1)
  return { data }
}

export function setFormula(doc: BaseDoc, name: string, expr: string | null): BaseDoc {
  const data = clone(doc.data)
  const f = asMap(data.formulas)
  if (expr === null) delete f[name]
  else if (validFormulaName(name)) Object.defineProperty(f, name, { value: expr, enumerable: true, writable: true, configurable: true })
  data.formulas = f
  if (!Object.keys(f).length) delete data.formulas
  return { data }
}

export function setDisplayName(doc: BaseDoc, id: string, name: string | null): BaseDoc {
  const data = clone(doc.data)
  const props = asMap(data.properties)
  const key = Object.hasOwn(props, id) ? id : Object.hasOwn(props, id.replace(/^note\./, '')) ? id.replace(/^note\./, '') : id
  const p = asMap(props[key])
  if (name) p.displayName = name
  else delete p.displayName
  if (Object.keys(p).length) props[key] = p
  else delete props[key]
  data.properties = props
  if (!Object.keys(props).length) delete data.properties
  return { data }
}

// -- filters -----------------------------------------------------------------------

export type FilterNode = { k: 'expr'; src: string; node: Node | null; error: string | null } | { k: 'and' | 'or' | 'not'; items: FilterNode[] }

export function compileFilter(v: YamlValue | undefined, depth = 0): FilterNode | null {
  if (v === undefined || v === null) return null
  if (depth > 32) return { k: 'expr', src: '', node: null, error: 'Filters are nested too deep' }
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
    const src = String(v)
    try {
      return { k: 'expr', src, node: parseExpr(src), error: null }
    } catch (e) {
      return { k: 'expr', src, node: null, error: e instanceof ParseError ? `${e.message} in "${src}"` : String(e) }
    }
  }
  if (Array.isArray(v)) return { k: 'and', items: v.flatMap((x) => compileFilter(x, depth + 1) ?? []) }
  const m = v
  for (const k of ['and', 'or', 'not'] as const) {
    if (Object.hasOwn(m, k)) {
      const raw = m[k]
      const items = (Array.isArray(raw) ? raw : [raw]).flatMap((x) => compileFilter(x ?? null, depth + 1) ?? [])
      return { k, items }
    }
  }
  return { k: 'expr', src: '', node: null, error: 'A filter needs "and", "or" or "not"' }
}

export function filterErrors(f: FilterNode | null, out: string[] = []): string[] {
  if (!f) return out
  if (f.k === 'expr') {
    if (f.error) out.push(f.error)
  } else f.items.forEach((x) => filterErrors(x, out))
  return out
}

function passes(f: FilterNode | null, scope: Scope): boolean {
  if (!f) return true
  switch (f.k) {
    case 'expr':
      if (!f.node) return false
      try {
        return truthy(evaluate(f.node, scope))
      } catch {
        return false
      }
    case 'and':
      return f.items.every((x) => passes(x, scope))
    case 'or':
      return f.items.some((x) => passes(x, scope))
    case 'not':
      return !f.items.some((x) => passes(x, scope))
  }
}

/** A view's own filters as a flat list, when they're simple enough to edit as rows */
export function simpleFilters(v: YamlValue | undefined): { mode: 'and' | 'or'; items: string[] } | null {
  if (v === undefined || v === null) return { mode: 'and', items: [] }
  if (typeof v === 'string') return { mode: 'and', items: [v] }
  if (typeof v !== 'object' || Array.isArray(v)) return null
  const keys = Object.keys(v)
  if (keys.length !== 1 || (keys[0] !== 'and' && keys[0] !== 'or')) return null
  const items = v[keys[0]]
  if (!Array.isArray(items) || !items.every((i) => typeof i === 'string')) return null
  return { mode: keys[0], items: items }
}

/** The note a view's New button starts from (a Hatch key; Obsidian keeps it and ignores it) */
export function viewTemplate(doc: BaseDoc, index: number): string | null {
  const list = Array.isArray(doc.data.views) ? doc.data.views : []
  const t = asMap(list[index]).template
  return typeof t === 'string' && t.trim() ? t.trim() : null
}

export function viewFiltersRaw(doc: BaseDoc, index: number): YamlValue | undefined {
  const list = Array.isArray(doc.data.views) ? doc.data.views : []
  return asMap(list[index]).filters
}

// -- running a view ----------------------------------------------------------------

const TOTAL_BUDGET = 5_000_000

export interface BaseContext {
  files: FileInfo[]
  /** The base file, or the note a base is embedded in */
  self: FileInfo | null
  resolve(target: string, from: string): string | null
  backlinks(path: string): string[]
  now?: number
  /** Work allowed for the whole view (tests make it small) */
  budget?: number
}

export interface Row {
  file: FileInfo
  /** A column's value. Errors come back as EvalError. */
  get(id: string): Value | EvalError
}

export interface Group {
  key: Value
  label: string
  rows: Row[]
}

export interface Result {
  view: ViewInfo
  columns: string[]
  rows: Row[]
  groups: Group[] | null
  /** Matching rows before the view's limit */
  total: number
  errors: string[]
}

/** Run a view: filter the vault's files, work out formulas, sort, group and limit */
export function runView(doc: BaseDoc, index: number, ctx: BaseContext): Result {
  const allViews = views(doc)
  const view = allViews[Math.min(Math.max(0, index), allViews.length - 1)]!
  const errors: string[] = []
  const globalF = compileFilter(doc.data.filters)
  const viewF = compileFilter(viewFiltersRaw(doc, index))
  filterErrors(globalF, errors)
  filterErrors(viewF, errors)

  const compiled = new Map<string, Node | Error>()
  for (const [name, src] of Object.entries(formulas(doc))) {
    try {
      compiled.set(name, parseExpr(src))
    } catch (e) {
      compiled.set(name, e as Error)
      errors.push(`Formula "${name}": ${(e as Error).message}`)
    }
  }
  const byPath = new Map(ctx.files.map((f) => [f.path, f]))
  const now = ctx.now ?? Date.now()
  // One budget for the whole view, so a heavy filter can't cost seconds on every file
  const budget = { steps: 0, limit: ctx.budget ?? TOTAL_BUDGET }

  const makeRow = (file: FileInfo): Row & { scope: Scope } => {
    const cache = new Map<string, Value | EvalError>()
    const busy = new Set<string>()
    const scope: Scope = {
      file,
      self: ctx.self,
      now,
      fileAt: (p) => byPath.get(p) ?? null,
      resolve: ctx.resolve,
      backlinks: ctx.backlinks,
      budget,
      formula(name) {
        const v = formulaValue(name)
        if (v instanceof EvalError) throw v
        return v
      },
    }
    const formulaValue = (name: string): Value | EvalError => {
      if (cache.has(name)) return cache.get(name)!
      const f = compiled.get(name)
      if (!f) return null
      if (f instanceof Error) return new EvalError(f.message)
      if (busy.has(name)) return new EvalError(`Formula "${name}" uses itself`)
      busy.add(name)
      let v: Value | EvalError
      try {
        v = evaluate(f, scope)
      } catch (e) {
        v = e instanceof EvalError ? e : new EvalError(String(e))
      }
      busy.delete(name)
      cache.set(name, v)
      return v
    }
    const get = (id: string): Value | EvalError => {
      const nid = normalizeId(id)
      if (nid.startsWith('formula.')) return formulaValue(nid.slice(8))
      if (nid.startsWith('note.')) {
        const k = nid.slice(5)
        return file.props && Object.hasOwn(file.props, k) ? propValue(file.props[k], scope, file.path) : null
      }
      try {
        return evaluate(parseIdCached(nid), scope)
      } catch (e) {
        return e instanceof EvalError ? e : new EvalError(String(e))
      }
    }
    return { file, get, scope }
  }

  let rows = ctx.files.map(makeRow).filter((r) => budget.steps <= budget.limit && passes(globalF, r.scope) && passes(viewF, r.scope))
  if (budget.steps > budget.limit) {
    errors.push('This collection takes too much work to show. Make its filters or formulas simpler.')
    rows = []
  }
  const total = rows.length

  if (view.sort.length) {
    const keyed = rows.map((r) => ({ r, keys: view.sort.map((s) => clean(r.get(s.property))) }))
    keyed.sort((a, b) => {
      for (let i = 0; i < view.sort.length; i++) {
        const c = compare(a.keys[i]!, b.keys[i]!)
        // Empty values stay last either way
        const empty = isEmpty(a.keys[i]!) || isEmpty(b.keys[i]!)
        if (c) return view.sort[i]!.direction === 'DESC' && !empty ? -c : c
      }
      return 0
    })
    rows = keyed.map((k) => k.r)
  }
  if (view.limit) rows = rows.slice(0, view.limit)

  let groups: Group[] | null = null
  if (view.groupBy) {
    const g = view.groupBy
    const map = new Map<string, Group>()
    for (const r of rows) {
      const key = clean(r.get(g.property))
      const label = toText(key)
      let grp = map.get(label)
      if (!grp) map.set(label, (grp = { key, label, rows: [] }))
      grp.rows.push(r)
    }
    // Columns in the view's own order come first, even empty ones, so a card can be moved into them
    for (const label of g.order) if (!map.has(label)) map.set(label, { key: label, label, rows: [] })
    const at = (label: string) => {
      const i = g.order.indexOf(label)
      return i < 0 ? Infinity : i
    }
    groups = [...map.values()].sort((a, b) => {
      const o = at(a.label) - at(b.label)
      if (o || at(a.label) !== Infinity) return o
      const c = compare(a.key, b.key)
      return g.direction === 'DESC' && !isEmpty(a.key) && !isEmpty(b.key) ? -c : c
    })
  }
  const columns = view.order.length ? view.order : ['file.name']
  return { view, columns, rows, groups, total, errors }
}

const isEmpty = (v: Value) => v === null || v === '' || (Array.isArray(v) && !v.length)

const clean = (v: Value | EvalError): Value => (v instanceof EvalError ? null : v)

const idCache = new Map<string, Node>()
function parseIdCached(id: string): Node {
  let n = idCache.get(id)
  if (!n) {
    // "file.name" reads as an expression. Anything else (odd characters in a name) is just missing.
    try {
      n = parseExpr(id)
    } catch {
      n = { k: 'lit', v: null }
    }
    if (idCache.size > 500) idCache.clear()
    idCache.set(id, n)
  }
  return n
}

// -- summaries ---------------------------------------------------------------------

export const SUMMARIES = ['Count', 'Filled', 'Empty', 'Unique', 'Sum', 'Average', 'Median', 'Stddev', 'Min', 'Max', 'Range', 'Earliest', 'Latest', 'Checked', 'Unchecked'] as const

/** Averages and spreads are read, not computed with: two decimals, so 7.166667 shows as 7.17 */
const round2 = (n: number) => Math.round(n * 100) / 100

export function summarize(kind: string, values: Value[]): Value {
  const filled = values.filter((v) => v !== null && v !== '' && !(Array.isArray(v) && !v.length))
  const nums = filled.flatMap((v) => (typeof v === 'number' ? [v] : typeof v === 'string' && v.trim() && !Number.isNaN(Number(v)) ? [Number(v)] : []))
  const dates = filled.flatMap((v) => asDate(v) ?? [])
  switch (kind) {
    case 'Count':
      return values.length
    case 'Filled':
      return filled.length
    case 'Empty':
      return values.length - filled.length
    case 'Unique':
      return new Set(filled.map((v) => `${typeof v}:${toText(v)}`)).size
    case 'Sum':
      return nums.reduce((a, b) => a + b, 0)
    case 'Average':
      return nums.length ? round2(nums.reduce((a, b) => a + b, 0) / nums.length) : null
    case 'Median': {
      if (!nums.length) return null
      const s = [...nums].sort((a, b) => a - b)
      const m = s.length >> 1
      return s.length % 2 ? s[m]! : round2((s[m - 1]! + s[m]!) / 2)
    }
    case 'Stddev': {
      if (!nums.length) return null
      const mean = nums.reduce((a, b) => a + b, 0) / nums.length
      return round2(Math.sqrt(nums.reduce((a, b) => a + (b - mean) ** 2, 0) / nums.length))
    }
    case 'Min':
      return nums.length ? nums.reduce((a, b) => (b < a ? b : a)) : null
    case 'Max':
      return nums.length ? nums.reduce((a, b) => (b > a ? b : a)) : null
    case 'Range':
      return nums.length ? nums.reduce((a, b) => (b > a ? b : a)) - nums.reduce((a, b) => (b < a ? b : a)) : null
    case 'Earliest':
      return dates.length ? dates.reduce((a, b) => (b.ms < a.ms ? b : a)) : null
    case 'Latest':
      return dates.length ? dates.reduce((a, b) => (b.ms > a.ms ? b : a)) : null
    case 'Checked':
      return values.filter((v) => v === true).length
    case 'Unchecked':
      return values.filter((v) => v !== true).length
  }
  return null
}

// -- charts ------------------------------------------------------------------------

export interface ChartPoint {
  label: string
  value: number
}

/**
 * One bar or point per value of `x` (each list item counts on its own, so
 * tags chart well), measured by `y`. Dates group by day. Points come in `x`
 * order, at most `max` of them.
 */
export function chartData(rows: Row[], chart: Pick<ViewInfo['chart'], 'kind' | 'x' | 'y' | 'aggregate'>, max = 60): ChartPoint[] {
  if (!chart.x) return []
  const groups = new Map<string, { key: Value; values: number[]; n: number }>()
  for (const r of rows) {
    const xv = r.get(chart.x)
    if (xv instanceof EvalError) continue
    const xs = Array.isArray(xv) ? xv : [xv]
    let y: number | null = null
    if (chart.y) {
      const yv = r.get(chart.y)
      y = typeof yv === 'number' ? yv : typeof yv === 'string' && yv.trim() && !Number.isNaN(Number(yv)) ? Number(yv) : typeof yv === 'boolean' ? Number(yv) : null
    }
    for (const x of xs) {
      const d = asDate(x)
      const label = d ? toText(d).slice(0, 10) : toText(x) || 'Empty'
      let g = groups.get(label)
      if (!g) groups.set(label, (g = { key: d ?? x, values: [], n: 0 }))
      g.n++
      if (y !== null) g.values.push(y)
    }
  }
  const agg = (g: { values: number[]; n: number }): number => {
    const v = g.values
    switch (chart.aggregate) {
      case 'count':
        return g.n
      case 'sum':
        return v.reduce((a, b) => a + b, 0)
      case 'average':
        return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0
      case 'min':
        return v.length ? v.reduce((a, b) => (b < a ? b : a)) : 0
      case 'max':
        return v.length ? v.reduce((a, b) => (b > a ? b : a)) : 0
    }
  }
  return [...groups]
    .sort((a, b) => (a[0] === 'Empty' ? 1 : b[0] === 'Empty' ? -1 : compare(a[1].key, b[1].key)))
    .slice(0, max)
    .map(([label, g]) => ({ label, value: agg(g) }))
}

// -- new items -----------------------------------------------------------------------

/**
 * What a new note needs to show up in a view: the folder from file.inFolder()
 * and properties from simple `prop == value` filters. Only filters every
 * note must pass are used (the top level and "and" lists), so the guess is
 * never wrong, only sometimes incomplete.
 */
export function newItemSeed(doc: BaseDoc, index: number): { folder: string | null; properties: Record<string, string | number | boolean> } {
  const out = { folder: null as string | null, properties: {} as Record<string, string | number | boolean> }
  const visit = (f: FilterNode | null) => {
    if (!f) return
    if (f.k === 'and') return f.items.forEach(visit)
    if (f.k !== 'expr' || !f.node) return
    const n = f.node
    if (n.k === 'call' && n.callee.k === 'member' && n.callee.name === 'inFolder' && n.callee.obj.k === 'id' && n.callee.obj.name === 'file') {
      const a = n.args[0]
      if (a?.k === 'lit' && typeof a.v === 'string') out.folder = a.v.replace(/^\/+|\/+$/g, '')
      return
    }
    if (n.k === 'bin' && n.op === '&&') return [n.a, n.b].forEach((x) => visit({ k: 'expr', src: '', node: x, error: null }))
    if (n.k !== 'bin' || n.op !== '==') return
    const name = propName(n.a) ?? propName(n.b)
    const lit = literal(n.a) ?? literal(n.b)
    if (name && (typeof lit === 'string' || typeof lit === 'number' || typeof lit === 'boolean')) out.properties[name] = lit
  }
  visit(compileFilter(doc.data.filters))
  visit(compileFilter(viewFiltersRaw(doc, index)))
  return out
}

function literal(n: Node): Value | undefined {
  if (n.k === 'lit') return n.v
  if (n.k === 'un' && n.op === '-' && n.a.k === 'lit' && typeof n.a.v === 'number') return -n.a.v
  return undefined
}

function propName(n: Node): string | null {
  if (n.k === 'id' && n.name !== 'file' && n.name !== 'note' && n.name !== 'formula' && n.name !== 'this') return n.name
  if (n.k === 'member' && n.obj.k === 'id' && n.obj.name === 'note') return n.name
  return null
}

// -- charts for other places (the chart block) -----------------------------------

/**
 * Labels and numbers for a chart of a collection: a view's rows, grouped by
 * `x` and measured by `y` (the view's own chart settings unless given).
 * `keep` drops rows, so a published page only counts published notes.
 */
export function collectionChart(
  doc: BaseDoc,
  ctx: BaseContext,
  o: { view: string | null; x: string | null; y: string | null; aggregate: string | null },
  keep: (path: string) => boolean = () => true,
): { labels: string[]; series: { title: string; data: number[] }[] } | string {
  const all = views(doc)
  const index = o.view ? all.findIndex((v) => v.name.toLowerCase() === o.view!.toLowerCase()) : 0
  if (index < 0) return `This collection has no view called "${o.view}"`
  const result = runView(doc, index, ctx)
  if (result.errors.length) return result.errors[0]!
  const own = all[index]!.chart
  const prop = (p: string | null) => (p && !p.includes('.') ? `note.${p}` : p)
  const x = prop(o.x) ?? own.x ?? result.view.groupBy?.property ?? null
  if (!x) return 'Say which property to group by with "x", like x: status'
  const y = prop(o.y) ?? (o.x ? null : own.y)
  const AGG = ['sum', 'average', 'min', 'max', 'count'] as const
  const aggregate = (AGG as readonly string[]).includes(o.aggregate ?? '') ? (o.aggregate as Aggregate) : y ? (o.x ? 'sum' : own.aggregate) : 'count'
  const points = chartData(
    result.rows.filter((r) => keep(r.file.path)),
    { kind: 'bar', x, y, aggregate },
  )
  return { labels: points.map((p) => p.label), series: [{ title: y ? displayName(doc, y) : 'Notes', data: points.map((p) => p.value) }] }
}
