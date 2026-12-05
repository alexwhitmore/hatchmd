/**
 * Crash reports for Hatch, with nothing from the person's notes in them.
 *
 * Reports use the Sentry envelope protocol, so the same DSN format works with
 * Sentry, GlitchTip or Bugsink. We send our own small event instead of using
 * Sentry's SDK: it keeps the app's first load free of a large dependency, and
 * we decide exactly what leaves the device.
 *
 * What a report holds: the error's type, its message with anything quoted,
 * path-like, a URL query or an email address taken out, and the stack (file,
 * function, line). Never note text, file names, the page URL, breadcrumbs,
 * cookies, a user id or the machine's name.
 */

export type Runtime = 'web' | 'desktop' | 'desktop-main' | 'mobile' | 'server'

export interface ReporterOptions {
  /** A Sentry-style DSN: https://<key>@<host>/<project id> */
  dsn: string
  runtime: Runtime
  /** The version that's running, so a fix can be matched to the reports that stop */
  release?: string | undefined
  /** production, development... */
  environment?: string | undefined
  /** Reports per run at most. Repeats of the same error are sent once. */
  limit?: number
  /** Asked before each report, so turning reports off in Settings stops them at once */
  enabled?: () => boolean
  /** Sends one envelope. Defaults to fetch, and swallows network errors. */
  send?: (url: string, body: string) => Promise<unknown>
}

export interface CaptureOptions {
  /** How it was caught: onerror, onunhandledrejection, uncaught, request... */
  mechanism?: string
  /** Whether the app handled it (a caught error the app chose to report) */
  handled?: boolean
  /** Short, non-personal labels, such as the server route pattern */
  tags?: Record<string, string>
}

export interface Reporter {
  capture(error: unknown, opts?: CaptureOptions): void
  /** Waits for reports in flight, up to `ms`. For a process that is about to exit. */
  flush(ms?: number): Promise<void>
}

export interface Frame {
  filename: string
  function?: string
  lineno?: number
  colno?: number
  in_app: boolean
}

/** Where reports go, from a DSN. Null when the DSN isn't one. */
export function parseDsn(dsn: string): { url: string; dsn: string } | null {
  let u: URL
  try {
    u = new URL(dsn.trim())
  } catch {
    return null
  }
  const key = u.username
  const parts = u.pathname.split('/').filter(Boolean)
  const project = parts.pop()
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || !key || !project || !/^\d+$/.test(project)) return null
  const prefix = parts.length ? `/${parts.join('/')}` : ''
  const url = `${u.protocol}//${u.host}${prefix}/api/${project}/envelope/?sentry_key=${encodeURIComponent(key)}&sentry_version=7&sentry_client=hatch-errors%2F1`
  return { url, dsn: `${u.protocol}//${key}@${u.host}${prefix}/${project}` }
}

const MAX_MESSAGE = 300
const MAX_FRAMES = 40

/**
 * Takes out of a message anything that could be the person's own words:
 * quoted text (our errors quote file names), paths, file names, URL queries
 * and email addresses.
 */
export function scrubMessage(text: string): string {
  return (
    text
      .slice(0, 2000)
      // Quoted text: "Secret plan.md" already exists
      .replace(/"[^"\n]*"|'[^'\n]*'|`[^`\n]*`|“[^”\n]*”|‘[^’\n]*’/g, '"…"')
      .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
      // URLs keep their origin only
      .replace(/\b(https?|wss?):\/\/[^\s/?#"']+[^\s"']*/g, (m) => originOf(m))
      .replace(/\b(blob|data|file|hatch|capacitor):[^\s"']+/g, '$1:…')
      // Paths: anything with a slash in it, or a file name with an extension
      .replace(/(?<![\w:/])(?:~|[A-Za-z]:)?[^\s"'`:()]*[\\/][^\s"'`:()]*/g, (m) => (/^\/+$/.test(m) ? m : '[path]'))
      .replace(/\b[^\s"'`/\\:()]+\.(md|markdown|canvas|base|txt|pdf|png|jpe?g|gif|webp|svg|json|csv|docx?|zip)\b/gi, '[file]')
      .slice(0, MAX_MESSAGE)
  )
}

function originOf(url: string): string {
  try {
    return new URL(url).origin
  } catch {
    return '[url]'
  }
}

/**
 * The app's own file for a stack frame, without anything that names the
 * person: no query, no hash, and no home folder (installed apps live under it
 * on Windows and Linux).
 */
export function scrubFilename(file: string): string {
  let f = file.trim()
  // Inside the packaged desktop app, only the path in the archive matters
  const asar = f.search(/app\.asar[\\/]/)
  if (asar >= 0) return 'app:///' + f.slice(asar + 9).replace(/\\/g, '/')
  if (/^(https?|hatch|capacitor):\/\//.test(f)) {
    try {
      const u = new URL(f)
      return u.origin === 'null' ? `${u.protocol}//${u.host}${u.pathname}` : u.origin + u.pathname
    } catch {
      return '[url]'
    }
  }
  f = f.replace(/^file:\/\//, '').split(/[?#]/)[0] ?? ''
  return f.replace(/^\/?(?:[A-Za-z]:)?[\\/](?:Users|home|Documents and Settings)[\\/][^\\/]+/i, '~').replace(/^\/root(?=\/)/, '~')
}

// V8 (Chrome, Electron, Node): "    at fn (file:1:2)", "    at file:1:2", "    at async fn (file:1:2)"
const V8 = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?\s*$/
// Firefox and Safari: "fn@file:1:2", "@file:1:2"
const GECKO = /^\s*(.*?)@(.+?):(\d+):(\d+)\s*$/

/** Stack frames, oldest call first (the order Sentry wants) */
export function parseStack(stack: string | undefined): Frame[] {
  if (!stack) return []
  const frames: Frame[] = []
  for (const line of stack.split('\n')) {
    const m = V8.exec(line) ?? GECKO.exec(line)
    if (!m) continue
    const file = m[2] ?? ''
    if (file === 'native' || file.startsWith('<anonymous>')) continue
    const filename = scrubFilename(file.replace(/^async /, ''))
    const fn = (m[1] ?? '')
      .replace(/^async /, '')
      .replace(/^new /, '')
      .slice(0, 120)
    frames.push({
      filename,
      ...(fn && fn !== '<anonymous>' ? { function: fn } : {}),
      lineno: Number(m[3]),
      colno: Number(m[4]),
      in_app: !/node_modules|^node:|^internal[\\/]|-extension:\/\//.test(filename),
    })
    if (frames.length >= MAX_FRAMES) break
  }
  return frames.toReversed()
}

/** Errors that say nothing about Hatch: browser extensions, cross-origin scripts, known browser noise */
export function isNoise(type: string, message: string, frames: Frame[]): boolean {
  if (/^Script error\.?$/.test(message)) return true
  if (/ResizeObserver loop/.test(message)) return true
  return frames.length > 0 && frames.every((f) => /-extension:\/\/|^safari-web-extension:/.test(f.filename))
}

interface Exception {
  type: string
  value: string
  frames: Frame[]
}

function describe(error: unknown): Exception {
  if (error instanceof Error) {
    const type = /^[\w$.]{1,60}$/.test(error.name) ? error.name : 'Error'
    return { type, value: scrubMessage(error.message), frames: parseStack(error.stack) }
  }
  // Something other than an Error was thrown. Its text could be anything, so only its kind is sent.
  const kind = error === null ? 'null' : typeof error
  return { type: 'NonError', value: `A ${kind} was thrown`, frames: [] }
}

function eventId(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** The event Sentry stores. Exported for tests. */
export function buildEvent(error: unknown, o: Pick<ReporterOptions, 'runtime' | 'release' | 'environment'>, c: CaptureOptions = {}) {
  const e = describe(error)
  const node = o.runtime === 'server' || o.runtime === 'desktop-main'
  return {
    event: {
      event_id: eventId(),
      timestamp: Date.now() / 1000,
      platform: node ? 'node' : 'javascript',
      level: 'error',
      ...(o.release ? { release: o.release } : {}),
      environment: o.environment || 'production',
      tags: { runtime: o.runtime, ...c.tags },
      // Tells Sentry not to fill in the sender's IP address
      user: { ip_address: null },
      exception: {
        values: [
          {
            type: e.type,
            value: e.value,
            mechanism: { type: c.mechanism ?? 'generic', handled: c.handled ?? false },
            ...(e.frames.length ? { stacktrace: { frames: e.frames } } : {}),
          },
        ],
      },
    },
    key: `${e.type}|${e.value}|${e.frames.at(-1)?.filename ?? ''}:${e.frames.at(-1)?.lineno ?? ''}`,
    noise: isNoise(e.type, e.value, e.frames),
  }
}

const defaultSend = (url: string, body: string) =>
  // A plain-text body and the key in the URL keep this a simple request, with no CORS preflight
  fetch(url, { method: 'POST', body, keepalive: body.length < 60_000 }).catch(() => undefined)

/** A reporter for a DSN. Null when there's no DSN, which turns reporting off. */
export function createReporter(o: ReporterOptions | (Omit<ReporterOptions, 'dsn'> & { dsn?: string | undefined })): Reporter | null {
  const target = o.dsn ? parseDsn(o.dsn) : null
  if (!target) return null
  const send = o.send ?? defaultSend
  const limit = o.limit ?? 20
  const seen = new Set<string>()
  const inFlight = new Set<Promise<void>>()
  const deliver = async (body: string) => {
    try {
      await send(target.url, body)
    } catch {
      // Reporting must never be the thing that breaks
    }
  }
  return {
    capture(error, c) {
      if (seen.size >= limit) return
      try {
        if (o.enabled && !o.enabled()) return
      } catch {
        return
      }
      let built: ReturnType<typeof buildEvent>
      try {
        built = buildEvent(error, o, c)
      } catch {
        return
      }
      if (built.noise || seen.has(built.key)) return
      seen.add(built.key)
      const { event } = built
      const body = [JSON.stringify({ event_id: event.event_id, sent_at: new Date().toISOString(), dsn: target.dsn }), JSON.stringify({ type: 'event' }), JSON.stringify(event)].join('\n')
      const p = deliver(body)
      inFlight.add(p)
      void p.then(() => inFlight.delete(p))
    },
    async flush(ms = 2000) {
      if (!inFlight.size) return
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms)
      })
      await Promise.race([Promise.all(inFlight), late])
      clearTimeout(timer)
    },
  }
}
