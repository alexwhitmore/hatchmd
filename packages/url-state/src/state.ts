import { type AddressAdapter, formatQuery, joinAddress, splitAddress } from './address.ts'
import type { AnyParser, HistoryMode, ParserWithDefault, ValueOf, WriteOptions } from './parsers.ts'

/** A feature's URL state, declared once: each key and how to read it */
export type Schema = Record<string, AnyParser<never> | AnyParser>

export type Values<S extends Schema> = { [K in keyof S]: ValueOf<S[K]> }

/** What to write: a value, or null to take the key out of the address */
export type Patch<S extends Schema> = { [K in keyof S]?: ValueOf<S[K]> | null }

const hasDefault = <T>(p: AnyParser<T>): p is ParserWithDefault<T> => 'defaultValue' in p

/** One key's value from a query, typed. Missing or unreadable is the default, or null */
export function readValue<P extends AnyParser>(query: URLSearchParams, key: string, parser: P): ValueOf<P> {
  return fromRaw(query.get(key), parser)
}

/** A raw value (null when the key is missing), typed. Unreadable is the default, or null */
export function fromRaw<P extends AnyParser>(raw: string | null, parser: P): ValueOf<P> {
  const parsed = raw === null ? null : parser.parse(raw)
  return (parsed ?? (hasDefault(parser) ? parser.defaultValue : null)) as ValueOf<P>
}

/** The raw text a value writes, or null when it leaves the address (null, or the default with clearOnDefault) */
export function writeValue<T>(parser: AnyParser<T>, value: T | null, options: WriteOptions = {}): string | null {
  if (value === null || value === undefined) return null
  const clear = options.clearOnDefault ?? parser.options.clearOnDefault ?? true
  if (clear && hasDefault(parser) && parser.eq(value, parser.defaultValue)) return null
  return parser.serialize(value)
}

/**
 * Declare a feature's URL state once, and read or write it from any query:
 *
 *   const outline = defineUrlState({ panel: parseAsString, depth: parseAsInteger.withDefault(2) })
 *   outline.read(query)              // { panel: string | null, depth: number }
 *   outline.write(query, { depth: 3 })
 *
 * Keys it doesn't declare are left as they are.
 */
export function defineUrlState<S extends Schema>(schema: S) {
  const keys = Object.keys(schema) as (keyof S & string)[]
  return {
    schema,
    keys,
    read(query: URLSearchParams | string): Values<S> {
      const q = typeof query === 'string' ? new URLSearchParams(query) : query
      const out = {} as Values<S>
      for (const k of keys) out[k] = readValue(q, k, schema[k]!) as Values<S>[typeof k]
      return out
    },
    /** A new query with the patch applied. Declared keys keep their order, new ones go last */
    write(query: URLSearchParams | string, patch: Patch<S>, options?: WriteOptions): string {
      const q = new URLSearchParams(query)
      const raw = new Map<string, string | null>()
      for (const k of keys) if (k in patch) raw.set(k, writeValue(schema[k] as AnyParser, (patch[k] ?? null) as never, options))
      return applyRaw(q, raw)
    },
  }
}

/** Applies raw changes to a query and writes it readably */
function applyRaw(query: URLSearchParams, changes: ReadonlyMap<string, string | null>): string {
  const pairs: [string, string][] = []
  const done = new Set<string>()
  for (const [k, v] of query) {
    if (!changes.has(k)) pairs.push([k, v])
    else if (!done.has(k)) {
      done.add(k)
      const next = changes.get(k)
      if (next !== null && next !== undefined) pairs.push([k, next])
    }
  }
  for (const [k, v] of changes) if (!done.has(k) && v !== null) pairs.push([k, v])
  return formatQuery(pairs)
}

export interface UrlStateOptions {
  /**
   * Replace-only writes closer together than this wait and go as one. Browsers
   * limit how often the address may change (Safari: 100 times in 30 seconds).
   * Pushes never wait.
   */
  throttleMs?: number
}

export interface UrlState {
  readonly adapter: AddressAdapter
  /** The address, with writes that haven't gone out yet */
  address(): string
  /** One key's raw value, or null */
  raw(key: string): string | null
  get<P extends AnyParser>(key: string, parser: P): ValueOf<P>
  /** Set one key. Several sets in the same tick become one history entry (or one replace) */
  set<T>(key: string, parser: AnyParser<T>, value: T | null | ((prev: T | null) => T | null), options?: WriteOptions): Promise<void>
  /** Set several keys of a schema at once */
  setAll<S extends Schema>(schema: S, patch: Patch<S>, options?: WriteOptions): Promise<void>
  /** Hear every change: this app's writes as soon as they're made, and the outside world's (Back, a link) */
  subscribe(fn: () => void): () => void
  /** Send pending writes now */
  flush(): void
}

/**
 * Typed query state over an address adapter. Reads see writes at once
 * (before the address changes), writes in the same tick are batched into
 * one, and push wins over replace when they're mixed.
 */
export function createUrlState(adapter: AddressAdapter, opts: UrlStateOptions = {}): UrlState {
  const throttle = opts.throttleMs ?? 50
  const pending = new Map<string, string | null>()
  let mode: HistoryMode = 'replace'
  let scheduled = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let last = -Infinity
  const subs = new Set<() => void>()
  const tell = () => {
    for (const fn of [...subs]) fn()
  }

  const address = () => {
    if (!pending.size) return adapter.read()
    const parts = splitAddress(adapter.read())
    return joinAddress({ ...parts, query: applyRaw(new URLSearchParams(parts.query), pending) })
  }

  const flush = () => {
    scheduled = false
    if (timer !== null) clearTimeout(timer)
    timer = null
    if (!pending.size) return
    const next = address()
    const m = mode
    pending.clear()
    mode = 'replace'
    last = Date.now()
    // A replace keeps the entry's saved state, a push starts a fresh one
    if (next !== adapter.read()) adapter.write(next, m, m === 'replace' ? adapter.state() : undefined)
  }

  let resolvers: (() => void)[] = []
  /** Everyone waiting on a write hears it's done (or dropped) */
  const settle = () => {
    const rs = resolvers
    resolvers = []
    for (const r of rs) r()
  }
  const run = () => {
    flush()
    settle()
  }
  const schedule = (): Promise<void> => {
    const done = new Promise<void>((r) => {
      resolvers.push(r)
    })
    // A push never waits out a replace's throttle
    if (scheduled && timer !== null && mode === 'push') {
      run()
      return done
    }
    if (scheduled) return done
    scheduled = true
    queueMicrotask(() => {
      if (!scheduled) return
      const wait = mode === 'push' ? 0 : last + throttle - Date.now()
      if (wait <= 0) run()
      else timer = setTimeout(run, wait)
    })
    return done
  }

  const queue = (changes: Map<string, string | null>, options: WriteOptions | undefined, parserMode: HistoryMode | undefined) => {
    const current = new URLSearchParams(splitAddress(address()).query)
    let changed = false
    for (const [k, v] of changes) {
      if (current.get(k) === v) continue
      pending.set(k, v)
      changed = true
    }
    if (!changed) return Promise.resolve()
    if ((options?.history ?? parserMode) === 'push') mode = 'push'
    tell()
    return schedule()
  }

  adapter.listen(() => {
    // The outside world moved: anything not yet written is for the old address
    pending.clear()
    mode = 'replace'
    scheduled = false
    if (timer !== null) clearTimeout(timer)
    timer = null
    settle()
    tell()
  })

  const state: UrlState = {
    adapter,
    address,
    raw: (key) => new URLSearchParams(splitAddress(address()).query).get(key),
    get: (key, parser) => readValue(new URLSearchParams(splitAddress(address()).query), key, parser),
    set(key, parser, value, options) {
      const next = typeof value === 'function' ? (value as (prev: unknown) => unknown)(state.get(key, parser)) : value
      return queue(new Map([[key, writeValue(parser, next as never, options)]]), options, parser.options.history)
    },
    setAll(schema, patch, options) {
      const changes = new Map<string, string | null>()
      let parserMode: HistoryMode | undefined
      for (const k of Object.keys(patch)) {
        const parser = schema[k]
        if (!parser) continue
        changes.set(k, writeValue(parser, (patch[k] ?? null) as never, options))
        if (parser.options.history === 'push') parserMode = 'push'
      }
      return queue(changes, options, parserMode)
    },
    subscribe(fn) {
      subs.add(fn)
      return () => subs.delete(fn)
    },
    flush: run,
  }
  return state
}
