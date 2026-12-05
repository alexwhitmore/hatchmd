import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { buildEvent, createReporter, parseDsn, parseStack, scrubFilename, scrubMessage } from './index.ts'
import { watchPage } from './browser.ts'
import { watchProcess } from './node.ts'

const DSN = 'https://abc123@o1.ingest.sentry.io/4507'

describe('parseDsn', () => {
  it('turns a DSN into the envelope URL, with the key in the query', () => {
    expect(parseDsn(DSN)).toEqual({
      url: 'https://o1.ingest.sentry.io/api/4507/envelope/?sentry_key=abc123&sentry_version=7&sentry_client=hatch-errors%2F1',
      dsn: DSN,
    })
  })
  it('keeps a path prefix (self-hosted behind a sub path)', () => {
    expect(parseDsn('https://k@errors.example.com/glitchtip/3')?.url).toMatch(/^https:\/\/errors\.example\.com\/glitchtip\/api\/3\/envelope\//)
  })
  it('refuses what is not a DSN', () => {
    expect(parseDsn('')).toBeNull()
    expect(parseDsn('not a url')).toBeNull()
    expect(parseDsn('https://o1.ingest.sentry.io/4507')).toBeNull()
    expect(parseDsn('https://k@host/abc')).toBeNull()
    expect(parseDsn('ftp://k@host/1')).toBeNull()
  })
})

describe('scrubMessage', () => {
  it('takes out quoted file names, as our errors write them', () => {
    expect(scrubMessage('"Projects/Secret plan.md" already exists')).toBe('"…" already exists')
    expect(scrubMessage('No such file: "Journal/2026-11-30.md"')).toBe('No such file: "…"')
    expect(scrubMessage("Unexpected 'my secret' after a value")).toBe('Unexpected "…" after a value')
  })
  it('takes out paths, file names, emails and URL paths and queries', () => {
    const out = scrubMessage('Failed at /Users/alex/Notes/plan for launch and C:\\Users\\alex\\x.md, mail alex@example.com, see https://notes.example.com/private/page?token=s3cret#h then diary.md')
    expect(out).not.toMatch(/alex|Notes|private|s3cret|diary|token/)
    expect(out).toContain('https://notes.example.com')
    expect(out).toContain('[email]')
    expect(out).toContain('[file]')
  })
  it('leaves an ordinary message alone', () => {
    expect(scrubMessage("Cannot read properties of undefined (reading 'x')")).toBe('Cannot read properties of undefined (reading "…")')
    expect(scrubMessage('Live editing is unavailable (503)')).toBe('Live editing is unavailable (503)')
  })
  it('caps the length', () => {
    expect(scrubMessage('x'.repeat(5000)).length).toBe(300)
  })
})

describe('stacks', () => {
  it('reads V8 stacks, oldest call first, without home folders or queries', () => {
    const stack = [
      'TypeError: boom',
      '    at Vault.read (https://app.hatch.md/assets/index-abc.js?v=1:10:20)',
      '    at async open (https://app.hatch.md/assets/index-abc.js:30:5)',
      '    at C:\\Users\\alex\\AppData\\Local\\Programs\\Hatch\\resources\\app.asar\\out\\main.cjs:5:6',
      '    at Object.<anonymous> (/home/alex/hatch/node_modules/hono/dist/x.js:1:2)',
      '    at node:internal/process/task_queues:95:5',
    ].join('\n')
    const frames = parseStack(stack)
    expect(frames.map((f) => f.filename)).toEqual([
      'node:internal/process/task_queues',
      '~/hatch/node_modules/hono/dist/x.js',
      'app:///out/main.cjs',
      'https://app.hatch.md/assets/index-abc.js',
      'https://app.hatch.md/assets/index-abc.js',
    ])
    expect(frames.at(-1)).toEqual({ filename: 'https://app.hatch.md/assets/index-abc.js', function: 'Vault.read', lineno: 10, colno: 20, in_app: true })
    expect(frames[1]?.in_app).toBe(false)
  })
  it('reads Firefox and Safari stacks', () => {
    const frames = parseStack('read@hatch://app/assets/index.js:1:2\n@hatch://app/assets/index.js:3:4')
    expect(frames).toEqual([
      { filename: 'hatch://app/assets/index.js', lineno: 3, colno: 4, in_app: true },
      { filename: 'hatch://app/assets/index.js', function: 'read', lineno: 1, colno: 2, in_app: true },
    ])
  })
  it('shortens home folders in plain paths', () => {
    expect(scrubFilename('/Users/alex/dev/hatch/a.ts')).toBe('~/dev/hatch/a.ts')
    expect(scrubFilename('file:///home/alex/a.js?x#y')).toBe('~/a.js')
    expect(scrubFilename('/app/server.mjs')).toBe('/app/server.mjs')
  })
})

describe('events', () => {
  it('holds no user, URL or machine name, and never the text of a thrown non-error', () => {
    const { event } = buildEvent('the whole text of my note', { runtime: 'web', release: '1.0.0', environment: 'production' })
    expect(event.exception.values[0]).toMatchObject({ type: 'NonError', value: 'A string was thrown' })
    expect(JSON.stringify(event)).not.toContain('my note')
    expect(event.user).toEqual({ ip_address: null })
    expect(Object.keys(event).toSorted()).toEqual(['environment', 'event_id', 'exception', 'level', 'platform', 'release', 'tags', 'timestamp', 'user'])
  })
  it('marks browser noise', () => {
    expect(buildEvent(new Error('ResizeObserver loop completed with undelivered notifications.'), { runtime: 'web' }).noise).toBe(true)
    const ext = new Error('x')
    ext.stack = 'Error: x\n    at f (chrome-extension://abc/content.js:1:1)'
    expect(buildEvent(ext, { runtime: 'web' }).noise).toBe(true)
    expect(buildEvent(new Error('x'), { runtime: 'web' }).noise).toBe(false)
  })
})

const collect = () => {
  const sent: { url: string; body: string }[] = []
  const send = (url: string, body: string) => {
    sent.push({ url, body })
    return Promise.resolve()
  }
  return { sent, send }
}

describe('createReporter', () => {
  it('is off without a DSN', () => {
    expect(createReporter({ dsn: undefined, runtime: 'web' })).toBeNull()
    expect(createReporter({ dsn: '', runtime: 'server' })).toBeNull()
  })

  it('sends one envelope per distinct error, up to the limit', async () => {
    const { sent, send } = collect()
    const r = createReporter({ dsn: DSN, runtime: 'server', limit: 2, send })!
    const a = new Error('a')
    r.capture(a, { tags: { route: '/api/sites/:id' } })
    r.capture(a)
    r.capture(new Error('b'))
    r.capture(new Error('c'))
    await r.flush()
    expect(sent).toHaveLength(2)
    const [head, item, body] = sent[0]!.body.split('\n')
    expect(JSON.parse(head!)).toMatchObject({ dsn: DSN })
    expect(JSON.parse(item!)).toEqual({ type: 'event' })
    expect(JSON.parse(body!)).toMatchObject({ platform: 'node', tags: { runtime: 'server', route: '/api/sites/:id' }, exception: { values: [{ type: 'Error', value: 'a' }] } })
  })

  it('never throws when sending fails', async () => {
    const r = createReporter({ dsn: DSN, runtime: 'web', send: () => Promise.reject(new Error('offline')) })!
    r.capture(new Error('x'))
    await expect(r.flush()).resolves.toBeUndefined()
  })
})

describe('watchPage', () => {
  it('reports uncaught errors and rejections, and ignores events without an error', async () => {
    const target = new EventTarget()
    const sent: string[] = []
    const r = watchPage({ dsn: DSN, runtime: 'web', send: (_u, b) => Promise.resolve(void sent.push(b)) }, target as unknown as Window)!
    const error = Object.assign(new Event('error'), { error: new Error('render failed') })
    target.dispatchEvent(error)
    target.dispatchEvent(Object.assign(new Event('error'), { error: null }))
    target.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: new Error('save failed') }))
    await r.flush()
    expect(sent.map((b) => (JSON.parse(b.split('\n')[2]!) as { exception: { values: { value: string; mechanism: { type: string } }[] } }).exception.values[0])).toEqual([
      expect.objectContaining({ value: 'render failed', mechanism: { type: 'onerror', handled: false } }),
      expect.objectContaining({ value: 'save failed', mechanism: { type: 'onunhandledrejection', handled: false } }),
    ])
  })
  it('listens to nothing without a DSN', () => {
    expect(watchPage({ dsn: undefined, runtime: 'web' }, new EventTarget() as unknown as Window)).toBeNull()
  })
})

describe('watchProcess', () => {
  it('reports an uncaught error, then exits so the server restarts', async () => {
    const proc = new EventEmitter() as EventEmitter & { exit: (code: number) => void }
    const exited: number[] = []
    proc.exit = (code) => void exited.push(code)
    const { sent, send } = collect()
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    watchProcess({ dsn: DSN, runtime: 'server', exit: true, send }, proc as unknown as NodeJS.Process)
    proc.emit('uncaughtException', new Error('db locked'), 'uncaughtException')
    await vi.waitFor(() => expect(exited).toEqual([1]))
    quiet.mockRestore()
    expect(sent).toHaveLength(1)
  })
  it('only watches when the process keeps its own handling (Electron)', async () => {
    const proc = new EventEmitter()
    const { sent, send } = collect()
    const r = watchProcess({ dsn: DSN, runtime: 'desktop-main', exit: false, send }, proc as unknown as NodeJS.Process)!
    expect(proc.listenerCount('uncaughtException')).toBe(0)
    proc.emit('uncaughtExceptionMonitor', new Error('window gone'), 'uncaughtException')
    await r.flush()
    expect(JSON.parse(sent[0]!.body.split('\n')[2]!)).toMatchObject({ platform: 'node', tags: { runtime: 'desktop-main' } })
  })
  it('changes nothing without a DSN', () => {
    const proc = new EventEmitter()
    expect(watchProcess({ dsn: '', runtime: 'server', exit: true }, proc as unknown as NodeJS.Process)).toBeNull()
    expect(proc.eventNames()).toEqual([])
  })
})

describe('the crash report switch', () => {
  it('is asked before each report, so turning it off stops reports at once', async () => {
    let on = false
    const sent: string[] = []
    const r = createReporter({ dsn: DSN, runtime: 'desktop', enabled: () => on, send: async (_u, body) => sent.push(body) })!
    r.capture(new Error('one'))
    await r.flush()
    expect(sent).toHaveLength(0)
    on = true
    r.capture(new Error('two'))
    await r.flush()
    expect(sent).toHaveLength(1)
    on = false
    r.capture(new Error('three'))
    await r.flush()
    expect(sent).toHaveLength(1)
  })
})
