import { describe, expect, it } from 'vitest'
import { createAccountClient } from '@hatch/account'
import { httpSyncAccount } from '../../../packages/sync/src/index.ts'
import type { Resolver } from './domains.ts'
import { createSyncStore } from './sync.ts'
import { API, testApp } from './testing.ts'

const origin = 'http://localhost:5173'

async function world() {
  const txt = new Map<string, string[]>()
  const resolver: Resolver = { txt: async (n) => txt.get(n) ?? [], cname: async () => [], addresses: async () => [] }
  const t = await testApp(({ db, blobs }) => ({ sync: createSyncStore(db, blobs), resolver }), { origin, confirmEmail: true })
  const user = async (email: string) => {
    let token: string | null = null
    const client = createAccountClient({ baseUrl: API, fetch: t.fetch, tokens: { get: () => token, set: (v) => void (token = v) } })
    await client.signUpEmail('', email, 'password-1234')
    t.verify(email)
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
  type User = Awaited<ReturnType<typeof user>>
  /** Invites someone and has them accept, as the organization plugin does it */
  const join = async (by: User, workspaceId: string, who: User, role: string) => {
    const inv = await by.call('POST', '/api/auth/organization/invite-member', { email: who.email, role, organizationId: workspaceId })
    expect(inv.status).toBe(200)
    const mine = (await who.call('GET', '/api/workspace-invites')).json.invites as { id: string; workspace: string; role: string }[]
    expect(mine).toContainEqual({ id: inv.json.id, workspace: expect.any(String), role })
    expect((await who.call('POST', '/api/auth/organization/accept-invitation', { invitationId: inv.json.id })).status).toBe(200)
  }
  const twoStep = (u: User) => void t.db.prepare(`update user set twoFactorEnabled = 1 where id = ?`).run(u.id)
  return { ...t, txt, user, join, twoStep }
}

async function company() {
  const w = await world()
  const alex = await w.user('alex@acme.dev')
  const sam = await w.user('sam@acme.dev')
  const vic = await w.user('vic@acme.dev')
  const eve = await w.user('eve@elsewhere.dev')
  const made = await alex.call('POST', '/api/auth/organization/create', { name: 'Acme', slug: 'acme' })
  expect(made.status).toBe(200)
  const ws = made.json.id as string
  await w.join(alex, ws, sam, 'member')
  await w.join(alex, ws, vic, 'viewer')
  const vault = await httpSyncAccount(alex.client.request).create('Handbook')
  expect((await alex.call('PUT', `/api/sync/vaults/${vault.id}/workspace`, { workspace: ws })).status).toBe(200)
  return { ...w, alex, sam, vic, eve, ws, vault }
}

const file = (path: string) => `/api/sync/vaults/${encodeURIComponent('VAULT')}/file?path=${encodeURIComponent(path)}`

describe('workspaces', () => {
  it('give members its vaults: members edit, viewers only read, everyone else gets nothing', async () => {
    const { sam, vic, eve, vault, alex } = await company()
    const changes = `/api/sync/vaults/${vault.id}/changes?since=0`
    expect((await sam.call('GET', changes)).status).toBe(200)
    expect((await vic.call('GET', changes)).status).toBe(200)
    expect((await eve.call('GET', changes)).status).toBe(404)
    const listed = (await vic.call('GET', '/api/sync/vaults')).json.vaults as { id: string; role: string }[]
    expect(listed).toEqual([expect.objectContaining({ id: vault.id, role: 'viewer' })])

    const put = (u: typeof sam) => u.client.request(file('a.md').replace('VAULT', vault.id) + '&base=', { method: 'PUT', body: 'hi', headers: { 'content-type': 'application/octet-stream' } })
    expect((await put(sam)).status).toBe(200)
    const refused = await put(vic)
    expect(refused.status).toBe(403)
    // A viewer can't rename or delete it either
    expect((await vic.call('PATCH', `/api/sync/vaults/${vault.id}/name`, { name: 'Mine' })).status).toBe(403)
    expect((await vic.call('DELETE', `/api/sync/vaults/${vault.id}`)).status).toBe(403)
    expect((await alex.call('GET', changes)).status).toBe(200)
  })

  it('shows the workspace to members only, and its rules only change for owners and admins', async () => {
    const { ws, sam, eve, alex } = await company()
    const got = await sam.call('GET', `/api/workspaces/${ws}`)
    expect(got.status).toBe(200)
    expect(got.json.workspace).toMatchObject({ name: 'Acme', role: 'member', vaults: [expect.objectContaining({ name: 'Handbook', owner: 'alex@acme.dev' })] })
    expect((await eve.call('GET', `/api/workspaces/${ws}`)).status).toBe(404)
    expect((await sam.call('PATCH', `/api/workspaces/${ws}`, { insideOnly: true })).status).toBe(403)
    expect((await alex.call('PATCH', `/api/workspaces/${ws}`, { activityDays: 5 })).status).toBe(400)
    const saved = await alex.call('PATCH', `/api/workspaces/${ws}`, { activityDays: 90 })
    expect(saved.json.settings).toEqual({ requireTwoStep: false, insideOnly: false, activityDays: 90 })
  })

  it('asks for two-step sign-in when the workspace does, but never locks a vault’s maker out', async () => {
    const w = await company()
    const { ws, alex, sam, vault } = w
    const changes = `/api/sync/vaults/${vault.id}/changes?since=0`
    // Turning it on needs it on for yourself first
    const early = await alex.call('PATCH', `/api/workspaces/${ws}`, { requireTwoStep: true })
    expect(early).toMatchObject({ status: 403, json: { code: 'two-step-required' } })
    w.twoStep(alex)
    expect((await alex.call('PATCH', `/api/workspaces/${ws}`, { requireTwoStep: true })).status).toBe(200)
    expect(await sam.call('GET', changes)).toMatchObject({ status: 403, json: { code: 'two-step-required' } })
    w.twoStep(sam)
    expect((await sam.call('GET', changes)).status).toBe(200)
    w.db.prepare(`update user set twoFactorEnabled = 0 where id = ?`).run(alex.id)
    expect((await alex.call('GET', changes)).status).toBe(200)
  })

  it('proves an email domain with a TXT record, then keeps invites inside it', async () => {
    const w = await company()
    const { ws, alex, sam, vault, eve } = w
    const added = await alex.call('POST', `/api/workspaces/${ws}/domains`, { domain: 'ACME.dev' })
    const record = (added.json.domain as { record: { name: string; value: string } }).record
    expect(record.name).toBe('_hatch.acme.dev')
    // Members see the domain, not the record to add
    const seen = (await sam.call('GET', `/api/workspaces/${ws}`)).json.workspace as { domains: Record<string, unknown>[] }
    expect(seen.domains).toEqual([{ domain: 'acme.dev', verified: false }])
    expect(await alex.call('POST', `/api/workspaces/${ws}/domains/acme.dev/verify`)).toMatchObject({ status: 400, json: { code: 'not-verified' } })
    w.txt.set(record.name, [record.value])
    expect((await alex.call('POST', `/api/workspaces/${ws}/domains/acme.dev/verify`)).json.domain).toEqual({ domain: 'acme.dev', verified: true })

    // Another workspace can't claim it
    const other = await eve.call('POST', '/api/auth/organization/create', { name: 'Else', slug: 'else' })
    expect(await eve.call('POST', `/api/workspaces/${other.json.id as string}/domains`, { domain: 'acme.dev' })).toMatchObject({ status: 409, json: { code: 'domain-taken' } })

    expect((await alex.call('PATCH', `/api/workspaces/${ws}`, { insideOnly: true })).status).toBe(200)
    const outside = await alex.call('POST', '/api/auth/organization/invite-member', { email: 'eve@elsewhere.dev', role: 'member', organizationId: ws })
    expect(outside.status).toBe(403)
    expect((await alex.call('POST', '/api/auth/organization/invite-member', { email: 'new@acme.dev', role: 'member', organizationId: ws })).status).toBe(200)
    expect(await alex.call('POST', `/api/sync/vaults/${vault.id}/invites`, { email: 'eve@elsewhere.dev' })).toMatchObject({ status: 403, json: { code: 'outside-domain' } })
    expect((await alex.call('POST', `/api/sync/vaults/${vault.id}/invites`, { email: 'kim@acme.dev' })).status).toBe(201)
  })

  it('lets only a vault’s maker move it, only into a workspace they manage, and logs it all', async () => {
    const w = await company()
    const { ws, alex, sam, vault, audit } = w
    const own = await httpSyncAccount(sam.client.request).create('Sam’s notes')
    expect((await sam.call('PUT', `/api/sync/vaults/${own.id}/workspace`, { workspace: ws })).status).toBe(403)
    expect((await sam.call('PUT', `/api/sync/vaults/${vault.id}/workspace`, { workspace: null })).status).toBe(403)

    expect((await alex.call('PUT', `/api/sync/vaults/${vault.id}/workspace`, { workspace: null })).status).toBe(200)
    expect((await sam.call('GET', `/api/sync/vaults/${vault.id}/changes?since=0`)).status).toBe(404)

    const actions = audit.workspace(ws).map((e) => e.action)
    expect(actions).toEqual(expect.arrayContaining(['workspace.create', 'workspace.invite', 'workspace.member.add', 'workspace.vault.add', 'workspace.vault.remove']))
  })

  it('takes a removed member’s access away at once', async () => {
    const { ws, alex, sam, vault } = await company()
    const changes = `/api/sync/vaults/${vault.id}/changes?since=0`
    expect((await sam.call('GET', changes)).status).toBe(200)
    expect((await alex.call('POST', '/api/auth/organization/remove-member', { memberIdOrEmail: sam.email, organizationId: ws })).status).toBe(200)
    expect((await sam.call('GET', changes)).status).toBe(404)
  })

  it('calls off outside invites once sharing stays inside, and refuses an old one at accept', async () => {
    const w = await company()
    const { ws, alex, vault, eve } = w
    // Invited before the rule came in
    expect((await alex.call('POST', `/api/sync/vaults/${vault.id}/invites`, { email: eve.email })).status).toBe(201)
    const wsInvite = await alex.call('POST', '/api/auth/organization/invite-member', { email: eve.email, role: 'member', organizationId: ws })
    expect(wsInvite.status).toBe(200)
    const added = await alex.call('POST', `/api/workspaces/${ws}/domains`, { domain: 'acme.dev' })
    const record = (added.json.domain as { record: { name: string; value: string } }).record
    w.txt.set(record.name, [record.value])
    await alex.call('POST', `/api/workspaces/${ws}/domains/acme.dev/verify`)
    // An invite that slipped past the cancel still can't be accepted
    const [early] = (await eve.call('GET', '/api/sync/invites')).json.invites as { id: string }[]
    w.db.prepare(`insert into workspace_settings (workspace_id, inside_only) values (?, 1) on conflict do update set inside_only = 1`).run(ws)
    expect(await eve.call('POST', `/api/sync/invites/${early!.id}/accept`)).toMatchObject({ status: 403 })
    expect((await eve.call('POST', '/api/auth/organization/accept-invitation', { invitationId: wsInvite.json.id })).status).toBe(403)
    w.db.prepare(`delete from workspace_settings where workspace_id = ?`).run(ws)

    // Turning the rule on calls off what's still out
    expect((await alex.call('PATCH', `/api/workspaces/${ws}`, { insideOnly: true })).status).toBe(200)
    expect((await eve.call('GET', '/api/sync/invites')).json.invites).toEqual([])
    expect((await eve.call('GET', '/api/workspace-invites')).json.invites).toEqual([])
    expect(w.audit.workspace(ws).map((e) => e.action)).toContain('workspace.invite.cancel')
  })

  it('won’t bring a vault with outside people into an inside-only workspace', async () => {
    const w = await company()
    const { ws, alex, eve } = w
    const added = await alex.call('POST', `/api/workspaces/${ws}/domains`, { domain: 'acme.dev' })
    w.txt.set('_hatch.acme.dev', [(added.json.domain as { record: { value: string } }).record.value])
    await alex.call('POST', `/api/workspaces/${ws}/domains/acme.dev/verify`)
    expect((await alex.call('PATCH', `/api/workspaces/${ws}`, { insideOnly: true })).status).toBe(200)
    const other = await httpSyncAccount(alex.client.request).create('Side project')
    expect((await alex.call('POST', `/api/sync/vaults/${other.id}/invites`, { email: eve.email })).status).toBe(201)
    expect(await alex.call('PUT', `/api/sync/vaults/${other.id}/workspace`, { workspace: ws })).toMatchObject({ status: 403, json: { code: 'outside-domain' } })
  })

  it('lets a workspace admin take a vault back out to its maker', async () => {
    const w = await company()
    const { ws, alex, sam, vault } = w
    const own = await httpSyncAccount(sam.client.request).create('Sam’s notes')
    // Sam becomes an admin and adds a vault, Alex (owner) takes it back out
    const samMember = w.db.prepare(`select id from member where userId = ? and organizationId = ?`).get(sam.id, ws) as { id: string }
    expect((await alex.call('POST', '/api/auth/organization/update-member-role', { memberId: samMember.id, role: 'admin', organizationId: ws })).status).toBe(200)
    expect((await sam.call('PUT', `/api/sync/vaults/${own.id}/workspace`, { workspace: ws })).status).toBe(200)
    expect((await alex.call('PUT', `/api/sync/vaults/${own.id}/workspace`, { workspace: null })).status).toBe(200)
    expect((await alex.call('GET', `/api/sync/vaults/${own.id}/changes?since=0`)).status).toBe(404)
    // A manager can't move someone else's vault into another workspace
    const two = await alex.call('POST', '/api/auth/organization/create', { name: 'Two', slug: 'two' })
    expect((await sam.call('PUT', `/api/sync/vaults/${vault.id}/workspace`, { workspace: two.json.id })).status).toBe(403)
  })

  it('lets a domain be claimed by many until one proves it', async () => {
    const w = await company()
    const { ws, alex, eve } = w
    const other = (await eve.call('POST', '/api/auth/organization/create', { name: 'Else', slug: 'else' })).json.id as string
    // Eve claims it first, but can't prove it
    expect((await eve.call('POST', `/api/workspaces/${other}/domains`, { domain: 'acme.dev' })).status).toBe(200)
    const added = await alex.call('POST', `/api/workspaces/${ws}/domains`, { domain: 'acme.dev' })
    expect(added.status).toBe(200)
    w.txt.set('_hatch.acme.dev', [(added.json.domain as { record: { value: string } }).record.value])
    expect((await alex.call('POST', `/api/workspaces/${ws}/domains/acme.dev/verify`)).status).toBe(200)
    // Even with Alex's record in place, Eve's claim can't be proved now
    expect(await eve.call('POST', `/api/workspaces/${other}/domains/acme.dev/verify`)).toMatchObject({ status: 400 })
  })

  it('cleans up when a workspace is deleted', async () => {
    const w = await company()
    const { ws, alex, sam, vault } = w
    const changes = `/api/sync/vaults/${vault.id}/changes?since=0`
    expect((await alex.call('POST', '/api/auth/organization/delete', { organizationId: ws })).status).toBe(200)
    expect((await sam.call('GET', changes)).status).toBe(404)
    expect((await alex.call('GET', changes)).status).toBe(200)
    expect(w.db.prepare(`select workspace_id as ws from sync_vault where id = ?`).get(vault.id)).toEqual({ ws: null })
    expect(w.db.prepare(`select action from audit_event where actor_id = ? and action = 'workspace.delete'`).all(alex.id)).toHaveLength(1)
  })

  it('logs someone leaving and takes their access at once', async () => {
    const w = await company()
    const { ws, sam, vault } = w
    expect((await sam.call('POST', '/api/auth/organization/leave', { organizationId: ws })).status).toBe(200)
    expect((await sam.call('GET', `/api/sync/vaults/${vault.id}/changes?since=0`)).status).toBe(404)
    expect(w.audit.workspace(ws).map((e) => e.action)).toContain('workspace.member.remove')
  })

  it('gives each person one role, and keeps a workspace from losing its last owner', async () => {
    const w = await company()
    const { ws, alex, sam } = w
    expect((await alex.call('POST', '/api/auth/organization/invite-member', { email: 'kim@acme.dev', role: ['member', 'admin'], organizationId: ws })).status).toBe(400)
    const res = await alex.client.request('/api/auth/delete-user', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'password-1234' }) })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { code?: string }).code).toMatch(/last-owner/i)
    expect((await sam.call('GET', `/api/workspaces/${ws}`)).status).toBe(200)
  })

  it('won’t keep sharing inside while someone outside still has access', async () => {
    const w = await company()
    const { ws, alex, eve, vault } = w
    expect((await alex.call('POST', `/api/sync/vaults/${vault.id}/invites`, { email: eve.email })).status).toBe(201)
    const [inv] = (await eve.call('GET', '/api/sync/invites')).json.invites as { id: string }[]
    expect((await eve.call('POST', `/api/sync/invites/${inv!.id}/accept`)).status).toBe(200)
    const added = await alex.call('POST', `/api/workspaces/${ws}/domains`, { domain: 'acme.dev' })
    w.txt.set('_hatch.acme.dev', [(added.json.domain as { record: { value: string } }).record.value])
    await alex.call('POST', `/api/workspaces/${ws}/domains/acme.dev/verify`)
    const refused = await alex.call('PATCH', `/api/workspaces/${ws}`, { insideOnly: true })
    expect(refused).toMatchObject({ status: 403, json: { code: 'outside-domain' } })
    expect(String(refused.json.message)).toContain(eve.email)
  })

  it('deletes a workspace with nobody else in it along with its account, and frees its domain', async () => {
    const w = await world()
    const ana = await w.user('ana@corp.dev')
    const ws = (await ana.call('POST', '/api/auth/organization/create', { name: 'Corp', slug: 'corp' })).json.id as string
    const added = await ana.call('POST', `/api/workspaces/${ws}/domains`, { domain: 'corp.dev' })
    w.txt.set('_hatch.corp.dev', [(added.json.domain as { record: { value: string } }).record.value])
    expect((await ana.call('POST', `/api/workspaces/${ws}/domains/corp.dev/verify`)).status).toBe(200)
    const res = await ana.client.request('/api/auth/delete-user', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'password-1234' }) })
    expect(res.status).toBe(200)
    expect(w.db.prepare(`select count(*) as n from organization where id = ?`).get(ws)).toEqual({ n: 0 })
    expect(w.db.prepare(`select count(*) as n from workspace_domain where domain = 'corp.dev'`).get()).toEqual({ n: 0 })
  })

  it('lets someone a vault is shared with leave it, even before turning on two-step sign-in', async () => {
    const w = await company()
    const { ws, alex, vault } = w
    const kim = await w.user('kim@acme.dev')
    expect((await alex.call('POST', `/api/sync/vaults/${vault.id}/invites`, { email: kim.email })).status).toBe(201)
    const [inv] = (await kim.call('GET', '/api/sync/invites')).json.invites as { id: string }[]
    expect((await kim.call('POST', `/api/sync/invites/${inv!.id}/accept`)).status).toBe(200)
    w.twoStep(alex)
    expect((await alex.call('PATCH', `/api/workspaces/${ws}`, { requireTwoStep: true })).status).toBe(200)
    expect((await kim.call('GET', `/api/sync/vaults/${vault.id}/changes?since=0`)).status).toBe(403)
    expect((await kim.call('DELETE', `/api/sync/vaults/${vault.id}/people/${kim.id}`)).status).toBe(200)
    expect((await kim.call('GET', `/api/sync/vaults/${vault.id}/changes?since=0`)).status).toBe(404)
  })

  it('keeps activity as long as the workspace chose, and logs called-off invites', async () => {
    const w = await company()
    const { ws, alex } = w
    const inv = await alex.call('POST', '/api/auth/organization/invite-member', { email: 'kim@acme.dev', role: 'member', organizationId: ws })
    expect((await alex.call('POST', '/api/auth/organization/cancel-invitation', { invitationId: inv.json.id })).status).toBe(200)
    expect(w.audit.workspace(ws).map((e) => e.action)).toContain('workspace.invite.cancel')
    expect((await alex.call('PATCH', `/api/workspaces/${ws}`, { activityDays: 30 })).status).toBe(200)
    w.db.prepare(`update audit_event set at = at - ? where scope = 'workspace' and target_id = ? and action = 'workspace.create'`).run(40 * 86_400_000, ws)
    await w.schedule.run('workspace activity sweep')
    const left = w.audit.workspace(ws).map((e) => e.action)
    expect(left).not.toContain('workspace.create')
    expect(left).toContain('workspace.invite.cancel')
  })
})
