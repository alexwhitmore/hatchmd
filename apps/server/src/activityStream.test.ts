import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { activityCsv } from './activityStream.ts'
import { AUTH_STATE_HEADER } from './authState.ts'
import { migrate } from './auth.ts'
import { SEALED_FOR, sealer } from './sealed.ts'
import { createSyncStore } from './sync.ts'
import { API, testApp } from './testing.ts'
import { DeliveryError } from './webhooks.ts'
import type { Resolver } from './domains.ts'

const PASSWORD = 'password-1234'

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

async function world(o: { failWith?: Error } = {}) {
  const sent: { url: string; body: string; headers: Record<string, string> }[] = []
  const txt = new Map<string, string[]>()
  const resolver: Resolver = { txt: async (n) => txt.get(n) ?? [], cname: async () => [], addresses: async () => [] }
  const t = await testApp(
    ({ db, blobs }) => ({
      sync: createSyncStore(db, blobs),
      resolver,
      streamDeliver: async (url: string, body: string, headers: Record<string, string>) => {
        if (o.failWith) throw o.failWith
        sent.push({ url, body, headers })
      },
    }),
    { confirmEmail: true },
  )
  const raw = async (path: string, init: { method?: string; body?: unknown; token?: string; state?: string; from?: string; key?: string } = {}) => {
    const headers: Record<string, string> = { 'content-type': 'application/json', origin: 'http://localhost:5173' }
    if (init.key) headers['idempotency-key'] = init.key
    if (init.token) headers.authorization = `Bearer ${init.token}`
    if (init.state) headers[AUTH_STATE_HEADER] = init.state
    const res = await t.app.fetch(
      new Request(`${API}${path}`, { method: init.method ?? (init.body === undefined ? 'GET' : 'POST'), headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) }),
      init.from ? { incoming: { socket: { remoteAddress: init.from } } } : undefined,
    )
    const text = await res.text()
    let json: Record<string, unknown> | null = null
    try {
      json = JSON.parse(text) as Record<string, unknown>
    } catch {}
    return { status: res.status, json, text, headers: res.headers, token: res.headers.get('set-auth-token') ?? undefined, state: res.headers.get(AUTH_STATE_HEADER) ?? undefined }
  }
  const user = async (email: string) => {
    const up = await raw('/api/auth/sign-up/email', { body: { name: email.split('@')[0], email, password: PASSWORD } })
    t.verify(email)
    const token = up.token!
    const id = (t.db.prepare(`select id from user where email = ?`).get(email) as { id: string }).id
    const call = (method: string, path: string, body?: unknown) => raw(path, { method, body, token })
    return { id, email, token, call }
  }
  const alex = await user('alex@acme.dev')
  const ws = (await alex.call('POST', '/api/auth/organization/create', { name: 'Acme', slug: 'acme' })).json!.id as string
  const added = await alex.call('POST', `/api/workspaces/${ws}/domains`, { domain: 'acme.dev' })
  txt.set('_hatch.acme.dev', [(added.json!.domain as { record: { value: string } }).record.value])
  expect((await alex.call('POST', `/api/workspaces/${ws}/domains/acme.dev/verify`)).status).toBe(200)
  const join = async (email: string, role = 'member') => {
    const u = await user(email)
    const inv = await alex.call('POST', '/api/auth/organization/invite-member', { email, role, organizationId: ws })
    expect((await u.call('POST', '/api/auth/organization/accept-invitation', { invitationId: inv.json!.id })).status).toBe(200)
    return u
  }
  const confirm = async () => expect((await alex.call('POST', '/api/sessions/confirm', { password: PASSWORD })).status).toBe(200)
  const events = async (query = '', token = alex.token) =>
    (await raw(`/api/workspaces/${ws}/activity${query}`, { token })).json!.events as { id: number; at: number; action: string; detail: string; actor: { email: string } | null }[]
  return { ...t, sent, raw, user, alex, ws, join, confirm, events }
}

describe('workspace activity for admins', () => {
  it('records each member’s sign-in and wrong password, in every workspace they’re in', async () => {
    const w = await world()
    const kim = await w.join('kim@acme.dev')
    expect((await w.raw('/api/auth/sign-in/email', { body: { email: 'kim@acme.dev', password: PASSWORD }, from: '203.0.113.9' })).status).toBe(200)
    expect((await w.raw('/api/auth/sign-in/email', { body: { email: 'kim@acme.dev', password: 'wrong-password' } })).status).toBe(401)
    // An address with no account is nobody's event
    await w.raw('/api/auth/sign-in/email', { body: { email: 'ghost@acme.dev', password: 'wrong-password' } })
    const signins = await w.events('?kind=signins')
    expect(signins.map((e) => [e.action, e.actor?.email, e.detail])).toEqual([
      ['workspace.signin.fail', kim.email, 'password'],
      ['workspace.signin', kim.email, 'password from 203.0.113.9'],
    ])
    // Someone in no workspace leaves nothing behind, and a member outside the workspace's domains keeps where they sign in to themselves
    await w.user('solo@else.dev')
    await w.raw('/api/auth/sign-in/email', { body: { email: 'solo@else.dev', password: PASSWORD } })
    await w.join('guest@else.dev')
    await w.raw('/api/auth/sign-in/email', { body: { email: 'guest@else.dev', password: PASSWORD } })
    expect(w.db.prepare(`select count(*) as n from audit_event where action like 'workspace.signin%'`).get()).toEqual({ n: 2 })
    // Deleting the account takes its sign-ins with it
    await kim.call('POST', '/api/auth/delete-user', { password: PASSWORD })
    expect(w.db.prepare(`select count(*) as n from audit_event where action like 'workspace.signin%'`).get()).toEqual({ n: 0 })
  })

  it('counts a two-step sign-in once the code is in, not at the password', async () => {
    const w = await world()
    const on = await w.alex.call('POST', '/api/auth/two-factor/enable', { password: PASSWORD })
    const uri = String(on.json?.totpURI)
    const verified = await w.alex.call('POST', '/api/auth/two-factor/verify-totp', { code: totp(uri) })
    expect(verified.status).toBe(200)
    // Turning it on starts a fresh session, and isn't a sign-in
    const token = verified.token!
    expect(await w.events('?kind=signins', token)).toEqual([])
    const first = await w.raw('/api/auth/sign-in/email', { body: { email: 'alex@acme.dev', password: PASSWORD } })
    expect(first.json).toMatchObject({ twoFactorRedirect: true })
    expect(await w.events('?kind=signins', token)).toEqual([])
    expect((await w.raw('/api/auth/two-factor/verify-totp', { body: { code: totp(uri) }, state: first.state })).status).toBe(200)
    expect((await w.events('?kind=signins', token)).map((e) => e.detail)).toEqual(['password and two-step code'])
  })

  it('filters by kind, by who did it and by time, and only for owners and admins', async () => {
    const w = await world()
    const kim = await w.join('kim@acme.dev')
    await w.alex.call('PATCH', `/api/workspaces/${w.ws}`, { activityDays: 90 })
    const all = await w.events()
    expect(all.map((e) => e.action)).toEqual(expect.arrayContaining(['workspace.create', 'workspace.invite', 'workspace.member.add', 'workspace.settings']))
    expect((await w.events('?kind=people')).every((e) => e.action.startsWith('workspace.member.') || e.action.startsWith('workspace.invite'))).toBe(true)
    expect((await w.events('?kind=settings')).map((e) => e.action)).toEqual(['workspace.settings', 'workspace.domain.verify', 'workspace.domain.add', 'workspace.create'])
    expect((await w.events(`?actor=${encodeURIComponent('ALEX@acme.dev')}`)).every((e) => e.actor?.email === 'alex@acme.dev')).toBe(true)
    const newest = all[0]!
    expect(await w.events(`?since=${newest.at + 1}`)).toEqual([])
    expect((await w.events(`?until=${newest.at}`)).length).toBe(all.length)
    expect((await w.alex.call('GET', `/api/workspaces/${w.ws}/activity?kind=nope`)).status).toBe(400)
    expect((await kim.call('GET', `/api/workspaces/${w.ws}/activity`)).status).toBe(403)
  })

  it('downloads the activity as CSV or JSON, with the same filters', async () => {
    const w = await world()
    const kim = await w.join('kim@acme.dev')
    const csv = await w.alex.call('GET', `/api/workspaces/${w.ws}/activity/export?format=csv&kind=people`)
    expect(csv.status).toBe(200)
    expect(csv.headers.get('content-type')).toMatch(/^text\/csv/)
    expect(csv.headers.get('content-disposition')).toMatch(/attachment; filename="hatch-activity-\d{4}-\d{2}-\d{2}\.csv"/)
    const lines = csv.text.trim().split('\r\n')
    expect(lines[0]).toBe('id,time,action,actor_email,actor_name,detail')
    expect(lines.slice(1).every((l) => /,workspace\.(member|invite)/.test(l))).toBe(true)
    const json = await w.alex.call('GET', `/api/workspaces/${w.ws}/activity/export?format=json`)
    expect(json.json).toMatchObject({ workspace: { id: w.ws, name: 'Acme' } })
    expect((json.json!.events as { at: string }[])[0]!.at).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect((await kim.call('GET', `/api/workspaces/${w.ws}/activity/export?format=csv`)).status).toBe(403)
    // Each download is in the activity too
    expect((await w.events('?kind=settings'))[0]).toMatchObject({ action: 'workspace.activity.export', detail: expect.stringMatching(/events as JSON$/) })
  })

  it('keeps spreadsheet formulas in an export from running', () => {
    const csv = activityCsv([{ id: 1, at: 0, actor: { id: 'u', email: 'a@b.c', name: '=HYPERLINK("x")' }, action: 'workspace.settings', detail: '+1, "two"\nthree' }])
    expect(csv.split('\r\n')[1]).toBe(`1,1970-01-01T00:00:00.000Z,workspace.settings,a@b.c,"'=HYPERLINK(""x"")","'+1, ""two""\nthree"`)
  })
})

describe('streaming activity to a SIEM', () => {
  it('takes an owner who just entered their password, and shows the secret once', async () => {
    const w = await world()
    const kim = await w.join('kim@acme.dev', 'admin')
    const url = 'https://siem.example.com/hatch'
    expect((await w.alex.call('PUT', `/api/workspaces/${w.ws}/stream`, { url })).json).toMatchObject({ code: 'confirm-password' })
    expect((await kim.call('PUT', `/api/workspaces/${w.ws}/stream`, { url })).status).toBe(403)
    await w.confirm()
    expect((await w.alex.call('PUT', `/api/workspaces/${w.ws}/stream`, { url: 'http://10.0.0.1/x' })).status).toBe(400)
    const set = await w.alex.call('PUT', `/api/workspaces/${w.ws}/stream`, { url })
    expect(set.status).toBe(200)
    const secret = set.json!.secret as string
    expect(secret).toMatch(/^whsec_/)
    // A new address keeps the secret, and doesn't show it again
    const moved = await w.alex.call('PUT', `/api/workspaces/${w.ws}/stream`, { url: 'https://siem.example.com/v2' })
    expect(moved.json!.secret).toBeUndefined()
    // Admins see where it goes, never the secret
    const seen = await kim.call('GET', `/api/workspaces/${w.ws}/stream`)
    expect(seen.json).toMatchObject({ stream: { url: 'https://siem.example.com/…', lastSentAt: null, lastError: null, paused: false } })
    expect((await w.alex.call('GET', `/api/workspaces/${w.ws}/stream`)).json).toMatchObject({ stream: { url: 'https://siem.example.com/v2' } })
    // The answer holds the secret, so it's never replayed
    const replay = await w.raw(`/api/workspaces/${w.ws}/stream`, { method: 'PUT', body: { url }, token: w.alex.token, key: 'k1' })
    expect(replay.status).toBe(400)
    expect(seen.text).not.toContain(secret)
    expect((await w.events('?kind=settings')).map((e) => [e.action, e.detail])).toContainEqual(['workspace.stream.set', 'siem.example.com'])
  })

  it('sends each new event, signed, and stops when it’s removed or the workspace is deleted', async () => {
    const w = await world()
    await w.confirm()
    const secret = (await w.alex.call('PUT', `/api/workspaces/${w.ws}/stream`, { url: 'https://siem.example.com/hatch' })).json!.secret as string
    await w.queue.work()
    w.sent.length = 0
    await w.join('kim@acme.dev')
    await w.queue.work()
    const bodies = w.sent.map((s) => JSON.parse(s.body) as { type: string; action: string; workspace: { id: string; name: string }; detail: string })
    expect(bodies.map((b) => b.action)).toEqual(['workspace.invite', 'workspace.member.add'])
    expect(bodies[0]).toMatchObject({ type: 'workspace.activity', workspace: { id: w.ws, name: 'Acme' } })
    const first = w.sent[0]!
    const at = first.headers['x-hatch-timestamp']!
    expect(first.headers['x-hatch-signature']).toBe(`sha256=${createHmac('sha256', secret).update(`${at}.${first.body}`).digest('hex')}`)
    // Kept sealed at rest, bound to its workspace
    const stored = (w.db.prepare('select secret from activity_stream where workspace_id = ?').get(w.ws) as { secret: string }).secret
    expect(stored).toMatch(/^sealed:v1:/)
    expect(stored).not.toContain(secret.slice(6))
    expect((await w.alex.call('GET', `/api/workspaces/${w.ws}/stream`)).json).toMatchObject({ stream: { lastSentAt: expect.any(Number), lastError: null } })
    // A new address: the old one hears about it first
    w.sent.length = 0
    await w.alex.call('PUT', `/api/workspaces/${w.ws}/stream`, { url: 'https://other.example.com/in' })
    expect(w.sent.map((s) => [s.url, (JSON.parse(s.body) as { action: string }).action])).toEqual([['https://siem.example.com/hatch', 'workspace.stream.set']])
    await w.queue.work()
    // Off: the address hears it's being cut off, then nothing more goes out
    w.sent.length = 0
    expect((await w.alex.call('DELETE', `/api/workspaces/${w.ws}/stream`)).status).toBe(200)
    expect(w.sent.map((s) => [s.url, (JSON.parse(s.body) as { action: string }).action])).toEqual([['https://other.example.com/in', 'workspace.stream.remove']])
    await w.queue.work()
    w.sent.length = 0
    await w.join('lee@acme.dev')
    await w.queue.work()
    expect(w.sent).toEqual([])
    // A deleted workspace takes its address with it
    await w.alex.call('PUT', `/api/workspaces/${w.ws}/stream`, { url: 'https://siem.example.com/hatch' })
    await w.alex.call('POST', '/api/auth/organization/delete', { organizationId: w.ws })
    expect(w.db.prepare(`select count(*) as n from activity_stream`).get()).toEqual({ n: 0 })
  })

  it('keeps the secret sealed, seals old plain rows, and gets past one that no longer opens', async () => {
    const w = await world()
    await w.confirm()
    const url = 'https://siem.example.com/hatch'
    const secret = (await w.alex.call('PUT', `/api/workspaces/${w.ws}/stream`, { url })).json!.secret as string
    await w.queue.work()
    const row = () => (w.db.prepare('select secret from activity_stream where workspace_id = ?').get(w.ws) as { secret: string }).secret
    const put = (v: string) => w.db.prepare('update activity_stream set secret = ? where workspace_id = ?').run(v, w.ws)
    // A row from before sealing still signs, and is sealed at the next start
    put(secret)
    await migrate(w.auth)
    expect(row()).toMatch(/^sealed:v1:/)
    w.sent.length = 0
    await w.join('kim@acme.dev')
    await w.queue.work()
    const at = w.sent[0]!.headers['x-hatch-timestamp']!
    expect(w.sent[0]!.headers['x-hatch-signature']).toBe(`sha256=${createHmac('sha256', secret).update(`${at}.${w.sent[0]!.body}`).digest('hex')}`)
    // Under another auth secret it won't open: events still record, nothing goes out unsigned,
    // the owner is told why, and setting the address again makes a new secret
    put(sealer('another-auth-secret', SEALED_FOR.stream).seal(secret, w.ws))
    w.sent.length = 0
    await w.join('lee@acme.dev')
    await w.queue.work()
    expect(w.sent).toEqual([])
    expect((await w.events()).map((e) => e.action)).toContain('workspace.member.add')
    expect(String(((await w.alex.call('GET', `/api/workspaces/${w.ws}/stream`)).json!.stream as { lastError: string }).lastError)).toContain('can’t be read')
    const again = await w.alex.call('PUT', `/api/workspaces/${w.ws}/stream`, { url })
    expect(again.json!.secret).toMatch(/^whsec_/)
    expect(again.json!.secret).not.toBe(secret)
    // And a broken one can always be removed
    put('sealed:v1:damaged')
    expect((await w.alex.call('DELETE', `/api/workspaces/${w.ws}/stream`)).status).toBe(200)
    expect(w.db.prepare('select count(*) as n from activity_stream').get()).toEqual({ n: 0 })
  })

  it('shows why a delivery failed, and a test send says so at once', async () => {
    const w = await world({ failWith: new DeliveryError('the address answered 410', true) })
    await w.confirm()
    await w.alex.call('PUT', `/api/workspaces/${w.ws}/stream`, { url: 'https://siem.example.com/hatch' })
    await w.queue.work()
    expect((await w.alex.call('GET', `/api/workspaces/${w.ws}/stream`)).json).toMatchObject({ stream: { lastError: 'the address answered 410' } })
    const test = await w.alex.call('POST', `/api/workspaces/${w.ws}/stream/test`)
    expect(test).toMatchObject({ status: 400, json: { code: 'delivery-failed' } })
    expect(String(test.json!.message)).toContain('410')
  })

  it('pauses after many dropped events in a row, so a dead address can’t hold the job queue', async () => {
    const w = await world({ failWith: new DeliveryError('the address answered 410', true) })
    await w.confirm()
    await w.alex.call('PUT', `/api/workspaces/${w.ws}/stream`, { url: 'https://siem.example.com/hatch' })
    for (let i = 0; i < 12; i++) await w.alex.call('PATCH', `/api/workspaces/${w.ws}`, { activityDays: i % 2 ? 90 : 120 })
    await w.queue.work()
    expect((await w.alex.call('GET', `/api/workspaces/${w.ws}/stream`)).json).toMatchObject({ stream: { paused: true } })
    // Paused: nothing more is queued
    await w.alex.call('PATCH', `/api/workspaces/${w.ws}`, { activityDays: 200 })
    expect(await w.queue.work()).toBe(0)
  })

  it('shows a failure as soon as a try fails, before the retries run out', async () => {
    const w = await world({ failWith: new DeliveryError('the address answered 503') })
    await w.confirm()
    await w.alex.call('PUT', `/api/workspaces/${w.ws}/stream`, { url: 'https://siem.example.com/hatch' })
    await w.queue.work()
    expect((await w.alex.call('GET', `/api/workspaces/${w.ws}/stream`)).json).toMatchObject({ stream: { lastError: 'the address answered 503', paused: false } })
  })
})
