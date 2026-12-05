import {
  addDuration,
  asDate,
  BaseDate,
  BaseDuration,
  dateDiff,
  durationField,
  durMs,
  BaseFile,
  BaseLink,
  compare,
  equal,
  EvalError,
  formatDate,
  isObj,
  parseDate,
  parseDuration,
  relativeDate,
  sameTarget,
  toText,
  truthy,
  typeOf,
  type FileInfo,
  type Value,
} from './values.ts'

/**
 * The Bases expression language: what filters and formulas are written in.
 * `status != "done" && file.hasTag("book")`, `price / pages`, `due < today() + "1w"`.
 */

export type Node =
  | { k: 'lit'; v: Value }
  | { k: 'id'; name: string }
  | { k: 'member'; obj: Node; name: string }
  | { k: 'index'; obj: Node; idx: Node }
  | { k: 'call'; callee: Node; args: Node[] }
  | { k: 'un'; op: '!' | '-'; a: Node }
  | { k: 'bin'; op: string; a: Node; b: Node }
  | { k: 'list'; items: Node[] }

export class ParseError extends Error {
  constructor(
    message: string,
    readonly at: number,
  ) {
    super(message)
    this.name = 'ParseError'
  }
}

type Tok = { t: 'num'; v: number; at: number } | { t: 'str'; v: string; at: number } | { t: 'id'; v: string; at: number } | { t: 'op'; v: string; at: number } | { t: 'end'; at: number }

const OPS = ['===', '!==', '==', '!=', '>=', '<=', '&&', '||', '>', '<', '+', '-', '*', '/', '%', '!', '(', ')', '[', ']', ',', '.']

function lex(src: string): Tok[] {
  const out: Tok[] = []
  let i = 0
  while (i < src.length) {
    const c = src[i]!
    if (/\s/.test(c)) {
      i++
      continue
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = /^(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:[eE][-+]?[0-9]+)?/.exec(src.slice(i))!
      out.push({ t: 'num', v: Number(m[0]), at: i })
      i += m[0].length
      continue
    }
    if (c === '"' || c === "'") {
      let j = i + 1
      let s = ''
      while (j < src.length && src[j] !== c) {
        if (src[j] === '\\' && j + 1 < src.length) {
          const e = src[j + 1]!
          s += ({ n: '\n', t: '\t', r: '\r' } as Record<string, string>)[e] ?? e
          j += 2
        } else s += src[j++]
      }
      if (j >= src.length) throw new ParseError('A quote is never closed', i)
      out.push({ t: 'str', v: s, at: i })
      i = j + 1
      continue
    }
    const id = /^[\p{L}_$][\p{L}\p{N}_$]*/u.exec(src.slice(i))
    if (id) {
      out.push({ t: 'id', v: id[0], at: i })
      i += id[0].length
      continue
    }
    const op = OPS.find((o) => src.startsWith(o, i))
    if (!op) throw new ParseError(`Unexpected "${c}"`, i)
    out.push({ t: 'op', v: op === '===' ? '==' : op === '!==' ? '!=' : op, at: i })
    i += op.length
  }
  out.push({ t: 'end', at: src.length })
  return out
}

const LEVELS: string[][] = [['||'], ['&&'], ['==', '!='], ['<', '<=', '>', '>='], ['+', '-'], ['*', '/', '%']]

export function parseExpr(src: string): Node {
  if (src.length > 10_000) throw new ParseError('Expression is too long', 0)
  const toks = lex(src)
  let p = 0
  let depth = 0
  const peek = () => toks[p]!
  const isOp = (v: string) => {
    const t = peek()
    return t.t === 'op' && t.v === v
  }
  const expect = (v: string) => {
    if (!isOp(v)) throw new ParseError(`Expected "${v}"`, peek().at)
    p++
  }
  const binary = (level: number): Node => {
    if (level >= LEVELS.length) return unary()
    let a = binary(level + 1)
    for (;;) {
      const t = peek()
      if (t.t !== 'op' || !LEVELS[level]!.includes(t.v)) return a
      p++
      a = { k: 'bin', op: t.v, a, b: binary(level + 1) }
    }
  }
  const unary = (): Node => {
    if (++depth > 100) throw new ParseError('Expression is nested too deep', peek().at)
    try {
      if (isOp('!') || isOp('-')) {
        const op = (toks[p++] as { v: '!' | '-' }).v
        return { k: 'un', op, a: unary() }
      }
      return postfix(primary())
    } finally {
      depth--
    }
  }
  const args = (close: string): Node[] => {
    const out: Node[] = []
    if (isOp(close)) {
      p++
      return out
    }
    for (;;) {
      out.push(binary(0))
      if (isOp(',')) {
        p++
        if (isOp(close)) break
        continue
      }
      break
    }
    expect(close)
    return out
  }
  const postfix = (n: Node): Node => {
    for (;;) {
      if (isOp('.')) {
        p++
        const t = peek()
        if (t.t !== 'id') throw new ParseError('Expected a name after "."', t.at)
        p++
        n = { k: 'member', obj: n, name: t.v }
      } else if (isOp('(')) {
        p++
        n = { k: 'call', callee: n, args: args(')') }
      } else if (isOp('[')) {
        p++
        const idx = binary(0)
        expect(']')
        n = { k: 'index', obj: n, idx }
      } else return n
    }
  }
  const primary = (): Node => {
    const t = peek()
    p++
    if (t.t === 'num' || t.t === 'str') return { k: 'lit', v: t.v }
    if (t.t === 'id') {
      if (t.v === 'true') return { k: 'lit', v: true }
      if (t.v === 'false') return { k: 'lit', v: false }
      if (t.v === 'null') return { k: 'lit', v: null }
      return { k: 'id', name: t.v }
    }
    if (t.t === 'op' && t.v === '(') {
      const e = binary(0)
      expect(')')
      return e
    }
    if (t.t === 'op' && t.v === '[') return { k: 'list', items: args(']') }
    throw new ParseError(t.t === 'end' ? 'The expression ends too soon' : `Unexpected "${t.v}"`, t.at)
  }
  const n = binary(0)
  if (peek().t !== 'end') throw new ParseError(`Unexpected "${(peek() as { v: string }).v}"`, peek().at)
  return n
}

// -- evaluating --------------------------------------------------------------------

export interface Scope {
  /** The row's file */
  file: FileInfo
  /** The base file itself, or the note it's embedded in */
  self: FileInfo | null
  /** A formula's value for this row */
  formula(name: string): Value
  /** Files by path, for file() and links */
  fileAt(path: string): FileInfo | null
  resolve(target: string, from: string): string | null
  backlinks(path: string): string[]
  /** `value`, `index` and `acc` inside list.filter() and friends */
  locals?: Record<string, Value>
  now: number
  /** Work done so far, shared with nested list expressions so they can't multiply it */
  budget?: { steps: number; limit?: number }
}

/** A note property as a value: "[[Links]]" become links, everything else stays as written */
export function propValue(v: unknown, scope: Pick<Scope, 'resolve'>, from: string): Value {
  if (v === undefined || v === null) return null
  if (typeof v === 'string') {
    const m = /^\[\[([^\]|]+)(?:\|([^\]]*))?\]\]$/.exec(v.trim())
    if (m) return new BaseLink(m[1]!, m[2] ?? null, scope.resolve(m[1]!.replace(/#.*$/, ''), from))
    return v
  }
  if (typeof v === 'number' || typeof v === 'boolean') return v
  if (Array.isArray(v)) return v.map((x) => propValue(x, scope, from))
  if (typeof v === 'object') return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, propValue(x, scope, from)]))
  // Only a function or symbol is left, which a note's YAML can't hold
  return typeof v === 'bigint' ? Number(v) : null
}

const MAX_STEPS = 200_000

export function evaluate(n: Node, scope: Scope): Value {
  const budget = (scope.budget ??= { steps: 0 })
  const ev = (n: Node): Value => {
    if (++budget.steps > (budget.limit ?? MAX_STEPS)) throw new EvalError('This expression takes too long')
    switch (n.k) {
      case 'lit':
        return n.v
      case 'list':
        return n.items.map(ev)
      case 'id':
        return ident(n.name, scope)
      case 'member':
        // note.x, file.x and formula.x read straight from the row
        if (n.obj.k === 'id' && !scope.locals?.[n.obj.name]) {
          if (n.obj.name === 'note') return noteProp(scope.file, n.name, scope)
          if (n.obj.name === 'formula') return scope.formula(n.name)
        }
        return member(ev(n.obj), n.name, scope)
      case 'index': {
        const o = ev(n.obj)
        const i = ev(n.idx)
        if (Array.isArray(o) && typeof i === 'number') return o[i < 0 ? o.length + i : i] ?? null
        if (typeof o === 'string' && typeof i === 'number') return o[i < 0 ? o.length + i : i] ?? null
        if (typeof i === 'string') return member(o, i, scope)
        return null
      }
      case 'un': {
        const a = ev(n.a)
        if (n.op === '!') return !truthy(a)
        if (typeof a !== 'number') throw new EvalError(`Can't negate ${typeOf(a)}`)
        return -a
      }
      case 'bin': {
        if (n.op === '&&') return truthy(ev(n.a)) ? truthy(ev(n.b)) : false
        if (n.op === '||') return truthy(ev(n.a)) ? true : truthy(ev(n.b))
        return binary(n.op, ev(n.a), ev(n.b))
      }
      case 'call': {
        if (n.callee.k === 'id') {
          if (n.callee.name === 'if') {
            if (n.args.length < 2) throw new EvalError('if() needs a condition and a value')
            return truthy(ev(n.args[0]!)) ? ev(n.args[1]!) : n.args[2] ? ev(n.args[2]) : null
          }
          return globalFn(n.callee.name, n.args.map(ev), scope)
        }
        if (n.callee.k === 'member') {
          const target = ev(n.callee.obj)
          // List methods that take an expression run it once per item
          if (Array.isArray(target) && ['filter', 'map', 'reduce'].includes(n.callee.name))
            return listLambda(n.callee.name, target, n.args, scope, (body, locals) => evaluate(body, { ...scope, locals: { ...scope.locals, ...locals } }))
          return method(target, n.callee.name, n.args.map(ev), scope)
        }
        throw new EvalError('That is not a function')
      }
    }
  }
  return ev(n)
}

function ident(name: string, scope: Scope): Value {
  if (scope.locals && Object.hasOwn(scope.locals, name)) return scope.locals[name]!
  if (name === 'file') return new BaseFile(scope.file)
  if (name === 'this') return scope.self ? new BaseFile(scope.self) : null
  if (name === 'note') return noteObject(scope.file, scope)
  // A bare name is a note property
  return noteProp(scope.file, name, scope)
}

function noteProp(f: FileInfo, name: string, scope: Scope): Value {
  if (!f.props || !Object.hasOwn(f.props, name)) return null
  return propValue(f.props[name], scope, f.path)
}

function noteObject(f: FileInfo, scope: Scope): Value {
  if (!f.props) return {}
  return propValue(f.props, scope, f.path)
}

function fileMember(f: FileInfo, name: string, scope: Scope): Value {
  switch (name) {
    case 'name':
      return f.name
    case 'basename':
      return f.basename
    case 'path':
      return f.path
    case 'folder':
      return f.folder
    case 'ext':
      return f.ext
    case 'size':
      return f.size
    case 'ctime':
      return f.ctime > 0 ? new BaseDate(f.ctime, true) : null
    case 'mtime':
      return new BaseDate(f.mtime, true)
    case 'tags':
      return f.tags.map((t) => `#${t}`)
    case 'links':
      return f.links.map((p) => fileLink(p, scope))
    case 'embeds':
      return f.embeds.map((p) => fileLink(p, scope))
    case 'backlinks':
      return scope.backlinks(f.path).map((p) => fileLink(p, scope))
    case 'properties':
      return noteObject(f, scope)
    case 'file':
      return new BaseFile(f)
  }
  throw new EvalError(`Files have no "${name}"`)
}

function fileLink(path: string, scope: Scope): BaseLink {
  const f = scope.fileAt(path)
  return new BaseLink(path.replace(/\.md$/, ''), f ? f.basename : null, f ? path : null)
}

function member(o: Value, name: string, scope: Scope): Value {
  if (o instanceof BaseFile) return fileMember(o.info, name, scope)
  if (o instanceof BaseDuration) {
    const n = durationField(o.ms, name)
    if (n === null) throw new EvalError(`Durations have no "${name}"`)
    return n
  }
  if (o instanceof BaseDate) {
    const d = o.d
    switch (name) {
      case 'year':
        return d.getFullYear()
      case 'month':
        return d.getMonth() + 1
      case 'day':
        return d.getDate()
      case 'hour':
        return d.getHours()
      case 'minute':
        return d.getMinutes()
      case 'second':
        return d.getSeconds()
      case 'millisecond':
        return d.getMilliseconds()
    }
    throw new EvalError(`Dates have no "${name}"`)
  }
  if (typeof o === 'string' || Array.isArray(o)) {
    if (name === 'length') return o.length
    return null
  }
  if (isObj(o)) return Object.hasOwn(o, name) ? o[name]! : null
  if (o instanceof BaseLink && name === 'path') return o.path
  return null
}

function binary(op: string, a: Value, b: Value): Value {
  switch (op) {
    case '==':
      return equal(a, b)
    case '!=':
      return !equal(a, b)
    case '<':
      return ordered(a, b) < 0
    case '<=':
      return ordered(a, b) <= 0
    case '>':
      return ordered(a, b) > 0
    case '>=':
      return ordered(a, b) >= 0
    case '+':
    case '-': {
      // Dates move by durations: today() + "1w"
      // A date written as text ("2024-05-01") counts as a date next to another date or a duration
      const da = a instanceof BaseDate ? a : b instanceof BaseDate || b instanceof BaseDuration || (typeof b === 'string' && parseDuration(b)) ? asDate(a) : null
      if (a instanceof BaseDuration && b instanceof BaseDuration) return new BaseDuration(op === '+' ? a.ms + b.ms : a.ms - b.ms)
      if (da) {
        if (op === '-') {
          const db = asDate(b)
          if (db) return new BaseDuration(dateDiff(da, db))
        }
        const dur = b instanceof BaseDuration ? { months: 0, days: 0, ms: b.ms } : typeof b === 'number' ? { months: 0, days: 0, ms: b } : typeof b === 'string' ? parseDuration(b) : null
        if (!dur) throw new EvalError(`"${toText(b)}" is not a duration like "1d" or "2 weeks"`)
        return addDuration(da, dur, op === '+' ? 1 : -1)
      }
      if (op === '+' && (typeof a === 'string' || typeof b === 'string')) return capText(toText(a) + toText(b))
      if (op === '+' && Array.isArray(a) && Array.isArray(b)) {
        if (a.length + b.length > 100_000) throw new EvalError('That list is too long')
        return [...a, ...b]
      }
      return arith(op, a, b)
    }
    default:
      return arith(op, a, b)
  }
}

/** Built-ins pay for the work they do, so a short expression can't run for minutes */
function charge(scope: Scope, n: number) {
  const b = (scope.budget ??= { steps: 0 })
  b.steps += Math.ceil(n)
  if (b.steps > (b.limit ?? MAX_STEPS)) throw new EvalError('This expression takes too long')
}
const capList = <T>(l: T[]): T[] => {
  if (l.length > 100_000) throw new EvalError('That list is too long')
  return l
}

const capText = (s: string) => {
  if (s.length > 1_000_000) throw new EvalError('That text is too long')
  return s
}

function arith(op: string, a: Value, b: Value): Value {
  if (a === null || b === null) return null
  if (typeof a !== 'number' || typeof b !== 'number') throw new EvalError(`Can't use ${op} on ${typeOf(a)} and ${typeOf(b)}`)
  switch (op) {
    case '+':
      return a + b
    case '-':
      return a - b
    case '*':
      return a * b
    case '/':
      return b === 0 ? null : a / b
    case '%':
      return b === 0 ? null : a % b
  }
  throw new EvalError(`Unknown operator ${op}`)
}

/** Comparisons: empty values never order before or after anything */
function ordered(a: Value, b: Value): number {
  if (a === null || b === null) return NaN
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (a instanceof BaseDuration && b instanceof BaseDuration) return a.ms - b.ms
  // A duration next to text like "1 week"
  const dur = (v: Value) => {
    if (v instanceof BaseDuration) return v.ms
    const d = typeof v === 'string' ? parseDuration(v) : null
    return d ? durMs(d) : undefined
  }
  if ((a instanceof BaseDuration || b instanceof BaseDuration) && dur(a) !== undefined && dur(b) !== undefined) return dur(a)! - dur(b)!
  const da = asDate(a)
  const db = asDate(b)
  if ((a instanceof BaseDate || b instanceof BaseDate) && da && db) return da.ms - db.ms
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0
  if (typeof a === 'number' && typeof b === 'string' && b.trim() && !Number.isNaN(Number(b))) return a - Number(b)
  if (typeof b === 'number' && typeof a === 'string' && a.trim() && !Number.isNaN(Number(a))) return Number(a) - b
  return NaN
}

function today(now: number): BaseDate {
  const d = new Date(now)
  return new BaseDate(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), false)
}

function globalFn(name: string, args: Value[], scope: Scope): Value {
  const a0 = args[0] ?? null
  switch (name) {
    case 'now':
      return new BaseDate(scope.now, true)
    case 'today':
      return today(scope.now)
    case 'date': {
      if (a0 instanceof BaseDate) return a0
      if (typeof a0 === 'number') return new BaseDate(a0, true)
      return typeof a0 === 'string' ? parseDate(a0) : null
    }
    case 'duration': {
      if (a0 instanceof BaseDuration) return a0
      const d = typeof a0 === 'string' ? parseDuration(a0) : null
      return d ? new BaseDuration(durMs(d)) : null
    }
    case 'number': {
      if (typeof a0 === 'number') return a0
      if (typeof a0 === 'boolean') return a0 ? 1 : 0
      if (a0 instanceof BaseDate || a0 instanceof BaseDuration) return a0.ms
      if (typeof a0 === 'string' && a0.trim()) {
        const n = Number(a0)
        return Number.isNaN(n) ? null : n
      }
      return null
    }
    case 'string':
      return toText(a0)
    case 'list':
      return Array.isArray(a0) ? a0 : a0 === null ? [] : [a0]
    case 'link': {
      if (a0 instanceof BaseFile) return new BaseLink(a0.info.path.replace(/\.md$/, ''), typeof args[1] === 'string' ? args[1] : null, a0.info.path)
      if (a0 instanceof BaseLink) return a0
      if (typeof a0 !== 'string') return null
      const target = a0.replace(/^\[\[|\]\]$/g, '')
      return new BaseLink(target, typeof args[1] === 'string' ? args[1] : null, scope.resolve(target.replace(/#.*$/, ''), scope.file.path))
    }
    case 'file': {
      const p = a0 instanceof BaseLink ? a0.path : typeof a0 === 'string' ? (scope.resolve(a0, scope.file.path) ?? a0) : null
      const f = p ? scope.fileAt(p) : null
      return f ? new BaseFile(f) : null
    }
    case 'max':
    case 'min': {
      const nums = args.flat().filter((x): x is number => typeof x === 'number')
      if (!nums.length) return null
      return name === 'max' ? Math.max(...nums) : Math.min(...nums)
    }
    case 'image':
    case 'icon':
      return toText(a0)
    case 'escapeHTML':
      return toText(a0).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
  }
  throw new EvalError(`There's no function "${name}"`)
}

const str = (v: Value) => (typeof v === 'string' ? v : toText(v))

function listLambda(name: string, list: Value[], args: Node[], scope: Scope, run: (body: Node, locals: Record<string, Value>) => Value): Value {
  const body = args[0]
  if (!body) throw new EvalError(`${name}() needs an expression`)
  if (list.length > 10_000) throw new EvalError('That list is too long')
  if (name === 'filter') return list.filter((value, index) => truthy(run(body, { value, index })))
  if (name === 'map') return list.map((value, index) => run(body, { value, index }))
  // reduce(expression, initial)
  let acc = args[1] ? evaluate(args[1], scope) : null
  list.forEach((value, index) => {
    acc = run(body, { value, index, acc })
  })
  return acc
}

function method(o: Value, name: string, args: Value[], scope: Scope): Value {
  const a0 = args[0] ?? null
  if (Array.isArray(o)) charge(scope, o.length * Math.max(1, args.length))
  else if (typeof o === 'string') charge(scope, o.length / 32)
  const out = methodInner(o, name, args, scope, a0)
  if (typeof out === 'string') {
    charge(scope, out.length / 32)
    return capText(out)
  }
  if (Array.isArray(out)) return capList(out)
  return out
}

function methodInner(o: Value, name: string, args: Value[], scope: Scope, a0: Value): Value {
  // Any value
  switch (name) {
    case 'isTruthy':
      return truthy(o)
    case 'isEmpty':
      return o === null || o === '' || (Array.isArray(o) && !o.length) || (isObj(o) && !Object.keys(o).length)
    case 'isType':
      return typeOf(o) === str(a0) || (str(a0) === 'array' && Array.isArray(o))
    case 'toString':
      return toText(o)
  }
  if (o instanceof BaseFile) {
    const f = o.info
    switch (name) {
      case 'hasTag':
        return args.some((t) => {
          const want = str(t).replace(/^#/, '').toLowerCase()
          return f.tags.some((x) => x.toLowerCase() === want || x.toLowerCase().startsWith(want + '/'))
        })
      case 'inFolder': {
        const want = (a0 instanceof BaseFile ? a0.info.path : str(a0)).replace(/^\/+|\/+$/g, '').toLowerCase()
        return !want || f.folder.toLowerCase() === want || f.folder.toLowerCase().startsWith(want + '/')
      }
      case 'hasProperty':
        return !!f.props && Object.hasOwn(f.props, str(a0))
      case 'hasLink':
        return f.links.some((p) => sameTarget(p, a0 instanceof BaseFile ? a0 : a0 instanceof BaseLink ? a0 : str(a0)))
      case 'asLink':
        return new BaseLink(f.path.replace(/\.md$/, ''), typeof a0 === 'string' ? a0 : null, f.path)
    }
    throw new EvalError(`Files have no "${name}()"`)
  }
  if (o instanceof BaseLink) {
    switch (name) {
      case 'linksTo':
        return sameTarget(o, a0)
      case 'asFile': {
        const f = o.path ? scope.fileAt(o.path) : null
        return f ? new BaseFile(f) : null
      }
    }
    return method(o.toString(), name, args, scope)
  }
  if (o instanceof BaseDuration) throw new EvalError(`Durations have no "${name}()". Read a number first, like .days`)
  if (o instanceof BaseDate) {
    switch (name) {
      case 'format':
        return formatDate(o, typeof a0 === 'string' ? a0 : 'YYYY-MM-DD')
      case 'date':
        return new BaseDate(today(o.ms).ms, false)
      case 'time':
        return formatDate(o, 'HH:mm:ss')
      case 'relative':
        return relativeDate(o, scope.now)
    }
    throw new EvalError(`Dates have no "${name}()"`)
  }
  if (typeof o === 'number') {
    switch (name) {
      case 'abs':
        return Math.abs(o)
      case 'ceil':
        return Math.ceil(o)
      case 'floor':
        return Math.floor(o)
      case 'round': {
        const d = typeof a0 === 'number' ? Math.max(0, Math.min(10, a0)) : 0
        return Math.round(o * 10 ** d) / 10 ** d
      }
      case 'toFixed':
        return o.toFixed(typeof a0 === 'number' ? Math.max(0, Math.min(20, a0)) : 0)
    }
    throw new EvalError(`Numbers have no "${name}()"`)
  }
  if (Array.isArray(o)) {
    switch (name) {
      case 'contains':
        return o.some((x) => equal(x, a0) || sameLinkish(x, a0))
      case 'containsAll':
        return args.every((a) => o.some((x) => equal(x, a) || sameLinkish(x, a)))
      case 'containsAny':
        return args.some((a) => o.some((x) => equal(x, a) || sameLinkish(x, a)))
      case 'join':
        return o.map(toText).join(typeof a0 === 'string' ? a0 : ', ')
      case 'reverse':
        return [...o].reverse()
      case 'sort':
        charge(scope, o.length * Math.log2(o.length + 1))
        return [...o].sort(compare)
      case 'unique':
        return uniqueValues(o)
      case 'flat':
        charge(
          scope,
          o.reduce((n: number, x) => n + (Array.isArray(x) ? x.length : 1), 0),
        )
        return o.flat()
      case 'slice':
        return o.slice(typeof a0 === 'number' ? a0 : 0, typeof args[1] === 'number' ? args[1] : undefined)
      case 'length':
        return o.length
    }
    throw new EvalError(`Lists have no "${name}()"`)
  }
  if (isObj(o)) {
    switch (name) {
      case 'keys':
        return Object.keys(o)
      case 'values':
        return Object.values(o)
    }
    throw new EvalError(`Objects have no "${name}()"`)
  }
  if (o === null) return null
  const s = str(o)
  switch (name) {
    case 'contains':
      return s.includes(str(a0))
    case 'containsAll':
      return args.every((a) => s.includes(str(a)))
    case 'containsAny':
      return args.some((a) => s.includes(str(a)))
    case 'startsWith':
      return s.startsWith(str(a0))
    case 'endsWith':
      return s.endsWith(str(a0))
    case 'lower':
      return s.toLowerCase()
    case 'upper':
      return s.toUpperCase()
    case 'title':
      return s.replace(/\p{L}+/gu, (w) => w[0]!.toUpperCase() + w.slice(1).toLowerCase())
    case 'trim':
      return s.trim()
    case 'replace':
      return s.split(str(a0)).join(str(args[1] ?? ''))
    case 'slice':
      return s.slice(typeof a0 === 'number' ? a0 : 0, typeof args[1] === 'number' ? args[1] : undefined)
    case 'split':
      return s.split(str(a0)).slice(0, 10_000)
    case 'repeat': {
      const n = Math.max(0, Math.min(1000, typeof a0 === 'number' ? Math.floor(a0) : 0))
      if (s.length * n > 1_000_000) throw new EvalError('That text is too long')
      return s.repeat(n)
    }
    case 'reverse':
      return Array.from(s).reverse().join('')
    case 'length':
      return s.length
  }
  throw new EvalError(`Text has no "${name}()"`)
}

/** One of each value, in a single pass */
function uniqueValues(list: Value[]): Value[] {
  const seen = new Set<string>()
  const out: Value[] = []
  for (const v of list) {
    const k = `${typeOf(v)}:${v instanceof BaseLink || v instanceof BaseFile ? toText(v).toLowerCase() : Array.isArray(v) || (v && typeof v === 'object' && !(v instanceof BaseDate) && !(v instanceof BaseDuration)) ? JSON.stringify(v) : v instanceof BaseDate || v instanceof BaseDuration ? v.ms : String(v)}`
    if (seen.has(k)) continue
    seen.add(k)
    out.push(v)
  }
  return out
}

const sameLinkish = (a: Value, b: Value) => (a instanceof BaseLink || b instanceof BaseLink || a instanceof BaseFile || b instanceof BaseFile) && sameTarget(a, b)

/** Which note properties and formulas an expression reads, for suggesting columns */
export function referenced(n: Node, out = new Set<string>()): Set<string> {
  switch (n.k) {
    case 'id':
      if (!['file', 'this', 'note', 'formula', 'value', 'index', 'acc'].includes(n.name)) out.add(n.name)
      break
    case 'member':
      if (n.obj.k === 'id' && (n.obj.name === 'note' || n.obj.name === 'formula' || n.obj.name === 'file')) out.add(`${n.obj.name === 'note' ? '' : n.obj.name + '.'}${n.name}`)
      else referenced(n.obj, out)
      break
    case 'index':
      referenced(n.obj, out)
      referenced(n.idx, out)
      break
    case 'call':
      if (n.callee.k !== 'id') referenced(n.callee, out)
      n.args.forEach((a) => referenced(a, out))
      break
    case 'un':
      referenced(n.a, out)
      break
    case 'bin':
      referenced(n.a, out)
      referenced(n.b, out)
      break
    case 'list':
      n.items.forEach((a) => referenced(a, out))
      break
    case 'lit':
      break
  }
  return out
}
