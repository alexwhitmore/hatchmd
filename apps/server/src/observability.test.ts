import { describe, expect, it } from 'vitest'
import { type AccessLine } from './app.ts'
import { API, testApp } from './testing.ts'

describe('request ids and the access log', () => {
  it('gives every response an id, and logs the route pattern, never the path', async () => {
    const lines: AccessLine[] = []
    const { app } = await testApp(() => ({ log: (l: AccessLine) => void lines.push(l) }))
    const res = await app.fetch(new Request(`${API}/api/sync/vaults/secret-vault-name/activity`))
    const id = res.headers.get('x-request-id')
    expect(id).toMatch(/^[\w-]{8,}$/)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ id, method: 'GET', status: res.status })
    expect(JSON.stringify(lines[0])).not.toContain('secret-vault-name')
  })

  it('logs the pattern of the route that answered, not the middleware that logs it', async () => {
    const lines: AccessLine[] = []
    const { app } = await testApp(() => ({ log: (l: AccessLine) => void lines.push(l) }))
    app.get('/api/notes/:id', (c) => c.json({ ok: true }))
    await app.fetch(new Request(`${API}/api/notes/secret-note`))
    expect(lines[0]).toMatchObject({ method: 'GET', route: '/api/notes/:id', status: 200 })
  })

  it('leaves health checks out of the log', async () => {
    const lines: AccessLine[] = []
    const { app } = await testApp(() => ({ log: (l: AccessLine) => void lines.push(l) }))
    const res = await app.fetch(new Request(`${API}/health`))
    expect(await res.json()).toEqual({ ok: true })
    expect(lines).toHaveLength(0)
  })

  it('never keeps a stale length on the longer error it sends', async () => {
    const { app } = await testApp()
    const short = JSON.stringify({ message: 'No' })
    app.get('/short', () => new Response(short, { status: 403, headers: { 'content-type': 'application/json', 'content-length': String(short.length) } }))
    const res = await app.fetch(new Request(`${API}/short`))
    const body = await res.text()
    expect(JSON.parse(body)).toMatchObject({ message: 'No', code: 'forbidden' })
    const length = res.headers.get('content-length')
    expect(length === null || Number(length) === new TextEncoder().encode(body).length).toBe(true)
  })

  it('names the request on a server error, so support can find it', async () => {
    const { app } = await testApp()
    app.get('/boom', () => {
      throw new Error('broken')
    })
    const res = await app.fetch(new Request(`${API}/boom`, { headers: { 'x-request-id': 'ticket-42' } }))
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ message: 'Server error', code: 'server-error', retryable: false, requestId: 'ticket-42' })
  })
})

describe('the error shape', () => {
  it('fills in code, retryable and requestId on every JSON error', async () => {
    const { app } = await testApp()
    app.get('/plain', (c) => c.json({ message: 'No such thing' }, 404))
    app.get('/named', (c) => c.json({ message: 'Down', code: 'taken-down' }, 403))
    const plain = await app.fetch(new Request(`${API}/plain`, { headers: { 'x-request-id': 'r1' } }))
    expect(await plain.json()).toEqual({ message: 'No such thing', code: 'not-found', retryable: false, requestId: 'r1' })
    expect(await (await app.fetch(new Request(`${API}/named`))).json()).toMatchObject({ code: 'taken-down', retryable: false })
  })

  it('answers a thrown Failure in the same shape, with Retry-After when it has one', async () => {
    const { fail } = await import('./failure.ts')
    const { app } = await testApp()
    app.get('/busy', () => {
      throw fail.rateLimited(undefined, 30)
    })
    app.get('/clash', () => {
      throw fail.conflict('Changed elsewhere', 'stale', { hash: 'abc' })
    })
    const busy = await app.fetch(new Request(`${API}/busy`))
    expect(busy.status).toBe(429)
    expect(busy.headers.get('retry-after')).toBe('30')
    expect(await busy.json()).toMatchObject({ code: 'rate-limited', retryable: true })
    expect(await (await app.fetch(new Request(`${API}/clash`))).json()).toMatchObject({ message: 'Changed elsewhere', code: 'stale', hash: 'abc', retryable: false })
  })

  it('leaves successful and non-JSON answers alone', async () => {
    const { app } = await testApp()
    app.get('/text', (c) => c.text('nope', 404))
    const res = await app.fetch(new Request(`${API}/text`))
    expect(await res.text()).toBe('nope')
    expect(await (await app.fetch(new Request(`${API}/health`))).json()).toEqual({ ok: true })
  })
})
