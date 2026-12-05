import { describe, expect, it } from 'vitest'
import { createAccountClient } from '@hatch/account'
import { createApp } from './app.ts'
import { API, testApp } from './testing.ts'
import { createAuth, migrate } from './auth.ts'
import { createReporter } from '@hatch/errors'

async function setup() {
  const { app, fetch } = await testApp(undefined, { origin: 'http://localhost:5173' })
  return { app, client: () => createAccountClient({ baseUrl: API, fetch }) }
}

describe('accounts', () => {
  it('signs up, keeps the session, signs out', async () => {
    const { client } = await setup()
    const c = client()
    expect(await c.current()).toBeNull()
    const user = await c.signUpEmail('Alex', 'alex@example.com', 'correct horse battery')
    expect(user).toMatchObject({ email: 'alex@example.com', name: 'Alex' })
    expect((await c.current())?.email).toBe('alex@example.com')
    await c.signOut()
    expect(await c.current()).toBeNull()
  })

  it('signs in with the right password only', async () => {
    const { client } = await setup()
    await client().signUpEmail('A', 'a@example.com', 'password-123')
    await expect(client().signInEmail('a@example.com', 'wrong-password')).rejects.toThrow()
    const u = await client().signInEmail('a@example.com', 'password-123')
    expect(u !== 'two-step' && u.email).toBe('a@example.com')
  })

  it('rejects short passwords and duplicate emails', async () => {
    const { client } = await setup()
    await expect(client().signUpEmail('A', 'b@example.com', 'short')).rejects.toThrow()
    await client().signUpEmail('A', 'c@example.com', 'long-enough-1')
    await expect(client().signUpEmail('A', 'c@example.com', 'long-enough-2')).rejects.toThrow()
  })

  it('answers CORS preflight for the app and Electron', async () => {
    const { app } = await setup()
    for (const origin of ['hatch://app', 'capacitor://localhost', 'https://localhost']) {
      const res = await app.fetch(new Request('http://localhost:8787/api/me', { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'GET' } }))
      expect(res.headers.get('access-control-allow-origin')).toBe(origin)
    }
    // A sandboxed frame on any site sends Origin: null, so it's no longer an app's
    const sandboxed = await app.fetch(new Request('http://localhost:8787/api/me', { method: 'OPTIONS', headers: { origin: 'null', 'access-control-request-method': 'GET' } }))
    expect(sandboxed.headers.get('access-control-allow-origin')).toBeNull()
    const bad = await app.fetch(new Request('http://localhost:8787/api/me', { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'GET' } }))
    expect(bad.headers.get('access-control-allow-origin')).toBeNull()
  })
})

describe('crash reports', () => {
  it('reports a failed request with its route pattern, never its path', async () => {
    const origins = ['http://localhost:5173']
    const auth = createAuth({ dbPath: ':memory:', baseURL: 'http://localhost:8787', trustedOrigins: origins })
    await migrate(auth)
    const sent: string[] = []
    const errors = createReporter({ dsn: 'https://k@errors.example.com/1', runtime: 'server', send: (_u, body) => Promise.resolve(void sent.push(body)) })
    const app = createApp(auth, origins, undefined, undefined, { errors })
    app.get('/api/boom/:id', () => {
      throw new Error('broke on "My secret note.md"')
    })
    const res = await app.fetch(new Request('http://localhost:8787/api/boom/site-of-alex'))
    expect(res.status).toBe(500)
    await errors!.flush()
    expect(sent).toHaveLength(1)
    expect(sent[0]).not.toMatch(/secret|site-of-alex/)
    expect(JSON.parse(sent[0]!.split('\n')[2]!)).toMatchObject({
      tags: { runtime: 'server', method: 'GET', route: '/api/boom/:id' },
      exception: { values: [{ value: 'broke on "…"', mechanism: { type: 'request' } }] },
    })
  })
})
