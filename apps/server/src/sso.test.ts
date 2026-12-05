import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAccountClient } from '@hatch/account'
import { httpSyncAccount } from '../../../packages/sync/src/index.ts'
import type { Resolver } from './domains.ts'
import { createSyncStore } from './sync.ts'
import { API, testApp } from './testing.ts'
import { sealOldSsoRows } from './auth.ts'
import { sealer } from './sealed.ts'

const IDP = 'https://idp.test'
const b64 = (v: string | Buffer) => Buffer.from(v).toString('base64url')

/** A pretend identity provider: discovery, keys, and a token endpoint that answers whoever `next` says signed in */
// One signing key for the whole file: making an RSA key takes up to a second on a busy CI machine
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }

function fakeIdp() {
  const idp = { next: { sub: 'u-sam', email: 'sam@acme.dev' }, tokenCalls: 0 }
  const sign = (claims: Record<string, unknown>) => {
    const head = b64(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' }))
    const body = b64(JSON.stringify(claims))
    const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(privateKey)
    return `${head}.${body}.${b64(sig)}`
  }
  const real = globalThis.fetch
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    if (!url.startsWith(IDP)) return real(input, init)
    if (url === `${IDP}/jwks`) return Response.json({ keys: [jwk] })
    if (url === `${IDP}/token`) {
      idp.tokenCalls++
      const now = Math.floor(Date.now() / 1000)
      return Response.json({ access_token: 'at', token_type: 'Bearer', expires_in: 3600, id_token: sign({ iss: IDP, aud: 'hatch-client', iat: now, exp: now + 300, name: 'Sam', ...idp.next }) })
    }
    return new Response('not found', { status: 404 })
  })
  return idp
}

/** Set by a test to make the configuration name a token address on a private network */
let tokenHost = IDP
/** Where each host name leads: the pretend provider is on the public internet */
const hosts: Record<string, string[]> = { 'idp.test': ['93.184.215.14'] }
const resolve = async (host: string) => hosts[host] ?? []
const discovery = async (url: string) => {
  if (url !== `${IDP}/.well-known/openid-configuration`) throw new Error('unknown')
  return { issuer: IDP, authorization_endpoint: `${IDP}/authorize`, token_endpoint: `${tokenHost}/token`, jwks_uri: `${IDP}/jwks` }
}

/** Cookies a browser would keep between the hops */
function jar() {
  const kept = new Map<string, string>()
  return {
    take(res: Response) {
      for (const c of res.headers.getSetCookie()) {
        const [pair] = c.split(';')
        const i = pair!.indexOf('=')
        const name = pair!.slice(0, i)
        const value = pair!.slice(i + 1)
        if (/max-age=0/i.test(c) || !value) kept.delete(name)
        else kept.set(name, value)
      }
      return res
    },
    header: () => [...kept].map(([k, v]) => `${k}=${v}`).join('; '),
    names: () => [...kept.keys()],
  }
}

async function world(o: { confirmEmail?: boolean } = {}) {
  const txt = new Map<string, string[]>()
  const resolver: Resolver = { txt: async (n) => txt.get(n) ?? [], cname: async () => [], addresses: async () => [] }
  const t = await testApp(({ db, blobs }) => ({ sync: createSyncStore(db, blobs), resolver, ssoDiscover: discovery, ssoResolve: resolve }), {
    origin: 'http://localhost:5173',
    confirmEmail: o.confirmEmail ?? true,
  })
  const user = async (email: string, verified = true) => {
    let token: string | null = null
    const client = createAccountClient({ baseUrl: API, fetch: t.fetch, tokens: { get: () => token, set: (v) => void (token = v) } })
    await client.signUpEmail('', email, 'password-1234')
    if (verified) t.verify(email)
    const id = (t.db.prepare(`select id from user where email = ?`).get(email) as { id: string }).id
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await t.fetch(`${API}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      return { status: res.status, json: (await res.json().catch(() => null)) as Record<string, unknown> }
    }
    return { client, id, call, email }
  }
  const alex = await user('alex@acme.dev')
  const ws = (await alex.call('POST', '/api/auth/organization/create', { name: 'Acme', slug: 'acme' })).json.id as string
  const added = await alex.call('POST', `/api/workspaces/${ws}/domains`, { domain: 'acme.dev' })
  txt.set('_hatch.acme.dev', [(added.json.domain as { record: { value: string } }).record.value])
  expect((await alex.call('POST', `/api/workspaces/${ws}/domains/acme.dev/verify`)).status).toBe(200)
  const setUp = async () => {
    expect((await alex.call('POST', '/api/sessions/confirm', { password: 'password-1234' })).status).toBe(200)
    return alex.call('PUT', `/api/workspaces/${ws}/sso`, { domain: 'acme.dev', protocol: 'oidc', issuer: IDP, clientId: 'hatch-client', clientSecret: 'shh' })
  }

  /** The whole trip, as a browser and the web app make it. Answers each hop for the test to look at. */
  const signIn = async (email: string, o: { verifier?: string; spoil?: (code: string) => string } = {}) => {
    const cookies = jar()
    const verifier = o.verifier ?? randomBytes(32).toString('base64url')
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    const go = (url: string) => t.fetch(url.startsWith('http') ? url : `${API}${url}`, { headers: { cookie: cookies.header() }, redirect: 'manual' }).then((r) => cookies.take(r))
    const start = await go(`/api/sso/start?email=${encodeURIComponent(email)}&challenge=${challenge}`)
    const toIdp = new URL(start.headers.get('location') ?? '')
    if (toIdp.origin !== IDP) return { start, done: null, code: null, exchange: null, cookies }
    // The person signs in at the provider, which sends them back with a code
    const back = await go(`${toIdp.searchParams.get('redirect_uri')}?code=c1&state=${toIdp.searchParams.get('state')}`)
    const done = await go(back.headers.get('location') ?? '')
    const fragment = new URL(done.headers.get('location') ?? '', 'http://x').hash
    const code = /sso=([^&]+)/.exec(fragment)?.[1] ?? null
    const exchange = code
      ? await t.fetch(`${API}/api/sso/exchange`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: 'http://localhost:5173' },
          body: JSON.stringify({ code: o.spoil ? o.spoil(code) : code, verifier }),
        })
      : null
    return { start, back, done, code, fragment, exchange, cookies }
  }
  return { ...t, txt, user, alex, ws, setUp, signIn }
}

afterEach(() => vi.unstubAllGlobals())

describe('single sign-on', () => {
  it('is set up by an owner who just entered their password, for a verified domain only', async () => {
    fakeIdp()
    const w = await world()
    const { alex, ws } = w
    // No password just now
    expect(await alex.call('PUT', `/api/workspaces/${ws}/sso`, { domain: 'acme.dev', protocol: 'oidc', issuer: IDP, clientId: 'c', clientSecret: 's' })).toMatchObject({
      status: 403,
      json: { code: 'confirm-password' },
    })
    expect((await alex.call('POST', '/api/sessions/confirm', { password: 'password-1234' })).status).toBe(200)
    expect(await alex.call('PUT', `/api/workspaces/${ws}/sso`, { domain: 'other.dev', protocol: 'oidc', issuer: IDP, clientId: 'c', clientSecret: 's' })).toMatchObject({
      status: 400,
      json: { code: 'domain-not-verified' },
    })
    expect(await alex.call('PUT', `/api/workspaces/${ws}/sso`, { domain: 'acme.dev', protocol: 'oidc', issuer: 'http://idp.test', clientId: 'c', clientSecret: 's' })).toMatchObject({ status: 400 })
    expect((await w.setUp()).status).toBe(200)
    const got = await alex.call('GET', `/api/workspaces/${ws}/sso`)
    expect(got.json).toMatchObject({ sso: { protocol: 'oidc', domain: 'acme.dev', issuer: IDP, ssoOnly: false }, setup: { redirectUri: `${API}/api/auth/sso/callback/ws-${ws}` } })
    expect(JSON.stringify(got.json)).not.toContain('shh')
    // An admin can't change it
    const sam = await w.user('sam@acme.dev')
    const inv = await alex.call('POST', '/api/auth/organization/invite-member', { email: sam.email, role: 'admin', organizationId: ws })
    await sam.call('POST', '/api/auth/organization/accept-invitation', { invitationId: inv.json.id })
    await sam.call('POST', '/api/sessions/confirm', { password: 'password-1234' })
    expect((await sam.call('DELETE', `/api/workspaces/${ws}/sso`)).status).toBe(403)
    expect(w.audit.workspace(ws).map((e) => e.action)).toContain('workspace.sso.set')
  })

  it('keeps the client secret sealed in the database, and still signs in with it', async () => {
    fakeIdp()
    const w = await world()
    expect((await w.setUp()).status).toBe(200)
    const row = w.db.prepare(`select oidcConfig from ssoProvider`).get() as { oidcConfig: string }
    expect(row.oidcConfig).toMatch(/^sealed:v1:/)
    expect(row.oidcConfig).not.toContain('shh')
    expect(row.oidcConfig).not.toContain('hatch-client')
    expect((await w.signIn('ann@acme.dev')).code).toBeTruthy()
  })

  it('seals setups written before sealing, and reads them either way', async () => {
    fakeIdp()
    const w = await world()
    expect((await w.setUp()).status).toBe(200)
    // As an older server wrote it: plain JSON
    const plain = JSON.stringify({ clientId: 'hatch-client', clientSecret: 'shh' })
    w.db.prepare(`update ssoProvider set oidcConfig = ?`).run(plain)
    expect(sealOldSsoRows(w.db, 'test-secret-for-sealing')).toBe(1)
    const row = w.db.prepare(`select oidcConfig from ssoProvider`).get() as { oidcConfig: string }
    expect(row.oidcConfig).toMatch(/^sealed:v1:/)
    expect(sealer('test-secret-for-sealing', 'sso-config').open(row.oidcConfig)).toBe(plain)
    expect(sealOldSsoRows(w.db, 'test-secret-for-sealing')).toBe(0)
  })

  it('refuses a sealed value whose tag was cut short or changed', () => {
    const s = sealer('test-secret-for-sealing', 'sso-config')
    const sealed = s.seal('{"clientSecret":"shh"}')
    const [iv, tag, data] = sealed.slice('sealed:v1:'.length).split('.') as [string, string, string]
    const short = Buffer.from(tag, 'base64url').subarray(0, 8).toString('base64url')
    expect(() => s.open(`sealed:v1:${iv}.${short}.${data}`)).toThrow()
    const flipped = Buffer.from(tag, 'base64url')
    flipped[0]! ^= 1
    expect(() => s.open(`sealed:v1:${iv}.${flipped.toString('base64url')}.${data}`)).toThrow()
    expect(s.open(sealed)).toBe('{"clientSecret":"shh"}')
  })

  it('keeps Better Auth’s own SSO endpoints closed', async () => {
    const w = await world()
    for (const path of ['/api/auth/sso/register', '/api/auth/sign-in/sso', '/api/auth/sso/providers', '/api/auth/sso/verify-domain'])
      expect((await w.alex.call('POST', path, {})).status, path).toBe(404)
  })

  it('signs a new person in through the provider, into the workspace, with a token for the app', async () => {
    const idp = fakeIdp()
    const w = await world()
    await w.setUp()
    const r = await w.signIn('sam@acme.dev')
    expect(r.code).toBeTruthy()
    expect(idp.tokenCalls).toBe(1)
    expect(r.done!.headers.get('location')).toMatch(/^http:\/\/localhost:5173\/#sso=/)
    // The browser keeps no session cookie: the app holds the token
    expect(r.cookies.names().filter((n) => n.includes('session_token'))).toEqual([])
    expect(r.exchange!.status).toBe(200)
    const token = r.exchange!.headers.get('set-auth-token')!
    expect(((await r.exchange!.json()) as { user: { email: string } }).user.email).toBe('sam@acme.dev')
    const me = await w.fetch(`${API}/api/me`, { headers: { authorization: `Bearer ${token}` } })
    expect(((await me.json()) as { user: { email: string } }).user.email).toBe('sam@acme.dev')
    const samId = (w.db.prepare(`select id from user where email = 'sam@acme.dev'`).get() as { id: string }).id
    expect(w.db.prepare(`select role from member where organizationId = ? and userId = ?`).get(w.ws, samId)).toEqual({ role: 'member' })
    expect(w.audit.workspace(w.ws).map((e) => e.action)).toContain('workspace.member.add')
    // Its vaults are Sam's to open now
    const vault = await httpSyncAccount(w.alex.client.request).create('Handbook')
    await w.alex.call('PUT', `/api/sync/vaults/${vault.id}/workspace`, { workspace: w.ws })
    expect((await w.fetch(`${API}/api/sync/vaults/${vault.id}/changes?since=0`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(200)
  })

  it('hands the code over once, only with the verifier, and only to the browser that started', async () => {
    fakeIdp()
    const w = await world()
    await w.setUp()
    const wrong = await w.signIn('sam@acme.dev', { spoil: (c) => c })
    expect(wrong.exchange!.status).toBe(200)
    // Again with the same code: spent
    const again = await w.fetch(`${API}/api/sso/exchange`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: wrong.code, verifier: 'x'.repeat(43) }) })
    expect(again.status).toBe(403)

    // Someone else's verifier
    const stolen = await w.signIn('sam@acme.dev')
    expect(stolen.exchange!.status).toBe(200)
    const r = await w.signIn('sam@acme.dev', { verifier: randomBytes(32).toString('base64url') })
    const replay = await w.fetch(`${API}/api/sso/exchange`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: r.code, verifier: randomBytes(32).toString('base64url') }),
    })
    expect(replay.status).toBe(403)

    // The way back without the browser's flow cookie gets nothing
    const cookies = jar()
    const verifier = randomBytes(32).toString('base64url')
    const start = cookies.take(await w.fetch(`${API}/api/sso/start?email=sam@acme.dev&challenge=${createHash('sha256').update(verifier).digest('base64url')}`, { redirect: 'manual' }))
    const to = new URL(start.headers.get('location')!)
    const back = cookies.take(await w.fetch(`${to.searchParams.get('redirect_uri')}?code=c1&state=${to.searchParams.get('state')}`, { headers: { cookie: cookies.header() }, redirect: 'manual' }))
    const elsewhere = await w.fetch(`${API}${new URL(back.headers.get('location')!, API).pathname}${new URL(back.headers.get('location')!, API).search}`, {
      headers: { cookie: cookies.header().replace(/hatch_sso=[^;]+;?\s*/, '') },
      redirect: 'manual',
    })
    expect(elsewhere.headers.get('location')).toContain('sso-error=expired')
  })

  it('turns away an address outside the domain, and a domain with no provider', async () => {
    const idp = fakeIdp()
    const w = await world()
    await w.setUp()
    idp.next = { sub: 'u-eve', email: 'eve@elsewhere.dev' }
    const r = await w.signIn('sam@acme.dev')
    expect(r.code).toBeNull()
    expect(w.db.prepare(`select count(*) as n from user where email = 'eve@elsewhere.dev'`).get()).toEqual({ n: 0 })
    const none = await w.signIn('kim@nowhere.dev')
    expect(none.start.headers.get('location')).toContain('sso-error=none')
  })

  it('links a confirmed account that already existed, and signs its other sessions out', async () => {
    const idp = fakeIdp()
    const w = await world()
    await w.setUp()
    const sam = await w.user('sam@acme.dev')
    expect((await sam.call('GET', '/api/me')).json.user).toBeTruthy()
    idp.next = { sub: 'u-sam', email: 'sam@acme.dev' }
    const r = await w.signIn('sam@acme.dev')
    expect(r.exchange!.status).toBe(200)
    expect(((await r.exchange!.json()) as { user: { id: string } }).user.id).toBe(sam.id)
    expect((await sam.call('GET', '/api/me')).json.user).toBeNull()
  })

  it('makes single sign-on the only way in once an owner has used it, and ends password sessions', async () => {
    const idp = fakeIdp()
    const w = await world()
    const { alex, ws } = w
    await w.setUp()
    const sam = await w.user('sam@acme.dev')
    const inv = await alex.call('POST', '/api/auth/organization/invite-member', { email: sam.email, role: 'member', organizationId: ws })
    await sam.call('POST', '/api/auth/organization/accept-invitation', { invitationId: inv.json.id })
    // Not until the owner has signed in with it once
    expect(await alex.call('PATCH', `/api/workspaces/${ws}/sso`, { ssoOnly: true })).toMatchObject({ status: 403, json: { code: 'sso-untested' } })
    idp.next = { sub: 'u-alex', email: 'alex@acme.dev' }
    const mine = await w.signIn('alex@acme.dev')
    const token = mine.exchange!.headers.get('set-auth-token')!
    const asAlex = (method: string, path: string, body?: unknown) =>
      w.fetch(`${API}${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    expect((await asAlex('PATCH', `/api/workspaces/${ws}/sso`, { ssoOnly: true })).status).toBe(200)
    // Sam's password session is over, and a password or a reset doesn't get back in
    expect((await sam.call('GET', '/api/me')).json.user).toBeNull()
    const pw = await w.fetch(`${API}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:5173' },
      body: JSON.stringify({ email: 'sam@acme.dev', password: 'password-1234' }),
    })
    expect(pw.status).toBe(403)
    expect(((await pw.json()) as { code?: string }).code).toMatch(/sso-required/i)
    const reset = await w.fetch(`${API}/api/auth/request-password-reset`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:5173' },
      body: JSON.stringify({ email: 'sam@acme.dev', redirectTo: '/' }),
    })
    expect(reset.status).toBe(403)
    // Alex's SSO session carries on, and SSO still works for Sam
    expect((await asAlex('GET', '/api/me')).status).toBe(200)
    idp.next = { sub: 'u-sam', email: 'sam@acme.dev' }
    expect((await w.signIn('sam@acme.dev')).exchange!.status).toBe(200)
    // Someone outside the domain signs in as before
    const eve = await w.user('eve@elsewhere.dev')
    expect((await eve.call('GET', '/api/me')).json.user).toBeTruthy()
  })

  it('goes with its domain, or its workspace', async () => {
    fakeIdp()
    const w = await world()
    await w.setUp()
    // An admin can't turn it off by removing the domain: that takes an owner's password
    expect(await w.alex.call('DELETE', `/api/workspaces/${w.ws}/domains/acme.dev`)).toMatchObject({ status: 400, json: { code: 'sso-uses-domain' } })
    expect((await w.alex.call('DELETE', `/api/workspaces/${w.ws}/sso`)).status).toBe(200)
    expect((await w.alex.call('DELETE', `/api/workspaces/${w.ws}/domains/acme.dev`)).status).toBe(200)
    expect(w.db.prepare(`select count(*) as n from ssoProvider`).get()).toEqual({ n: 0 })
    expect((await w.signIn('sam@acme.dev')).start.headers.get('location')).toContain('sso-error=none')
  })

  it('hands over only a session the provider made, never one signed in some other way in the same browser', async () => {
    fakeIdp()
    const w = await world()
    await w.setUp()
    await w.user('eve@evil.example', false)
    const verifier = randomBytes(32).toString('base64url')
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    const start = await w.fetch(`${API}/api/sso/start?email=x@acme.dev&challenge=${challenge}`, { redirect: 'manual' })
    const flow = /hatch_sso=([^;]+)/.exec(start.headers.getSetCookie().join('\n'))![1]!
    const pw = await w.fetch(`${API}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:5173' },
      body: JSON.stringify({ email: 'eve@evil.example', password: 'password-1234' }),
    })
    const session = pw.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .filter((c) => c!.includes('session_token'))
      .join('; ')
    expect(session).toBeTruthy()
    const done = await w.fetch(`${API}/api/sso/done?s=${flow}`, { headers: { cookie: `hatch_sso=${flow}; ${session}` }, redirect: 'manual' })
    expect(done.headers.get('location')).toContain('sso-error=failed')
    expect(w.db.prepare(`select count(*) as n from member m join user u on u.id = m.userId where u.email = 'eve@evil.example'`).get()).toEqual({ n: 0 })
    expect(w.db.prepare(`select emailVerified as v from user where email = 'eve@evil.example'`).get()).toEqual({ v: 0 })
  })

  it('takes an address back from an unconfirmed squat: the provider proves who owns it', async () => {
    const idp = fakeIdp()
    const w = await world({ confirmEmail: true })
    await w.setUp()
    const squat = await w.user('ceo@acme.dev', false)
    expect((await squat.call('GET', '/api/me')).json.user).toBeTruthy()
    idp.next = { sub: 'u-ceo', email: 'ceo@acme.dev' }
    const r = await w.signIn('ceo@acme.dev')
    expect(r.exchange!.status).toBe(200)
    // The squatter's session and password are gone
    expect((await squat.call('GET', '/api/me')).json.user).toBeNull()
    const pw = await w.fetch(`${API}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:5173' },
      body: JSON.stringify({ email: 'ceo@acme.dev', password: 'password-1234' }),
    })
    expect(pw.status).not.toBe(200)
  })

  it('covers only the provider’s own domain with “only single sign-on”', async () => {
    const idp = fakeIdp()
    const w = await world()
    const { alex, ws, txt } = w
    const added = await alex.call('POST', `/api/workspaces/${ws}/domains`, { domain: 'acme.io' })
    txt.set('_hatch.acme.io', [(added.json.domain as { record: { value: string } }).record.value])
    expect((await alex.call('POST', `/api/workspaces/${ws}/domains/acme.io/verify`)).status).toBe(200)
    await w.setUp()
    idp.next = { sub: 'u-alex', email: 'alex@acme.dev' }
    const token = (await w.signIn('alex@acme.dev')).exchange!.headers.get('set-auth-token')!
    expect(
      (
        await w.fetch(`${API}/api/workspaces/${ws}/sso`, {
          method: 'PATCH',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ ssoOnly: true }),
        })
      ).status,
    ).toBe(200)
    const kim = await w.user('kim@acme.io')
    expect((await kim.call('GET', '/api/me')).json.user).toBeTruthy()
  })

  it('keeps the working setup when a replacement is refused, and needs a password or a fresh sign-in for every change', async () => {
    fakeIdp()
    const w = await world()
    const { alex, ws } = w
    await w.setUp()
    // A certificate that isn't one is refused before anything changes
    const junk = await alex.call('PUT', `/api/workspaces/${ws}/sso`, {
      domain: 'acme.dev',
      protocol: 'saml',
      issuer: 'urn:x',
      entryPoint: 'https://idp.test/saml',
      cert: '-----BEGIN CERTIFICATE-----\nnope\n-----END CERTIFICATE-----',
    })
    expect(junk.status).toBe(400)
    // The provider library refusing the new setup puts the old one back
    w.db.prepare(`insert into workspace_settings (workspace_id, sso_only) values (?, 1) on conflict (workspace_id) do update set sso_only = 1`).run(ws)
    vi.spyOn(w.auth.api, 'registerSSOProvider').mockRejectedValueOnce(new Error('refused'))
    const bad = await alex.call('PUT', `/api/workspaces/${ws}/sso`, { domain: 'acme.dev', protocol: 'oidc', issuer: IDP, clientId: 'other', clientSecret: 'x' })
    expect(bad.json).toMatchObject({ code: 'sso-invalid' })
    expect((await alex.call('GET', `/api/workspaces/${ws}/sso`)).json).toMatchObject({ sso: { protocol: 'oidc', issuer: IDP, ssoOnly: true } })
    expect(JSON.parse(sealer(w.auth.options.secret, 'sso-config').open((w.db.prepare(`select oidcConfig from ssoProvider`).get() as { oidcConfig: string }).oidcConfig))).toMatchObject({
      clientId: 'hatch-client',
    })
    // Ten minutes on, the password counts no longer
    vi.useFakeTimers({ now: Date.now() + 11 * 60_000, toFake: ['Date'] })
    try {
      expect(await alex.call('PATCH', `/api/workspaces/${ws}/sso`, { ssoOnly: false })).toMatchObject({ status: 403, json: { code: 'confirm-password' } })
    } finally {
      vi.useRealTimers()
    }
  })

  it('signs someone the provider already knows in as their linked account, even under a new address', async () => {
    const idp = fakeIdp()
    const w = await world()
    await w.setUp()
    idp.next = { sub: 'u-sam', email: 'sam@acme.dev' }
    const first = (await (await w.signIn('sam@acme.dev')).exchange!.json()) as { user: { id: string } }
    await w.user('samuel@acme.dev')
    idp.next = { sub: 'u-sam', email: 'samuel@acme.dev' }
    const again = await w.signIn('samuel@acme.dev')
    expect(again.exchange!.status).toBe(200)
    expect(((await again.exchange!.json()) as { user: { id: string } }).user.id).toBe(first.user.id)
  })
})

describe('discovery fetch', () => {
  it('refuses a configuration whose token address is on a private network', async () => {
    const w = await world()
    for (const host of ['https://10.0.0.5', 'https://[::1]', 'https://intranet.corp', 'https://localhost']) {
      tokenHost = host
      try {
        const res = await w.setUp()
        expect(res.status, host).toBe(400)
        expect(res.json.code).toBe('discovery-failed')
      } finally {
        tokenHost = IDP
      }
    }
  })

  it('refuses a token or key address whose name resolves into a private network, or doesn’t resolve', async () => {
    const w = await world()
    hosts['tokens.idp.test'] = ['93.184.215.14', '10.0.0.7']
    for (const host of ['https://tokens.idp.test', 'https://nowhere.idp.test']) {
      tokenHost = host
      try {
        const res = await w.setUp()
        expect(res.status, host).toBe(400)
        expect(res.json.code).toBe('discovery-failed')
      } finally {
        tokenHost = IDP
      }
    }
    hosts['tokens.idp.test'] = ['93.184.215.14']
    tokenHost = 'https://tokens.idp.test'
    try {
      expect((await w.setUp()).status).toBe(200)
    } finally {
      tokenHost = IDP
    }
  })

  it('refuses a provider address written as a private or local IP', async () => {
    const { discoverPublic } = await import('./sso.ts')
    for (const url of ['https://127.0.0.1/.well-known/openid-configuration', 'https://10.0.0.5/x', 'https://[::1]/x', 'https://169.254.169.254/latest'])
      await expect(discoverPublic(url)).rejects.toThrow(/public/)
  })
})
