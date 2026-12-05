import { AsyncLocalStorage } from 'node:async_hooks'
import { randomBytes } from 'node:crypto'

/**
 * Opt-in tracing: OpenTelemetry spans for requests, sync and jobs, sent only to
 * the collector the operator sets (HATCH_OTEL_ENDPOINT, OTLP over HTTP with
 * JSON). Off unless that's set. Then:
 *
 * - A request is traced only when the person's app says they turned on
 *   "Send performance traces" in Settings, Privacy (the X-Hatch-Trace header).
 *   Everyone else's requests are never traced.
 * - Background jobs and scheduled tasks are the server's own work, so they're
 *   traced whenever a collector is set.
 *
 * A span holds its name (the route pattern, like PUT /api/sync/vaults/:vault/file,
 * never the real path), timing, status and a few counts. Never a body, a note,
 * a file name, an address, an account id, a request id or a header. A request
 * is kept only if it was signed in, at most 50 a second.
 *
 * Spans are batched and sent every few seconds (a scheduled task in index.ts). If the collector is slow or
 * down, they're dropped rather than kept: tracing never holds up a request or
 * grows memory without bound.
 *
 * No OpenTelemetry SDK: the export format is small, and this keeps the
 * server's dependencies (and what they could do) as they are.
 */

type AttrValue = string | number | boolean
type Attrs = Record<string, AttrValue | undefined>

interface SpanData {
  traceId: string
  spanId: string
  parentSpanId?: string
  name: string
  kind: number
  start: bigint
  end?: bigint
  attrs: Attrs
  error?: string
  dropped?: boolean
}

/** What a running span lets its code add */
interface Span {
  /** For a request, the route is known only after routing */
  rename(name: string): void
  set(attrs: Attrs): void
  fail(message: string): void
  /** Not sent after all (a request nobody signed in to) */
  drop(): void
}

export interface Tracer {
  readonly on: boolean
  /**
   * Runs `fn` in a span: a child of the current one, or with `root`, a new trace. A child span outside any
   * traced request or job isn't recorded. Off, it just runs `fn`.
   */
  span<T>(name: string, attrs: Attrs, fn: (span: Span) => T, o?: { kind?: 'server' | 'internal' | 'consumer'; root?: boolean }): T
  /** Whether the current code is inside a span (so a child span would be kept) */
  readonly active: boolean
  /** Runs `fn` outside any span, for work a request starts that isn't that request's (draining the queue) */
  detach<T>(fn: () => T): T
  /** Sends what's waiting (index.ts schedules it every few seconds, and runs it at shutdown) */
  flush(): Promise<void>
}

const NOOP_SPAN: Span = { rename: () => undefined, set: () => undefined, fail: () => undefined, drop: () => undefined }
/** Nothing traced: no collector set */
export const NO_TRACING: Tracer = { on: false, active: false, detach: (fn) => fn(), span: (_n, _a, fn) => fn(NOOP_SPAN), flush: async () => undefined }

const KIND = { internal: 1, server: 2, consumer: 5 } as const
const BATCH = 512
const MAX_WAITING = 2048
const TIMEOUT_MS = 5000
/** Request spans a second at most, so someone sending the header on every request can't crowd out the rest */
const REQUESTS_PER_SECOND = 50

/** Where spans go: one POST per batch. Tests pass their own. */
export type SpanSink = (url: string, body: string, headers: Record<string, string>) => Promise<void>

const httpSink: SpanSink = async (url, body, headers) => {
  const res = await fetch(url, { method: 'POST', body, headers: { 'content-type': 'application/json', ...headers }, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' })
  // The collector's answer isn't needed, only that it took them
  await res.body?.cancel()
  if (!res.ok) throw new CollectorError(`collector answered ${res.status}`)
}

/** A refusal from the collector: its message holds only the status, so it's safe to log */
class CollectorError extends Error {}

/** A thrown value's kind, never its message (which can quote a note or a file name) */
const kindOf = (e: unknown) => {
  const name = (e as { name?: unknown } | null)?.name
  return typeof name === 'string' && /^\w{1,64}$/.test(name) ? name : 'Error'
}

/**
 * `key=value,key=value`, as OTEL_EXPORTER_OTLP_HEADERS has it (for a collector's API key). Null when it isn't valid
 * (config.ts refuses to start then, without repeating the value).
 */
export function parseHeaders(raw: string | undefined): Record<string, string> | null {
  const out: Record<string, string> = {}
  for (const part of (raw ?? '').split(',')) {
    if (!part.trim()) continue
    const i = part.indexOf('=')
    if (i <= 0) return null
    try {
      const key = decodeURIComponent(part.slice(0, i).trim())
      const value = decodeURIComponent(part.slice(i + 1).trim())
      if (!/^[!#$%&'*+.^_`|~\w-]+$/.test(key) || /[\0\r\n]/.test(value)) return null
      out[key] = value
    } catch {
      return null
    }
  }
  return out
}

/** The collector's base address, also taking the full `.../v1/traces` form that OTEL_EXPORTER_OTLP_TRACES_ENDPOINT has */
export const tracesUrl = (endpoint: string) => `${endpoint.replace(/\/+$/, '').replace(/\/v1\/traces$/, '')}/v1/traces`

const hex = (bytes: number) => randomBytes(bytes).toString('hex')
const nowNs = () => BigInt(Math.round((performance.timeOrigin + performance.now()) * 1_000_000))

export function createTracer(o: { endpoint?: string; headers?: Record<string, string>; service?: string; version?: string; sink?: SpanSink }): Tracer {
  if (!o.endpoint) return NO_TRACING
  const url = tracesUrl(o.endpoint)
  const sink = o.sink ?? httpSink
  const context = new AsyncLocalStorage<SpanData>()
  const waiting: SpanData[] = []
  let dropped = 0
  let told = 0
  let sending: Promise<void> | null = null
  let second = 0
  let requests = 0

  const value = (v: AttrValue) => (typeof v === 'string' ? { stringValue: v } : typeof v === 'boolean' ? { boolValue: v } : Number.isInteger(v) ? { intValue: String(v) } : { doubleValue: v })
  const attributes = (a: Attrs) => Object.entries(a).flatMap(([key, v]) => (v === undefined ? [] : [{ key, value: value(v) }]))
  const encode = (spans: SpanData[]) =>
    JSON.stringify({
      resourceSpans: [
        {
          resource: { attributes: attributes({ 'service.name': o.service ?? 'hatch-server', 'service.version': o.version }) },
          scopeSpans: [
            {
              scope: { name: 'hatch' },
              spans: spans.map((s) => ({
                traceId: s.traceId,
                spanId: s.spanId,
                ...(s.parentSpanId ? { parentSpanId: s.parentSpanId } : {}),
                name: s.name,
                kind: s.kind,
                startTimeUnixNano: String(s.start),
                endTimeUnixNano: String(s.end ?? s.start),
                attributes: attributes(s.attrs),
                status: s.error ? { code: 2, message: s.error.slice(0, 200) } : { code: 1 },
              })),
            },
          ],
        },
      ],
    })

  // Spans dropped since the last line in the log, said once per send
  const tell = (why: string) => {
    if (dropped === told) return
    console.warn(`tracing: ${dropped - told} spans dropped (${why}). ${dropped} so far.`)
    told = dropped
  }
  const send = (): Promise<void> => {
    if (sending) return sending
    if (!waiting.length) {
      tell('too many at once')
      return Promise.resolve()
    }
    const batch = waiting.splice(0, BATCH)
    const attempt = async () => sink(url, encode(batch), o.headers ?? {})
    sending = attempt()
      .catch((e: unknown) => {
        // The collector is the operator's: a line in the log, and these spans are gone. Only the status or the kind of
        // error, since a network error can quote the collector's address.
        dropped += batch.length
        tell(e instanceof CollectorError ? e.message : `${kindOf(e)} sending to the collector`)
      })
      .finally(() => {
        sending = null
      })
    return sending
  }
  const done = (s: SpanData) => {
    if (s.dropped) return
    s.end = nowNs()
    if (waiting.length >= MAX_WAITING) {
      dropped++
      return
    }
    waiting.push(s)
    if (waiting.length >= BATCH) void send()
  }
  // A new request trace, unless there have been too many this second
  const roomForRequest = () => {
    const now = Math.floor(performance.now() / 1000)
    if (now !== second) {
      second = now
      requests = 0
    }
    return ++requests <= REQUESTS_PER_SECOND
  }

  return {
    on: true,
    get active() {
      return !!context.getStore()
    },
    detach: (fn) => context.exit(fn),
    span<T>(name: string, attrs: Attrs, fn: (span: Span) => T, so: { kind?: keyof typeof KIND; root?: boolean } = {}): T {
      const parent = so.root ? undefined : context.getStore()
      // A child span only inside a traced request or job: everyone else's work is never recorded
      if (!so.root && !parent) return fn(NOOP_SPAN)
      if (so.kind === 'server' && !roomForRequest()) {
        dropped++
        return context.exit(() => fn(NOOP_SPAN))
      }
      const s: SpanData = { traceId: parent?.traceId ?? hex(16), spanId: hex(8), parentSpanId: parent?.spanId, name, kind: KIND[so.kind ?? 'internal'], start: nowNs(), attrs: { ...attrs } }
      const handle: Span = { rename: (n) => void (s.name = n), set: (a) => void Object.assign(s.attrs, a), fail: (m) => void (s.error = m), drop: () => void (s.dropped = true) }
      let out: T
      try {
        out = context.run(s, () => fn(handle))
      } catch (e) {
        s.error ??= kindOf(e)
        done(s)
        throw e
      }
      if (typeof (out as { then?: unknown } | null)?.then === 'function')
        return Promise.resolve(out)
          .catch((e: unknown) => {
            s.error ??= kindOf(e)
            throw e
          })
          .finally(() => done(s)) as T
      done(s)
      return out
    },
    async flush() {
      while (waiting.length || sending) await send()
      tell('too many at once')
    },
  }
}
