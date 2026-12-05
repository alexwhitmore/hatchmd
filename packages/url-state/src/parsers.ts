/**
 * Parsers turn one query value into a typed value and back. They never throw:
 * anything they can't read is `null`, so a hand-edited or stale address can't
 * break a screen. `.withDefault()` gives a value to show when the key is
 * missing or unreadable, and `.withOptions()` sets how writes go into history.
 */

export type HistoryMode = 'push' | 'replace'

export interface WriteOptions {
  /** A new history entry, or change this one (the default) */
  history?: HistoryMode
  /** Leave the key out of the address when it equals the default (on by default) */
  clearOnDefault?: boolean
}

export interface Parser<T> {
  /** The raw value from the address. Null when it isn't a valid `T` */
  parse(raw: string): T | null
  serialize(value: T): string
  /** Two values that write the same address are equal by default */
  eq(a: T, b: T): boolean
}

export interface ParserBuilder<T> extends Parser<T> {
  readonly options: WriteOptions
  /** Show this when the key is missing or unreadable */
  withDefault(value: NoInfer<T>): ParserWithDefault<T>
  withOptions(options: WriteOptions): ParserBuilder<T>
}

export interface ParserWithDefault<T> extends Parser<T> {
  readonly options: WriteOptions
  readonly defaultValue: T
  withOptions(options: WriteOptions): ParserWithDefault<T>
}

export type AnyParser<T = unknown> = ParserBuilder<T> | ParserWithDefault<T>

/** What a parser gives back: its type, or its type or null when it has no default */
export type ValueOf<P> = P extends ParserWithDefault<infer T> ? T : P extends ParserBuilder<infer T> ? T | null : never

function withDefault<T>(parser: Parser<T>, options: WriteOptions, defaultValue: T): ParserWithDefault<T> {
  return {
    parse: parser.parse,
    serialize: parser.serialize,
    eq: parser.eq,
    options,
    defaultValue,
    withOptions: (more) => withDefault(parser, { ...options, ...more }, defaultValue),
  }
}

function builder<T>(parser: Parser<T>, options: WriteOptions = {}): ParserBuilder<T> {
  return {
    ...parser,
    options,
    withDefault: (value) => withDefault(parser, options, value),
    withOptions: (more) => builder(parser, { ...options, ...more }),
  }
}

/** A parser of your own. `parse` returns null for anything it can't read (it may also throw: that counts as null) */
export function createParser<T>(spec: { parse: (raw: string) => T | null; serialize: (value: T) => string; eq?: (a: T, b: T) => boolean }): ParserBuilder<T> {
  const parse = (raw: string): T | null => {
    try {
      return spec.parse(raw)
    } catch {
      return null
    }
  }
  return builder({ parse, serialize: spec.serialize, eq: spec.eq ?? ((a, b) => spec.serialize(a) === spec.serialize(b)) })
}

export const parseAsString = createParser<string>({ parse: (raw) => raw, serialize: (v) => v })

/** Whole numbers only: `2.5`, `1e3` and `0x10` are not */
export const parseAsInteger = createParser<number>({
  parse: (raw) => (/^-?\d{1,15}$/.test(raw) ? Number(raw) : null),
  serialize: (v) => String(Math.trunc(v)),
})

export const parseAsFloat = createParser<number>({
  parse: (raw) => {
    if (!/^-?(\d+\.?\d*|\.\d+)$/.test(raw)) return null
    const n = Number(raw)
    return Number.isFinite(n) ? n : null
  },
  serialize: (v) => String(v),
})

export const parseAsBoolean = createParser<boolean>({
  parse: (raw) => (raw === 'true' || raw === '1' ? true : raw === 'false' || raw === '0' ? false : null),
  serialize: (v) => (v ? 'true' : 'false'),
})

/** One of a fixed set of strings, typed as that union */
export function parseAsStringLiteral<const V extends string>(values: readonly V[]): ParserBuilder<V> {
  const set = new Set<string>(values)
  return createParser<V>({ parse: (raw) => (set.has(raw) ? (raw as V) : null), serialize: (v) => v })
}

/** A string that must match a pattern, like an id. The pattern should be anchored */
export function parseAsPattern(pattern: RegExp): ParserBuilder<string> {
  return createParser<string>({ parse: (raw) => (pattern.test(raw) ? raw : null), serialize: (v) => v })
}

/** A date as `YYYY-MM-DD`, read as midnight UTC */
export const parseAsIsoDate = createParser<Date>({
  parse: (raw) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null
    const d = new Date(`${raw}T00:00:00Z`)
    return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== raw ? null : d
  },
  serialize: (v) => v.toISOString().slice(0, 10),
})

/**
 * A list in one value, `a,b,c`. An item that doesn't parse drops the whole
 * list, so a half-read list never shows. The separator inside an item is
 * escaped, so any string survives.
 */
export function parseAsArrayOf<T>(item: Parser<T>, separator = ','): ParserBuilder<T[]> {
  if (separator.length !== 1 || separator === '\\') throw new Error('The separator is one character, not a backslash')
  const escape = (s: string) => s.replaceAll('\\', '\\\\').replaceAll(separator, `\\${separator}`)
  return createParser<T[]>({
    parse: (raw) => {
      if (raw === '') return []
      const parts: string[] = []
      let cur = ''
      for (let i = 0; i < raw.length; i++) {
        const c = raw[i]!
        if (c === '\\' && i + 1 < raw.length) cur += raw[++i]
        else if (c === separator) {
          parts.push(cur)
          cur = ''
        } else cur += c
      }
      parts.push(cur)
      const out: T[] = []
      for (const p of parts) {
        const v = item.parse(p)
        if (v === null) return null
        out.push(v)
      }
      return out
    },
    serialize: (list) => list.map((v) => escape(item.serialize(v))).join(separator),
    eq: (a, b) => a.length === b.length && a.every((v, i) => item.eq(v, b[i]!)),
  })
}

/**
 * Structured state as JSON. `validate` is the schema: it gets the parsed
 * value as `unknown` and returns it typed, or null (or throws) when it doesn't
 * fit. Any schema library's `parse` works here.
 */
export function parseAsJson<T>(validate: (value: unknown) => T | null): ParserBuilder<T> {
  return createParser<T>({ parse: (raw) => validate(JSON.parse(raw)), serialize: (v) => JSON.stringify(v) })
}
