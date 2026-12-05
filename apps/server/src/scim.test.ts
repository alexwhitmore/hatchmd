import { describe, expect, it } from 'vitest'
import { createAccountClient } from '@hatch/account'
import type { Resolver } from './domains.ts'
import { scimDeactivated } from './scim.ts'
import { createSyncStore } from './sync.ts'
import { API, testApp } from './testing.ts'

const USER = 'urn:ietf:params:scim:schemas:core:2.0:User'
const PATCH = 'urn:ietf:params:scim:api:messages:2.0:PatchOp'

async function world(o: { confirmEmail?: boolean; originCheck?: boolean } = {}) {
  const txt = new Map<string, string[]>()
  const resolver: Resolver = { txt: async (n) => txt.get(n) ?? [], cname: async () => [], addresses: async () => [] }
  const t = await testApp(({ db, blobs }) => ({ sync: createSyncStore(db, blobs), resolver }), { origin: 'http://localhost:5173', confirmEmail: o.confirmEmail ?? true, originCheck: o.originCheck })
  const user = async (email: string, verified = true) => {
    let token: string | null = null
    const client = createAccountClient({ baseUrl: API, fetch: t.fetch, tokens: { get: () => token, set: (v) => void (token = v) } })
    await client.signUpEmail('', email, 'password-1234')
    if (verified) t.verify(email)
    const id = (t.db.prepare(`select id from user where email = ?`).get(email) as { id: string }).id
    const call = async (method: string, path: string, body?: unknown, extra: Record<string, string> = {}) => {
      const res = await t.fetch(`${API}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...extra },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      return { status: res.status, json: (await res.json().catch(() => null)) as Record<string, unknown> }
    }
    return { id, call, email }
  }
  const alex = await user('alex@acme.dev')
  const ws = (await alex.call('POST', '/api/auth/organization/create', { name: 'Acme', slug: 'acme' })).json.id as string
  const added = await alex.call('POST', `/api/workspaces/${ws}/domains`, { domain: 'acme.dev' })
  txt.set('_hatch.acme.dev', [(added.json.domain as { record: { value: string } }).record.value])
  expect((await alex.call('POST', `/api/workspaces/${ws}/domains/acme.dev/verify`)).status).toBe(200)
  const turnOn = async () => {
    expect((await alex.call('POST', '/api/sessions/confirm', { password: 'password-1234' })).status).toBe(200)
    const r = await alex.call('POST', `/api/workspaces/${ws}/scim`)
    expect(r.status).toBe(200)
    return r.json.token as string
  }
  /** The directory calling in */
  const scim = async (token: string, method: string, path: string, body?: unknown) => {
    const res = await t.fetch(`${API}/api/auth/scim/v2${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/scim+json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: res.status, json: (await res.json().catch(() => null)) as Record<string, unknown> }
  }
  const person = (email: string, active = true) => ({
    schemas: [USER],
    userName: email,
    externalId: `ext-${email}`,
    name: { givenName: 'Sam', familyName: 'Lee' },
    emails: [{ value: email, primary: true, type: 'work' }],
    active,
  })
  const member = (userId: string) => (t.db.prepare(`select role from member where organizationId = ? and userId = ?`).get(ws, userId) as { role: string } | undefined)?.role ?? null
  return { ...t, txt, user, alex, ws, turnOn, scim, person, member }
}

describe('user provisioning (SCIM)', () => {
  it('gives an owner who just entered their password one token, shown once, for a verified domain', async () => {
    const w = await world()
    const { alex, ws } = w
    expect(await alex.call('POST', `/api/workspaces/${ws}/scim`)).toMatchObject({ status: 403, json: { code: 'confirm-password' } })
    const token = await w.turnOn()
    expect(token).toMatch(/^hscim_/)
    const got = await alex.call('GET', `/api/workspaces/${ws}/scim`)
    expect(got.json).toMatchObject({ scim: { lastUsedAt: null }, baseUrl: `${API}/api/auth/scim/v2` })
    expect(JSON.stringify(got.json)).not.toContain(token)
    expect(JSON.stringify(w.db.prepare(`select * from scim_token`).all())).not.toContain(token)
    // A new token replaces the old one
    const next = (await alex.call('POST', `/api/workspaces/${ws}/scim`)).json.token as string
    expect((await w.scim(token, 'GET', '/Users')).status).toBe(401)
    expect((await w.scim(next, 'GET', '/Users')).status).toBe(200)
    // Members can't see or change it
    const kim = await w.user('kim@acme.dev')
    const inv = await alex.call('POST', '/api/auth/organization/invite-member', { email: kim.email, role: 'member', organizationId: ws })
    await kim.call('POST', '/api/auth/organization/accept-invitation', { invitationId: inv.json.id })
    expect((await kim.call('GET', `/api/workspaces/${ws}/scim`)).status).toBe(403)
    expect((await kim.call('POST', `/api/workspaces/${ws}/scim`)).status).toBe(403)
  })

  it('refuses without a valid token, and a token works only for its own workspace', async () => {
    const w = await world()
    expect((await w.scim('nope', 'GET', '/Users')).status).toBe(401)
    expect((await w.scim('hscim_wrong', 'GET', '/Users')).status).toBe(401)
    // A Hatch session token is not a directory token
    const session = w.db.prepare(`select token from session limit 1`).get() as { token: string }
    expect((await w.scim(session.token, 'GET', '/Users')).status).toBe(401)
  })

  it('adds the directory’s people to the workspace, and takes them out when they’re deactivated', async () => {
    const w = await world()
    const token = await w.turnOn()
    const made = await w.scim(token, 'POST', '/Users', w.person('sam@acme.dev'))
    expect(made.status).toBe(201)
    const sam = w.db.prepare(`select id, emailVerified from user where email = 'sam@acme.dev'`).get() as { id: string; emailVerified: number }
    expect(sam.emailVerified).toBe(1)
    expect(w.member(sam.id)).toBe('member')
    const listed = await w.scim(token, 'GET', `/Users?filter=${encodeURIComponent('userName eq "sam@acme.dev"')}`)
    expect(listed.json.totalResults).toBe(1)
    // The activity log says so
    expect(JSON.stringify(w.db.prepare(`select * from audit_event`).all())).toContain('sam@acme.dev')
    // Deactivated: out of the workspace, signed out everywhere
    w.db.prepare(`insert into session (id, token, userId, expiresAt, createdAt, updatedAt) values ('s-sam', 't-sam', ?, ?, ?, ?)`).run(sam.id, Date.now() + 1e9, Date.now(), Date.now())
    const off = await w.scim(token, 'PATCH', `/Users/${made.json.id as string}`, { schemas: [PATCH], Operations: [{ op: 'replace', value: { active: false } }] })
    expect(off.status).toBe(200)
    expect(w.member(sam.id)).toBeNull()
    expect(w.db.prepare(`select count(*) as n from session where userId = ?`).get(sam.id)).toEqual({ n: 0 })
    // Back again
    await w.scim(token, 'PATCH', `/Users/${made.json.id as string}`, { schemas: [PATCH], Operations: [{ op: 'replace', value: { active: true } }] })
    expect(w.member(sam.id)).toBe('member')
    // Deleted from the directory: out again
    expect((await w.scim(token, 'DELETE', `/Users/${made.json.id as string}`)).status).toBe(204)
    expect(w.member(sam.id)).toBeNull()
  })

  it('only provisions addresses in the workspace’s verified domains', async () => {
    const w = await world()
    const token = await w.turnOn()
    const out = await w.scim(token, 'POST', '/Users', w.person('victim@gmail.com'))
    expect(out.status).toBeGreaterThanOrEqual(400)
    expect(out.status).toBeLessThan(500)
    expect(w.db.prepare(`select count(*) as n from user where email = 'victim@gmail.com'`).get()).toEqual({ n: 0 })
  })

  it('never removes an owner, and links an account that already existed', async () => {
    const w = await world()
    const token = await w.turnOn()
    const me = await w.scim(token, 'POST', '/Users', w.person('alex@acme.dev'))
    expect(me.status).toBe(201)
    expect(w.db.prepare(`select count(*) as n from user where email = 'alex@acme.dev'`).get()).toEqual({ n: 1 })
    await w.scim(token, 'PATCH', `/Users/${me.json.id as string}`, { schemas: [PATCH], Operations: [{ op: 'replace', value: { active: false } }] })
    expect(w.member(w.alex.id)).toBe('owner')
  })

  it('takes back an unconfirmed squat on an address in the domain', async () => {
    const w = await world({ confirmEmail: true })
    const token = await w.turnOn()
    const squat = await w.user('ceo@acme.dev', false)
    expect((await squat.call('GET', '/api/me')).json.user).toBeTruthy()
    expect((await w.scim(token, 'POST', '/Users', w.person('ceo@acme.dev'))).status).toBe(201)
    expect((await squat.call('GET', '/api/me')).json.user).toBeNull()
    expect(w.db.prepare(`select count(*) as n from account where userId = ? and providerId = 'credential'`).get(squat.id)).toEqual({ n: 0 })
  })

  it('leaves an unconfirmed account it can’t take back unconfirmed, without mail or single sign-on', async () => {
    const w = await world({ confirmEmail: false })
    const token = await w.turnOn()
    const squat = await w.user('cfo@acme.dev', false)
    expect((await w.scim(token, 'POST', '/Users', w.person('cfo@acme.dev'))).status).toBe(201)
    // Nobody could get back in if it were taken back, so it stays, but the directory doesn't vouch for whoever made it
    expect((await squat.call('GET', '/api/me')).json.user).toBeTruthy()
    expect(w.db.prepare(`select emailVerified as v from user where id = ?`).get(squat.id)).toEqual({ v: 0 })
    // An account the directory makes itself is confirmed
    expect((await w.scim(token, 'POST', '/Users', w.person('new@acme.dev'))).status).toBe(201)
    expect(w.db.prepare(`select emailVerified as v from user where email = 'new@acme.dev'`).get()).toEqual({ v: 1 })
  })

  it('stops when turned off, and goes with its workspace', async () => {
    const w = await world()
    const token = await w.turnOn()
    expect((await w.alex.call('DELETE', `/api/workspaces/${w.ws}/scim`)).status).toBe(200)
    expect((await w.scim(token, 'GET', '/Users')).status).toBe(401)
    const again = await w.turnOn()
    expect((await w.alex.call('POST', '/api/auth/organization/delete', { organizationId: w.ws })).status).toBe(200)
    expect((await w.scim(again, 'GET', '/Users')).status).toBe(401)
  })

  it('takes the directory’s calls, which come from a server with no Origin, with the origin check on', async () => {
    const w = await world({ originCheck: true })
    const token = await w.turnOn()
    expect((await w.scim(token, 'POST', '/Users', w.person('sam@acme.dev'))).status).toBe(201)
  })

  it('refuses to move an account it made to an address outside the domain', async () => {
    const w = await world()
    const token = await w.turnOn()
    const made = await w.scim(token, 'POST', '/Users', w.person('x@acme.dev'))
    const id = made.json.id as string
    const put = await w.scim(token, 'PUT', `/Users/${id}`, w.person('bob@other.example'))
    expect(put.status).toBeGreaterThanOrEqual(400)
    const patch = await w.scim(token, 'PATCH', `/Users/${id}`, { schemas: [PATCH], Operations: [{ op: 'replace', path: 'emails[type eq "work"].value', value: 'carol@other.example' }] })
    expect(patch.status).toBeGreaterThanOrEqual(400)
    expect(w.db.prepare(`select email from user where email like '%other.example'`).all()).toEqual([])
    expect(w.db.prepare(`select count(*) as n from user where email = 'x@acme.dev' and emailVerified = 1`).get()).toEqual({ n: 1 })
    // Inside the domain is fine
    expect((await w.scim(token, 'PUT', `/Users/${id}`, w.person('x2@acme.dev'))).status).toBe(200)
  })

  it('stores members as Better Auth does, and clears the directory’s records when turned off', async () => {
    const w = await world()
    const token = await w.turnOn()
    await w.scim(token, 'POST', '/Users', w.person('sam@acme.dev'))
    const at = w.db.prepare(`select m.createdAt as at from member m join user u on u.id = m.userId where u.email = 'sam@acme.dev'`).get() as { at: unknown }
    expect(typeof at.at).toBe('string')
    expect(w.db.prepare(`select count(*) as n from scimUser`).get()).toEqual({ n: 1 })
    await w.alex.call('DELETE', `/api/workspaces/${w.ws}/scim`)
    expect(w.db.prepare(`select count(*) as n from scimUser`).get()).toEqual({ n: 0 })
    // People it added stay
    expect(w.db.prepare(`select count(*) as n from member m join user u on u.id = m.userId where u.email = 'sam@acme.dev'`).get()).toEqual({ n: 1 })
  })

  it('never replays the token for an Idempotency-Key', async () => {
    const w = await world()
    await w.alex.call('POST', '/api/sessions/confirm', { password: 'password-1234' })
    const r = await w.alex.call('POST', `/api/workspaces/${w.ws}/scim`, undefined, { 'idempotency-key': 'abcdefgh12' })
    expect(r.status).toBe(400)
    expect(w.db.prepare(`select count(*) as n from scim_token`).get()).toEqual({ n: 0 })
  })

  it('needs a verified domain before it can be turned on', async () => {
    const w = await world()
    await w.alex.call('DELETE', `/api/workspaces/${w.ws}/domains/acme.dev`)
    await w.alex.call('POST', '/api/sessions/confirm', { password: 'password-1234' })
    expect(await w.alex.call('POST', `/api/workspaces/${w.ws}/scim`)).toMatchObject({ status: 400, json: { code: 'domain-not-verified' } })
  })

  it('still takes people out after the workspace dropped their domain', async () => {
    const w = await world()
    const { alex, ws, txt } = w
    const added = await alex.call('POST', `/api/workspaces/${ws}/domains`, { domain: 'beta.dev' })
    txt.set('_hatch.beta.dev', [(added.json.domain as { record: { value: string } }).record.value])
    await alex.call('POST', `/api/workspaces/${ws}/domains/beta.dev/verify`)
    const token = await w.turnOn()
    const bea = await w.scim(token, 'POST', '/Users', w.person('bea@beta.dev'))
    const id = (w.db.prepare(`select id from user where email = 'bea@beta.dev'`).get() as { id: string }).id
    expect((await alex.call('DELETE', `/api/workspaces/${ws}/domains/beta.dev`)).status).toBe(200)
    expect((await w.scim(token, 'PATCH', `/Users/${bea.json.id as string}`, { schemas: [PATCH], Operations: [{ op: 'replace', value: { active: false } }] })).status).toBe(200)
    expect(w.member(id)).toBeNull()
  })

  it('doesn’t treat a rename as a squat, and remembers deletions for single sign-on', async () => {
    const w = await world({ confirmEmail: true })
    const token = await w.turnOn()
    const sam = await w.user('sam@acme.dev')
    const made = await w.scim(token, 'POST', '/Users', w.person('sam@acme.dev'))
    expect(w.db.prepare(`select count(*) as n from account where userId = ? and providerId = 'credential'`).get(sam.id)).toEqual({ n: 1 })
    expect((await w.scim(token, 'PUT', `/Users/${made.json.id as string}`, w.person('samuel@acme.dev'))).status).toBe(200)
    expect(w.db.prepare(`select count(*) as n from account where userId = ? and providerId = 'credential'`).get(sam.id)).toEqual({ n: 1 })
    expect(w.db.prepare(`select emailVerified as v from user where id = ?`).get(sam.id)).toEqual({ v: 1 })
    expect(scimDeactivated(w.db, w.ws, sam.id)).toBe(false)
    await w.scim(token, 'DELETE', `/Users/${made.json.id as string}`)
    expect(scimDeactivated(w.db, w.ws, sam.id)).toBe(true)
  })

  it('won’t let an admin turn it off by removing the last verified domain', async () => {
    const w = await world()
    await w.turnOn()
    expect(await w.alex.call('DELETE', `/api/workspaces/${w.ws}/domains/acme.dev`)).toMatchObject({ status: 400, json: { code: 'scim-uses-domain' } })
  })

  it('makes the people in its "Hatch admins" group admins, and only takes back the admin role it gave', async () => {
    const w = await world()
    const token = await w.turnOn()
    const GROUP = 'urn:ietf:params:scim:schemas:core:2.0:Group'
    const sam = await w.scim(token, 'POST', '/Users', w.person('sam@acme.dev'))
    const kim = await w.scim(token, 'POST', '/Users', w.person('kim@acme.dev'))
    const id = (email: string) => (w.db.prepare(`select id from user where email = ?`).get(email) as { id: string }).id
    // Another group grants nothing
    const eng = await w.scim(token, 'POST', '/Groups', { schemas: [GROUP], displayName: 'Engineering', members: [{ value: sam.json.id }] })
    expect(eng.status).toBe(201)
    expect(w.member(id('sam@acme.dev'))).toBe('member')
    // The admins group, in any case
    const admins = await w.scim(token, 'POST', '/Groups', { schemas: [GROUP], displayName: 'hatch Admins', members: [{ value: sam.json.id }, { value: kim.json.id }] })
    expect(admins.status).toBe(201)
    expect(w.member(id('sam@acme.dev'))).toBe('admin')
    expect(w.member(id('kim@acme.dev'))).toBe('admin')
    expect(JSON.stringify(w.db.prepare(`select * from audit_event where action = 'workspace.member.role'`).all())).toContain('sam@acme.dev')
    // An owner makes Lee an admin by hand: the directory leaves that alone
    const lee = await w.scim(token, 'POST', '/Users', w.person('lee@acme.dev'))
    w.db.prepare(`update member set role = 'admin' where organizationId = ? and userId = ?`).run(w.ws, id('lee@acme.dev'))
    // Sam leaves the group: a member again. Lee, never in it, stays admin
    const patch = await w.scim(token, 'PATCH', `/Groups/${admins.json.id as string}`, { schemas: [PATCH], Operations: [{ op: 'remove', path: `members[value eq "${sam.json.id as string}"]` }] })
    expect(patch.status).toBeLessThan(300)
    expect(w.member(id('sam@acme.dev'))).toBe('member')
    expect(w.member(id('kim@acme.dev'))).toBe('admin')
    await w.scim(token, 'PATCH', `/Users/${lee.json.id as string}`, { schemas: [PATCH], Operations: [{ op: 'replace', value: { displayName: 'Lee' } }] })
    expect(w.member(id('lee@acme.dev'))).toBe('admin')
    // The group goes: the admins it made are members
    expect((await w.scim(token, 'DELETE', `/Groups/${admins.json.id as string}`)).status).toBe(204)
    expect(w.member(id('kim@acme.dev'))).toBe('member')
    // The owner is never changed by it
    const me = await w.scim(token, 'POST', '/Users', w.person('alex@acme.dev'))
    await w.scim(token, 'POST', '/Groups', { schemas: [GROUP], displayName: 'Hatch admins', members: [{ value: me.json.id }] })
    expect(w.member(w.alex.id)).toBe('owner')
  })

  it('leaves a role an owner set by hand, and keeps what the group made across a turn-off', async () => {
    const w = await world()
    let token = await w.turnOn()
    const GROUP = 'urn:ietf:params:scim:schemas:core:2.0:Group'
    const id = (email: string) => (w.db.prepare(`select id from user where email = ?`).get(email) as { id: string }).id
    const sam = await w.scim(token, 'POST', '/Users', w.person('sam@acme.dev'))
    const bo = await w.scim(token, 'POST', '/Users', w.person('bo@acme.dev'))
    const admins = await w.scim(token, 'POST', '/Groups', { schemas: [GROUP], displayName: 'Hatch admins', members: [{ value: sam.json.id }, { value: bo.json.id }] })
    expect(w.member(id('sam@acme.dev'))).toBe('admin')
    // The owner makes Sam a member by hand: the next directory call doesn't undo it
    const set = await w.alex.call('POST', '/api/auth/organization/update-member-role', {
      memberId: (w.db.prepare(`select id from member where organizationId = ? and userId = ?`).get(w.ws, id('sam@acme.dev')) as { id: string }).id,
      role: 'member',
      organizationId: w.ws,
    })
    expect(set.status).toBe(200)
    await w.scim(token, 'PATCH', `/Users/${sam.json.id as string}`, { schemas: [PATCH], Operations: [{ op: 'replace', value: { displayName: 'Sam' } }] })
    expect(w.member(id('sam@acme.dev'))).toBe('member')
    // The log says which changes the directory made
    expect(JSON.stringify(w.db.prepare(`select detail from audit_event where action = 'workspace.member.role'`).all())).toContain('by the directory')
    // Turned off and on again: Bo is still the group's admin, so leaving it still makes Bo a member
    expect((await w.alex.call('DELETE', `/api/workspaces/${w.ws}/scim`)).status).toBe(200)
    expect(w.member(id('bo@acme.dev'))).toBe('admin')
    token = await w.turnOn()
    const again = await w.scim(token, 'POST', '/Users', w.person('bo@acme.dev'))
    expect(again.status).toBeLessThan(300)
    expect(w.member(id('bo@acme.dev'))).toBe('member')
    expect(admins.status).toBe(201)
  })
})
