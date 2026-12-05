import { describe, expect, it, vi } from 'vitest'
import { createAccountClient } from '@hatch/account'
import { httpSyncAccount, httpSyncApi } from '../../../packages/sync/src/index.ts'
import { createSyncStore } from './sync.ts'
import { API, testApp } from './testing.ts'
import { createTracer, NO_TRACING, parseHeaders, type SpanSink, tracesUrl } from './tracing.ts'

interface Sent {
  url: string
  headers: Record<string, string>
  spans: {
    traceId: string
    spanId: string
    parentSpanId?: string
    name: string
    kind: number
    status: { code: number; message?: string }
    attributes: { key: string; value: Record<string, unknown> }[]
  }[]
}

function collector() {
  const sent: Sent[] = []
  const sink: SpanSink = async (url, body, headers) => {
    const parsed = JSON.parse(body) as { resourceSpans: { scopeSpans: { spans: Sent['spans'] }[] }[] }
    sent.push({ url, headers, spans: parsed.resourceSpans[0]!.scopeSpans[0]!.spans })
  }
  const tracer = createTracer({ endpoint: 'https://otel.example.com/', headers: { 'x-api-key': 'k' }, sink })
  const spans = async () => {
    await tracer.flush()
    return sent.flatMap((s) => s.spans)
  }
  return { tracer, sent, spans }
}

const attr = (s: Sent['spans'][number], key: string) => s.attributes.find((a) => a.key === key)?.value

function tokenStore() {
  let t: string | null = null
  return { get: () => t, set: (v: string | null) => void (t = v) }
}

describe('tracing', () => {
  it('is off without a collector', () => {
    expect(createTracer({})).toBe(NO_TRACING)
    expect(NO_TRACING.span('x', {}, () => 42)).toBe(42)
  })

  it('traces only the requests of people who turned it on, named by route, never by path', async () => {
    const { tracer, sent, spans } = collector()
    const { fetch } = await testApp(({ db, blobs }) => ({ sync: createSyncStore(db, blobs), tracer }))
    const client = (trace: boolean) => createAccountClient({ baseUrl: API, fetch, tokens: tokenStore(), trace: () => trace })

    // The first answer says the server traces; the apps send the header from then on
    const off = client(false)
    await off.signUpEmail('', 'off@example.com', 'password-1234')
    await httpSyncAccount(off.request).create('Private vault name')
    expect(await spans()).toEqual([])

    const on = client(true)
    await on.signUpEmail('', 'on@example.com', 'password-1234')
    const vault = await httpSyncAccount(on.request).create('Secret plans')
    const api = httpSyncApi(on.request, vault.id)
    await api.upload('Diary/Secret note.md', '', new TextEncoder().encode('# Hush\n'), undefined)

    const all = await spans()
    expect(sent[0]).toMatchObject({ url: 'https://otel.example.com/v1/traces', headers: { 'x-api-key': 'k' } })
    const put = all.find((s) => s.name.startsWith('PUT '))!
    expect(put.name).toBe('PUT /api/sync/vaults/:vault/file')
    expect(put.kind).toBe(2)
    expect(attr(put, 'http.response.status_code')).toEqual({ intValue: '200' })
    // The sync work inside it is a child in the same trace
    const write = all.find((s) => s.name === 'sync.write')!
    expect(write).toMatchObject({ traceId: put.traceId, parentSpanId: put.spanId })
    expect(attr(write, 'hatch.bytes')).toEqual({ intValue: '7' })
    // Nothing the person wrote, named or is
    const text = JSON.stringify(sent)
    for (const secret of ['Secret plans', 'Secret note', 'Diary', 'Hush', 'on@example.com', vault.id, 'password']) expect(text).not.toContain(secret)
  })

  it('ignores a child span outside any traced request or job', async () => {
    const { tracer, spans } = collector()
    expect(tracer.active).toBe(false)
    expect(tracer.span('sync.write', {}, () => 'ran')).toBe('ran')
    expect(await spans()).toEqual([])
  })

  it('records a failure by its kind only, and still throws it', async () => {
    const { tracer, spans } = collector()
    await expect(
      tracer.span(
        'job',
        {},
        async () => {
          throw new TypeError('note "Secret" broke')
        },
        { root: true, kind: 'consumer' },
      ),
    ).rejects.toThrow('Secret')
    const [job] = await spans()
    expect(job).toMatchObject({ name: 'job', kind: 5, status: { code: 2, message: 'TypeError' } })
  })

  it('drops spans when the collector is down, with a line in the log, and keeps going', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const tracer = createTracer({ endpoint: 'https://otel.example.com', sink: () => Promise.reject(new Error('refused')) })
    tracer.span('a', {}, () => undefined, { root: true })
    await tracer.flush()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('1 spans dropped (Error sending to the collector)'))
    warn.mockRestore()
  })

  it('never waits on more than it can hold', async () => {
    const batches: number[] = []
    let open = () => {}
    const gate = new Promise<void>((r) => {
      open = r
    })
    const sink: SpanSink = async (_url, body) => {
      await gate
      batches.push((JSON.parse(body) as { resourceSpans: { scopeSpans: { spans: unknown[] }[] }[] }).resourceSpans[0]!.scopeSpans[0]!.spans.length)
    }
    const tracer = createTracer({ endpoint: 'https://otel.example.com', sink })
    // One batch goes out at 512 and hangs: the rest stop at 2,048 waiting instead of growing
    for (let i = 0; i < 5000; i++) tracer.span('a', {}, () => undefined, { root: true })
    open()
    await tracer.flush()
    expect(batches).toEqual([512, 512, 512, 512, 512])
  })

  it('reads collector headers the way OTEL_EXPORTER_OTLP_HEADERS has them, and refuses broken ones', () => {
    expect(parseHeaders('x-api-key=abc%3D,  authorization = Bearer t ')).toEqual({ 'x-api-key': 'abc=', authorization: 'Bearer t' })
    expect(parseHeaders(undefined)).toEqual({})
    expect(parseHeaders('bad')).toBeNull()
    expect(parseHeaders('k%=v')).toBeNull()
    expect(parseHeaders('x-key=a%0Db')).toBeNull()
    expect(parseHeaders('bad name=v')).toBeNull()
  })

  it('takes the collector address with or without /v1/traces', () => {
    expect(tracesUrl('https://otel.example.com/')).toBe('https://otel.example.com/v1/traces')
    expect(tracesUrl('https://otel.example.com/otlp/v1/traces')).toBe('https://otel.example.com/otlp/v1/traces')
  })

  it('logs only the kind of a send error, never the collector address in it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const tracer = createTracer({ endpoint: 'https://otel.example.com', sink: () => Promise.reject(new TypeError('cannot reach https://user:key@otel.example.com')) })
    tracer.span('a', {}, () => undefined, { root: true })
    await tracer.flush()
    expect(warn.mock.calls.flat().join(' ')).not.toContain('key@')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('TypeError'))
    warn.mockRestore()
  })

  it('keeps a failure kind that is not a plain name out, and still sends', async () => {
    const { tracer, spans } = collector()
    expect(() =>
      tracer.span(
        'job',
        {},
        () => {
          throw Object.defineProperty(new Error('note "Secret"'), 'name', { value: 42 })
        },
        { root: true },
      ),
    ).toThrow()
    expect((await spans())[0]!.status).toEqual({ code: 2, message: 'Error' })
  })

  it('keeps no trace of a request nobody signed in to, and caps how many come in a second', async () => {
    const { tracer, spans } = collector()
    const { fetch } = await testApp(() => ({ tracer }))
    const res = await fetch(`${API}/api/sync/vaults`, { headers: { 'x-hatch-trace': '1' } })
    expect(res.headers.get('x-hatch-tracing')).toBe('1')
    for (let i = 0; i < 80; i++) tracer.span('GET', {}, () => undefined, { root: true, kind: 'server' })
    const all = await spans()
    expect(all.some((s) => s.name.includes('/api/sync/vaults'))).toBe(false)
    expect(all.length).toBeLessThanOrEqual(50)
  })

  it('sends the header only to a server that says it traces', async () => {
    const { fetch } = await testApp(() => ({}))
    const seen: (string | null)[] = []
    const spy: typeof fetch = (input, init) => {
      seen.push(new Headers(init?.headers).get('x-hatch-trace'))
      return fetch(input, init)
    }
    const client = createAccountClient({ baseUrl: API, fetch: spy, tokens: tokenStore(), trace: () => true })
    await client.signUpEmail('', 'old@example.com', 'password-1234')
    await client.request('/api/sync/vaults')
    expect(seen.every((h) => h === null)).toBe(true)
    expect(client.tracesRequests()).toBe(false)
  })

  it('lets the web app send the trace header across origins', async () => {
    const { tracer } = collector()
    const { app } = await testApp(() => ({ tracer }), { origin: 'http://localhost:5173' })
    const res = await app.fetch(
      new Request(`${API}/api/sync/vaults`, {
        method: 'OPTIONS',
        headers: { origin: 'http://localhost:5173', 'access-control-request-method': 'GET', 'access-control-request-headers': 'x-hatch-trace' },
      }),
    )
    expect(res.headers.get('access-control-allow-headers')?.toLowerCase()).toContain('x-hatch-trace')
  })
})
