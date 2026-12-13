import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { AUTH_STATE_HEADER } from './authState.ts'
import { createLimits } from './limits.ts'
import { API, testApp } from './testing.ts'

/** The code an authenticator app shows for this secret now (RFC 6238, 30 s, 6 digits) */
function totp(uri: string, now = Date.now()) {
  const secret = new URL(uri).searchParams.get('secret')!
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const ch of secret.replace(/=+$/, '')) bits += alphabet.indexOf(ch.toUpperCase()).toString(2).padStart(5, '0')
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30_000)))
  const h = createHmac('sha1', key).update(counter).digest()
  const o = h[h.length - 1]! & 0xf
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

async function setup(origin = 'http://localhost:5173', o: { originCheck?: boolean; limits?: boolean } = {}) {
  const t = await testApp(o.limits ? ({ db }) => ({ limits: createLimits(db) }) : undefined, { originCheck: o.originCheck })
  const call = async (path: string, body: unknown, c: { token?: string; state?: string; method?: string } = {}) => {
    const headers: Record<string, string> = { 'content-type': 'application/json', origin }
    if (c.token) headers.authorization = `Bearer ${c.token}`
    if (c.state) headers[AUTH_STATE_HEADER] = c.state
    const url = path.startsWith('/api/') ? `${API}${path}` : `${API}/api/auth${path}`
    const res = await t.app.fetch(new Request(url, { method: c.method ?? (body === undefined ? 'GET' : 'POST'), headers, body: body === undefined ? undefined : JSON.stringify(body) }))
    return {
      res,
      body: (await res.json().catch(() => null)) as Record<string, unknown> | null,
      state: res.headers.get(AUTH_STATE_HEADER) ?? undefined,
      token: res.headers.get('set-auth-token') ?? undefined,
    }
  }
  const up = await call('/sign-up/email', { name: 'Alex', email: 'alex@example.com', password: 'correct horse battery' })
  const token = up.token!
  const on = await call('/two-factor/enable', { password: 'correct horse battery' }, { token })
  const uri = String(on.body?.totpURI)
  const backup = on.body?.backupCodes as string[]
  const verified = await call('/two-factor/verify-totp', { code: totp(uri) }, { token })
  expect(verified.res.status).toBe(200)
  // Turning it on starts a fresh session
  return { t, call, uri, backup, token: verified.token ?? token }
}

describe('two-step sign-in', () => {
  it('asks for the code after the password, and carries the wait in a header, not a cookie', async () => {
    const { call, uri } = await setup()
    const first = await call('/sign-in/email', { email: 'alex@example.com', password: 'correct horse battery' })
    expect(first.body).toMatchObject({ twoFactorRedirect: true })
    // Whatever token comes back must not be a session yet
    expect(first.token ? (await call('/get-session', undefined, { token: first.token })).body : null).toBeNull()
    expect(first.state).toMatch(/two_factor=/)
    // Without the header there's nothing to finish
    expect((await call('/two-factor/verify-totp', { code: totp(uri) })).res.ok).toBe(false)
    const done = await call('/two-factor/verify-totp', { code: totp(uri) }, { state: first.state })
    expect(done.res.status).toBe(200)
    expect(done.token).toBeTruthy()
  })

  it('counts wrong codes per account too, across fresh sign-ins', async () => {
    // Tests can't vary the network (no trusted proxy), so this checks the account's own count
    const { t, call, uri } = await setup(undefined, { limits: true })
    const wrong = (code: string) => (code === '000000' ? '111111' : '000000')
    for (let i = 0; i < 3; i++) {
      const first = await call('/sign-in/email', { email: 'alex@example.com', password: 'correct horse battery' })
      expect((await call('/two-factor/verify-totp', { code: wrong(totp(uri)) }, { state: first.state })).res.status).toBe(401)
    }
    const rows = t.db.prepare(`select n from rate_limit where key like 'auth:two-factor:%'`).all() as { n: number }[]
    expect(rows).toEqual([{ n: 3 }])
  })

  it('counts a reshaped pending cookie against the account too, or turns it away', async () => {
    const { t, call, uri } = await setup(undefined, { limits: true })
    const wrong = (code: string) => (code === '000000' ? '111111' : '000000')
    const first = await call('/sign-in/email', { email: 'alex@example.com', password: 'correct horse battery' })
    const [name, value] = [first.state!.slice(0, first.state!.indexOf('=')), first.state!.slice(first.state!.indexOf('=') + 1)]
    // Quoted, and with a space before the "=": both still name the pending sign-in
    await call('/two-factor/verify-totp', { code: wrong(totp(uri)) }, { state: `${name}="${value}"` })
    await call('/two-factor/verify-totp', { code: wrong(totp(uri)) }, { state: `${name} =${value}` })
    const rows = t.db.prepare(`select n from rate_limit where key like 'auth:two-factor:%'`).all() as { n: number }[]
    expect(rows).toEqual([{ n: 2 }])
    // One that leads to no pending sign-in is turned away before the code is checked
    const bogus = await call('/two-factor/verify-totp', { code: totp(uri) }, { state: `${name}="nope.sig"` })
    expect(bogus.res.status).toBe(400)
    expect(bogus.body).toMatchObject({ code: 'INVALID_TWO_FACTOR_COOKIE' })
  })

  it('counts every account a request names, so a decoy pending sign-in can’t take the count', async () => {
    const { t, call, uri } = await setup(undefined, { limits: true })
    const wrong = (code: string) => (code === '000000' ? '111111' : '000000')
    // A second account of the guesser's own, with two-step on and a sign-in waiting
    const eve = await call('/sign-up/email', { name: 'Eve', email: 'eve@example.com', password: 'correct horse battery' })
    const on = await call('/two-factor/enable', { password: 'correct horse battery' }, { token: eve.token })
    await call('/two-factor/verify-totp', { code: totp(String(on.body?.totpURI)) }, { token: eve.token })
    const decoy = (await call('/sign-in/email', { email: 'eve@example.com', password: 'correct horse battery' })).state!
    const first = await call('/sign-in/email', { email: 'alex@example.com', password: 'correct horse battery' })
    // Eve's pending cookie goes first under a longer name, Alex's after it
    const state = `x${decoy}; ${first.state}`
    for (let i = 0; i < 3; i++) expect((await call('/two-factor/verify-totp', { code: wrong(totp(uri)) }, { state })).res.status).toBe(401)
    const rows = t.db.prepare(`select n from rate_limit where key like 'auth:two-factor:%'`).all() as { n: number }[]
    expect(rows).toEqual([{ n: 3 }, { n: 3 }])
  })

  it('takes a backup code once, for a lost phone', async () => {
    const { call, backup } = await setup()
    const first = await call('/sign-in/email', { email: 'alex@example.com', password: 'correct horse battery' })
    expect((await call('/two-factor/verify-backup-code', { code: backup[0] }, { state: first.state })).res.status).toBe(200)
    const again = await call('/sign-in/email', { email: 'alex@example.com', password: 'correct horse battery' })
    expect((await call('/two-factor/verify-backup-code', { code: backup[0] }, { state: again.state })).res.ok).toBe(false)
  })

  it.each(['hatch://app', 'capacitor://localhost', 'https://localhost'])('works from an app whose pages have origin %s, with the origin check on as in production', async (origin) => {
    const { call, uri } = await setup(origin, { originCheck: true })
    const first = await call('/sign-in/email', { email: 'alex@example.com', password: 'correct horse battery' })
    expect(first.body).toMatchObject({ twoFactorRedirect: true })
    const done = await call('/two-factor/verify-totp', { code: totp(uri) }, { state: first.state })
    expect(done.res.status, JSON.stringify(done.body)).toBe(200)
  })

  it('still refuses a plain form from a sandboxed page (Origin: null)', async () => {
    const t = await testApp(undefined, { originCheck: true })
    await t.user('ana@example.com')
    const res = await t.app.fetch(
      new Request(`${API}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'null' },
        body: 'email=ana%40example.com&password=password-1234',
      }),
    )
    expect(res.status).toBe(403)
  })

  it('signs out every other session when it turns on', async () => {
    const t = await testApp()
    const post = (path: string, body: unknown, token?: string) =>
      t.app.fetch(
        new Request(`${API}/api/auth${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }),
      )
    const first = (await post('/sign-up/email', { name: '', email: 'lee@example.com', password: 'correct horse battery' })).headers.get('set-auth-token')!
    const other = (await post('/sign-in/email', { email: 'lee@example.com', password: 'correct horse battery' })).headers.get('set-auth-token')!
    const on = (await (await post('/two-factor/enable', { password: 'correct horse battery' }, first)).json()) as { totpURI: string }
    const done = await post('/two-factor/verify-totp', { code: totp(on.totpURI) }, first)
    expect(done.status).toBe(200)
    const alive = async (token: string) => (await t.app.fetch(new Request(`${API}/api/me`, { headers: { authorization: `Bearer ${token}` } }))).status
    expect(await alive(other)).toBe(401)
    expect(await alive(done.headers.get('set-auth-token') ?? first)).toBe(200)
  })

  it('takes only signed tokens, so a raw one from the database is useless', async () => {
    const { t, call, token } = await setup()
    const raw = (t.db.prepare('select token from session limit 1').get() as { token: string }).token
    expect(token).not.toBe(raw)
    expect((await call('/get-session', undefined, { token: raw })).body).toBeNull()
    expect((await call('/get-session', undefined, { token })).body).not.toBeNull()
  })

  it('never relays the session cookie itself', async () => {
    const { call } = await setup()
    const first = await call('/sign-in/email', { email: 'alex@example.com', password: 'correct horse battery' })
    expect(first.state).not.toMatch(/session_token/)
  })
})

describe('signed-in devices', () => {
  it('lists sessions and signs out the others', async () => {
    const { call, uri, token } = await setup()
    const other = await call('/sign-in/email', { email: 'alex@example.com', password: 'correct horse battery' })
    const second = await call('/two-factor/verify-totp', { code: totp(uri) }, { state: other.state })
    const list = (await call('/api/sessions', undefined, { token })).body as { sessions: Record<string, unknown>[] }
    expect(list.sessions.length).toBeGreaterThanOrEqual(2)
    expect(list.sessions[0]).toMatchObject({ current: true })
    // Ids only: no token, raw or signed, ever reaches the app
    expect(JSON.stringify(list)).not.toMatch(/token/i)
    expect((await call('/list-sessions', undefined, { token })).res.status).toBe(404)
    expect((await call('/revoke-other-sessions', {}, { token })).res.status).toBe(200)
    const me = await call('/get-session', undefined, { token: second.token })
    expect(me.body).toBeNull()
  })

  it('signs out one session by id, and only the account’s own', async () => {
    const { t, call, uri, token } = await setup()
    const other = await call('/sign-in/email', { email: 'alex@example.com', password: 'correct horse battery' })
    const second = await call('/two-factor/verify-totp', { code: totp(uri) }, { state: other.state })
    const sessions = ((await call('/api/sessions', undefined, { token })).body as { sessions: { id: string; current: boolean }[] }).sessions
    const theirs = sessions.find((s) => !s.current)!
    const sam = await t.user('sam@example.com')
    const samToken = await sam.request('/api/me').then((r) => r.status)
    expect(samToken).toBe(200)
    expect((await sam.request(`/api/sessions/${theirs.id}`, { method: 'DELETE' })).status).toBe(404)
    expect((await call(`/api/sessions/${theirs.id}`, undefined, { token, method: 'DELETE' })).res.status).toBe(200)
    expect((await call('/get-session', undefined, { token: second.token })).body).toBeNull()
  })
})

describe('passkeys', () => {
  it('ask for the password before one can be added', async () => {
    const { call, token } = await setup()
    expect(await call('/passkey/generate-register-options', undefined, { token }).then((r) => r.body)).toMatchObject({ code: 'confirm-password' })
    expect((await call('/api/sessions/confirm', { password: 'wrong password!' }, { token })).res.status).toBe(403)
    expect((await call('/api/sessions/confirm', { password: 'correct horse battery' }, { token })).res.status).toBe(200)
    expect((await call('/passkey/generate-register-options', undefined, { token })).res.status).toBe(200)
  })

  it('stop a session from guessing the password through that check', async () => {
    const { createLimits } = await import('./limits.ts')
    const t = await testApp(({ db }) => ({ limits: createLimits(db) }))
    const res = await t.app.fetch(
      new Request(`${API}/api/auth/sign-up/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: '', email: 'kim@example.com', password: 'correct horse battery' }),
      }),
    )
    const token = res.headers.get('set-auth-token')!
    const guess = () =>
      t.app.fetch(
        new Request(`${API}/api/sessions/confirm`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify({ password: 'wrong password!' }),
        }),
      )
    for (let i = 0; i < 5; i++) expect((await guess()).status).toBe(403)
    expect((await guess()).status).toBe(429)
  })
})

describe('passkeys, once confirmed', () => {
  it('belong to the web app’s address, and their challenge comes back in the header', async () => {
    const { call, token } = await setup()
    await call('/api/sessions/confirm', { password: 'correct horse battery' }, { token })
    const opts = await call('/passkey/generate-register-options', undefined, { token })
    expect(opts.res.status).toBe(200)
    expect(opts.body).toMatchObject({ rp: { id: 'localhost', name: 'Hatch' }, authenticatorSelection: { residentKey: 'required', userVerification: 'required' } })
    expect(opts.state).toMatch(/passkey=/)
  })

  it('pick the https address in production', async () => {
    const { passkeyHost } = await import('./auth.ts')
    expect(passkeyHost(['https://app.hatch.so', 'http://localhost:5173'])).toEqual({ rpID: 'app.hatch.so', origin: ['https://app.hatch.so'] })
    expect(passkeyHost(['http://localhost:5173', 'http://localhost:4173'])).toEqual({ rpID: 'localhost', origin: ['http://localhost:5173', 'http://localhost:4173'] })
  })
})
