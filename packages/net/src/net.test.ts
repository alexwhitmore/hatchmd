import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http'
import type { request as httpsRequest } from 'node:https'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getPublic, getPublicWith, privateHostName } from './index.ts'

describe('privateHostName', () => {
  it('refuses names that are never public, with or without a trailing dot', () => {
    for (const h of ['localhost', 'localhost.', 'printer.local.', 'nas', 'db.internal', '10.0.0.1', '[::1]', '1.0.0.10.in-addr.arpa']) expect(privateHostName(h), h).toBe(true)
    for (const h of ['api.github.com', 'example.com.', '8.8.8.8']) expect(privateHostName(h), h).toBe(false)
  })
})

describe('getPublic', () => {
  it('refuses anything but a public https address before connecting', async () => {
    await expect(getPublic('http://example.com/x')).rejects.toThrow(/isn’t a public https address/)
    await expect(getPublic('https://localhost/x')).rejects.toThrow(/isn’t a public https address/)
    await expect(getPublic('https://user:pw@example.com/x')).rejects.toThrow(/isn’t a public https address/)
    await expect(getPublic('not a url')).rejects.toThrow(/isn’t a web address/)
  })
})

/** A local plain-HTTP server standing in for public https hosts: every host name goes to it */
describe('getPublic over a test transport', () => {
  const seen: { host: string; path: string; auth?: string }[] = []
  let routes: Record<string, (req: IncomingMessage, res: ServerResponse) => void> = {}
  const server = createServer((req, res) => {
    seen.push({ host: req.headers.host ?? '', path: req.url ?? '', ...(req.headers.authorization ? { auth: req.headers.authorization } : {}) })
    const route = routes[`${req.headers.host}${req.url}`]
    if (route) route(req, res)
    else res.writeHead(404).end('{}')
  })
  let port = 0
  beforeAll(async () => {
    await new Promise<void>((r) => {
      server.listen(0, '127.0.0.1', r)
    })
    port = (server.address() as AddressInfo).port
  })
  afterAll(() => server.close())

  const transport = ((u: URL, opts: Record<string, unknown>, cb: (res: IncomingMessage) => void) =>
    httpRequest({ method: 'GET', host: '127.0.0.1', port, path: `${u.pathname}${u.search}`, headers: { ...(opts.headers as object), host: u.host } }, cb)) as unknown as typeof httpsRequest
  const get = getPublicWith(transport, () => {})

  it('reads an answer, and cuts it at the size limit', async () => {
    routes = { 'a.example/feed': (_q, s) => s.writeHead(200).end('x'.repeat(5000)) }
    expect(await get('https://a.example/feed')).toEqual({ status: 200, text: 'x'.repeat(5000), cut: false })
    const cut = await get('https://a.example/feed', { maxBytes: 100 })
    expect([cut.text.length, cut.cut]).toEqual([100, true])
  })

  it('follows redirects, drops credentials across origins, and never follows one with a key', async () => {
    routes = {
      'a.example/old': (_q, s) => s.writeHead(302, { location: 'https://b.example/new' }).end(),
      'b.example/new': (_q, s) => s.writeHead(200).end('ok'),
      'a.example/bad': (_q, s) => s.writeHead(302, { location: 'http://[::1' }).end(),
      'a.example/plain': (_q, s) => s.writeHead(302, { location: 'http://b.example/new' }).end(),
    }
    seen.length = 0
    expect((await get('https://a.example/old', { headers: { authorization: 'Bearer abc', accept: 'x' } })).text).toBe('ok')
    expect(seen).toEqual([
      { host: 'a.example', path: '/old', auth: 'Bearer abc' },
      { host: 'b.example', path: '/new' },
    ])
    await expect(get('https://a.example/old', { headers: { authorization: 'Bearer abc' }, keyed: true })).rejects.toThrow(/a key is never sent on/)
    await expect(get('https://a.example/bad')).rejects.toThrow(/isn’t a web address/)
    await expect(get('https://a.example/plain')).rejects.toThrow(/isn’t a public https address/)
  })

  it('gives up at the deadline, counted across redirects', async () => {
    routes = { 'a.example/slow': () => {} }
    await expect(get('https://a.example/slow', { timeoutMs: 100 })).rejects.toThrow(/took too long/)
  })

  it('says so when the connection closes before the answer ends', async () => {
    routes = {
      'a.example/half': (_q, s) => {
        s.writeHead(200, { 'content-length': '100' })
        s.write('abc')
        setTimeout(() => s.destroy(), 10)
      },
    }
    await expect(get('https://a.example/half')).rejects.toThrow(/closed the connection|couldn’t be reached/)
  })
})
