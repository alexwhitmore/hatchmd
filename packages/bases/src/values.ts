import { formatDate as formatMoment } from '@hatch/vault'

/**
 * Runtime values for Bases expressions. Plain JS values for text, numbers,
 * booleans, null, lists and objects. Classes for dates, links and files.
 */

export class BaseDate {
  constructor(
    readonly ms: number,
    /** Whether a time of day was given, so it's worth showing */
    readonly hasTime: boolean,
  ) {}
  get d() {
    return new Date(this.ms)
  }
}

/** The gap between two dates. Read .days, .hours and so on for numbers. */
export class BaseDuration {
  constructor(readonly ms: number) {}
}

export class BaseLink {
  constructor(
    /** As written, e.g. "Projects/Cabin" or "Cabin#Plan" */
    readonly target: string,
    readonly display: string | null,
    /** The file it points at, if any */
    readonly path: string | null,
  ) {}
  toString() {
    return this.display ?? this.target.replace(/#.*$/, '').split('/').pop()!
  }
}

export interface FileInfo {
  path: string
  /** With extension */
  name: string
  basename: string
  ext: string
  folder: string
  size: number
  ctime: number
  mtime: number
  /** Note properties, or null for files that aren't notes */
  props: Record<string, unknown> | null
  tags: string[]
  /** Paths this file links to (resolved) and the raw targets that didn't resolve */
  links: string[]
  embeds: string[]
}

export class BaseFile {
  constructor(readonly info: FileInfo) {}
  toString() {
    return this.info.basename
  }
}

export type Value = null | boolean | number | string | BaseDate | BaseDuration | BaseLink | BaseFile | Value[] | { [k: string]: Value }

export class EvalError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EvalError'
  }
}

export const isObj = (v: Value): v is { [k: string]: Value } =>
  !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof BaseDate) && !(v instanceof BaseDuration) && !(v instanceof BaseLink) && !(v instanceof BaseFile)

export function typeOf(v: Value): string {
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'list'
  if (v instanceof BaseDate) return 'date'
  if (v instanceof BaseDuration) return 'duration'
  if (v instanceof BaseLink) return 'link'
  if (v instanceof BaseFile) return 'file'
  if (typeof v === 'object') return 'object'
  return typeof v
}

export function truthy(v: Value): boolean {
  if (v === null || v === false || v === 0 || v === '' || (typeof v === 'number' && Number.isNaN(v))) return false
  if (Array.isArray(v)) return v.length > 0
  if (isObj(v)) return Object.keys(v).length > 0
  return true
}

// -- dates -------------------------------------------------------------------------

const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/

export function parseDate(s: string): BaseDate | null {
  const m = ISO.exec(s.trim())
  if (!m) return null
  const [, y, mo, d, h, mi, sec, ms, zone] = m
  if (Number(mo) < 1 || Number(mo) > 12 || Number(d) < 1 || Number(d) > 31) return null
  if (zone) {
    const t = Date.parse(s.trim().replace(' ', 'T'))
    return Number.isNaN(t) ? null : new BaseDate(t, true)
  }
  const dt = new Date(Number(y), Number(mo) - 1, Number(d), Number(h ?? 0), Number(mi ?? 0), Number(sec ?? 0), Number((ms ?? '0').padEnd(3, '0')))
  if (dt.getDate() !== Number(d)) return null
  return new BaseDate(dt.getTime(), h !== undefined)
}

/** A date from a value that may be a date, an ISO string or a timestamp */
export function asDate(v: Value): BaseDate | null {
  if (v instanceof BaseDate) return v
  if (typeof v === 'string') return parseDate(v)
  return null
}

const UNITS: Record<string, [number, 'ms' | 'day' | 'month']> = {
  ms: [1, 'ms'],
  millisecond: [1, 'ms'],
  milliseconds: [1, 'ms'],
  s: [1000, 'ms'],
  sec: [1000, 'ms'],
  second: [1000, 'ms'],
  seconds: [1000, 'ms'],
  m: [60_000, 'ms'],
  min: [60_000, 'ms'],
  minute: [60_000, 'ms'],
  minutes: [60_000, 'ms'],
  h: [3_600_000, 'ms'],
  hr: [3_600_000, 'ms'],
  hour: [3_600_000, 'ms'],
  hours: [3_600_000, 'ms'],
  d: [1, 'day'],
  day: [1, 'day'],
  days: [1, 'day'],
  w: [7, 'day'],
  week: [7, 'day'],
  weeks: [7, 'day'],
  M: [1, 'month'],
  month: [1, 'month'],
  months: [1, 'month'],
  y: [12, 'month'],
  year: [12, 'month'],
  years: [12, 'month'],
}

export interface Dur {
  months: number
  /** Calendar days, added with the calendar so clock changes don't shift dates */
  days: number
  ms: number
}

/** A duration's rough length, for comparing */
export const durMs = (d: Dur) => d.ms + d.days * 86_400_000 + d.months * 2_629_800_000

/** "1d", "2 weeks", "-3h", "1 year 2 months": months, days and milliseconds */
export function parseDuration(s: string): Dur | null {
  const re = /\s*([-+]?\d+(?:\.\d+)?)\s*([a-zA-Z]+)\s*/y
  let months = 0
  let days = 0
  let ms = 0
  let i = 0
  const str = s.trim()
  if (!str) return null
  while (i < str.length) {
    re.lastIndex = i
    const m = re.exec(str)
    if (!m) return null
    // "M" is months and "m" minutes, so single letters keep their case
    const own = (k: string) => (Object.hasOwn(UNITS, k) ? UNITS[k] : undefined)
    const unit = own(m[2]!) ?? (m[2]!.length > 1 ? own(m[2]!.toLowerCase()) : undefined)
    if (!unit) return null
    if (unit[1] === 'month') months += Number(m[1]) * unit[0]
    else if (unit[1] === 'day') days += Number(m[1]) * unit[0]
    else ms += Number(m[1]) * unit[0]
    i = re.lastIndex
  }
  return { months, days, ms }
}

export function addDuration(d: BaseDate, dur: Dur, sign: 1 | -1): BaseDate {
  const dt = new Date(d.ms)
  if (dur.months) {
    const whole = Math.trunc(dur.months) * sign
    const day = dt.getDate()
    dt.setDate(1)
    dt.setMonth(dt.getMonth() + whole)
    // Jan 31 + 1 month is the end of February
    dt.setDate(Math.min(day, new Date(dt.getFullYear(), dt.getMonth() + 1, 0).getDate()))
  }
  if (dur.days) {
    const whole = Math.trunc(dur.days)
    dt.setDate(dt.getDate() + whole * sign)
    dt.setTime(dt.getTime() + (dur.days - whole) * 86_400_000 * sign)
  }
  return new BaseDate(dt.getTime() + dur.ms * sign, d.hasTime || dur.ms % 86_400_000 !== 0 || !Number.isInteger(dur.days))
}

/** Time between two dates. Two plain dates differ by whole calendar days, whatever the clocks did. */
export function dateDiff(a: BaseDate, b: BaseDate): number {
  if (a.hasTime || b.hasTime) return a.ms - b.ms
  const day = (x: BaseDate) => {
    const t = x.d
    return Date.UTC(t.getFullYear(), t.getMonth(), t.getDate())
  }
  return day(a) - day(b)
}

/** Moment-style format tokens, as Obsidian uses */
/** Moment-style formatting, shared with templates and daily notes (see @hatch/vault dates) */
export function formatDate(d: BaseDate, fmt: string): string {
  return formatMoment(d.d, fmt)
}

export function relativeDate(d: BaseDate, now = Date.now()): string {
  const diff = d.ms - now
  const abs = Math.abs(diff)
  const steps: [number, string][] = [
    [31_536_000_000, 'year'],
    [2_592_000_000, 'month'],
    [604_800_000, 'week'],
    [86_400_000, 'day'],
    [3_600_000, 'hour'],
    [60_000, 'minute'],
  ]
  for (const [size, unit] of steps) {
    if (abs >= size) {
      const n = Math.round(abs / size)
      const s = `${n} ${unit}${n === 1 ? '' : 's'}`
      return diff < 0 ? `${s} ago` : `in ${s}`
    }
  }
  return 'just now'
}

// -- text, compare -----------------------------------------------------------------

export function toText(v: Value): string {
  if (v === null) return ''
  if (typeof v === 'string') return v
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e6) / 1e6)
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  if (v instanceof BaseDate) return formatDate(v, v.hasTime ? 'YYYY-MM-DD HH:mm' : 'YYYY-MM-DD')
  if (v instanceof BaseDuration) return durationText(v.ms)
  if (v instanceof BaseLink || v instanceof BaseFile) return v.toString()
  if (Array.isArray(v)) return v.map(toText).join(', ')
  return JSON.stringify(v)
}

export function equal(a: Value, b: Value): boolean {
  if (a === b) return true
  if (a === null || b === null) return false
  if (typeof a === 'number' && typeof b === 'number') return a === b
  if (a instanceof BaseDuration && b instanceof BaseDuration) return a.ms === b.ms
  const da = asDate(a)
  const db = asDate(b)
  if ((a instanceof BaseDate || b instanceof BaseDate) && da && db) return da.ms === db.ms
  if (a instanceof BaseLink || b instanceof BaseLink || a instanceof BaseFile || b instanceof BaseFile) return linkKey(a) !== null && linkKey(a) === linkKey(b)
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => equal(x, b[i]!))
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a)
    return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && equal(a[k]!, b[k]!))
  }
  return false
}

/** What a link, file or name points at, for comparing them */
function linkKey(v: Value): string | null {
  if (v instanceof BaseFile) return v.info.path.toLowerCase()
  if (v instanceof BaseLink) return (v.path ?? v.target.replace(/#.*$/, '')).toLowerCase()
  if (typeof v === 'string')
    return v
      .replace(/^\[\[|\]\]$/g, '')
      .replace(/[|#].*$/, '')
      .toLowerCase()
  return null
}

/** For linkKey's string case: a bare name matches a path's file name */
export function sameTarget(a: Value, b: Value): boolean {
  const ka = linkKey(a)
  const kb = linkKey(b)
  if (ka === null || kb === null) return false
  const strip = (s: string) => s.replace(/\.md$/, '')
  return strip(ka) === strip(kb) || strip(ka).split('/').pop() === strip(kb) || strip(kb).split('/').pop() === strip(ka)
}

/** Sort order: numbers, dates, then text; empty values always last */
export function compare(a: Value, b: Value): number {
  const ea = a === null || a === '' || (Array.isArray(a) && !a.length)
  const eb = b === null || b === '' || (Array.isArray(b) && !b.length)
  if (ea || eb) return ea && eb ? 0 : ea ? 1 : -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b)
  if (a instanceof BaseDuration && b instanceof BaseDuration) return a.ms - b.ms
  const da = asDate(a)
  const db = asDate(b)
  if (da && db) return da.ms - db.ms
  return collator.compare(toText(a), toText(b))
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

function durationText(ms: number): string {
  const abs = Math.abs(ms)
  const steps: [number, string][] = [
    [86_400_000, 'day'],
    [3_600_000, 'hour'],
    [60_000, 'minute'],
    [1000, 'second'],
  ]
  for (const [size, unit] of steps) {
    if (abs >= size) {
      const n = Math.round((abs / size) * 10) / 10
      return `${ms < 0 ? '-' : ''}${n} ${unit}${n === 1 ? '' : 's'}`
    }
  }
  return `${ms} ms`
}

/** A duration's length in a unit: .days, .hours and so on */
export function durationField(ms: number, name: string): number | null {
  const unit: Record<string, number> = { years: 31_557_600_000, months: 2_629_800_000, weeks: 604_800_000, days: 86_400_000, hours: 3_600_000, minutes: 60_000, seconds: 1000, milliseconds: 1 }
  return Object.hasOwn(unit, name) ? ms / unit[name]! : null
}
