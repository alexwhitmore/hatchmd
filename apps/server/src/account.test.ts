import { describe, expect, it } from 'vitest'
import { writeZip } from '../../../packages/import/src/zip.ts'
import { buildSite, httpSites } from '../../../packages/publish/src/index.ts'
import { httpSyncAccount } from '../../../packages/sync/src/index.ts'
import { MemoryFileSystem, Vault } from '../../../packages/vault/src/index.ts'
import { clock } from './clock.ts'
import { createCareersStore } from './careers.ts'
import { createNewsletterStore } from './newsletter.ts'
import { createSitesStore } from './sites.ts'
import { createSyncStore } from './sync.ts'
import { testApp } from './testing.ts'

const setup = () =>
  testApp(
    ({ db, blobs }) => ({
      sync: createSyncStore(db, blobs),
      sites: createSitesStore(db, blobs),
      newsletter: createNewsletterStore(db),
      careers: createCareersStore(db, blobs),
      mailer: { configured: false, from: '', send: async () => {} },
    }),
    { origin: 'http://localhost:5173' },
  )

async function zipOfSite() {
  const v = await Vault.open(new MemoryFileSystem({ 'Docs/index.md': '# Welcome\n', 'Docs/Guide.md': '# Guide\n' }))
  const { files } = await buildSite(v, { title: 'Docs', kind: 'docs', folders: ['Docs'] })
  return writeZip(Object.fromEntries(files))
}

type Events = { events: { id: number; action: string; detail: string; actor: { email: string } | null }[] }
const json = async <T>(r: Response) => (await r.json()) as T

describe('activity', () => {
  it('records who changed a site, for its owner only', async () => {
    const t = await setup()
    const alex = await t.user('alex@example.com')
    const sam = await t.user('sam@example.com')
    const sites = httpSites(alex.request, 'http://localhost:8787')
    const site = await sites.create('alex-docs', 'Docs')
    await sites.deploy(site.id, await zipOfSite())
    await sites.update(site.id, { title: 'Handbook' })
    const got = await json<Events>(await alex.request(`/api/sites/${site.id}/activity`))
    expect(got.events.map((e) => e.action)).toEqual(['site.rename', 'site.publish', 'site.create'])
    expect(got.events[0]).toMatchObject({ detail: 'Handbook', actor: { email: 'alex@example.com' } })
    expect((await sam.request(`/api/sites/${site.id}/activity`)).status).toBe(404)
  })

  it('shows a vault’s team who invited and removed whom', async () => {
    const t = await setup()
    const alex = await t.user('alex@example.com', { name: 'Alex' })
    const sam = await t.user('sam@example.com', { name: 'Sam', verified: true })
    const vault = await httpSyncAccount(alex.request).create('Hiring')
    await alex.request(`/api/sync/vaults/${vault.id}/invites`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'sam@example.com' }) })
    const invites = await json<{ invites: { id: string }[] }>(await sam.request('/api/sync/invites'))
    await sam.request(`/api/sync/invites/${invites.invites[0]!.id}/accept`, { method: 'POST' })
    // Sam is on the team now, so Sam reads it too
    const seen = await json<Events>(await sam.request(`/api/sync/vaults/${vault.id}/activity`))
    expect(seen.events.map((e) => `${e.action} ${e.actor?.email ?? ''}`)).toEqual(['vault.join sam@example.com', 'vault.invite alex@example.com', 'vault.create alex@example.com'])
    const samId = (t.db.prepare(`select id from user where email = 'sam@example.com'`).get() as { id: string }).id
    await alex.request(`/api/sync/vaults/${vault.id}/people/${samId}`, { method: 'DELETE' })
    expect((await json<Events>(await alex.request(`/api/sync/vaults/${vault.id}/activity`))).events[0]).toMatchObject({ action: 'vault.remove', detail: 'sam@example.com' })
    expect((await sam.request(`/api/sync/vaults/${vault.id}/activity`)).status).toBe(404)
  })

  it('shows a vault’s team only what happened on a site while it was linked', async () => {
    const t = await setup()
    const alex = await t.user('alex@example.com')
    const sites = httpSites(alex.request, 'http://localhost:8787')
    const site = await sites.create('alex-jobs', 'Jobs')
    await sites.update(site.id, { title: 'Old title' })
    const vault = await httpSyncAccount(alex.request).create('Hiring')
    const link = (v: string | null) => alex.request(`/api/sites/${site.id}/vault`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ vault: v }) })
    await link(vault.id)
    await sites.update(site.id, { title: 'Jobs at Fieldnote' })
    await link(null)
    await sites.update(site.id, { title: 'After' })
    const seen = (await json<Events>(await alex.request(`/api/sync/vaults/${vault.id}/activity`))).events
    expect(seen.map((e) => `${e.action} ${e.detail}`)).toEqual(['site.vault unlinked', 'site.rename Jobs at Fieldnote', 'site.vault linked', 'vault.create Hiring'])
  })

  it('pages back, and forgets events after a year', async () => {
    const t = await setup()
    const alex = await t.user('alex@example.com')
    const site = await httpSites(alex.request, 'http://localhost:8787').create('alex-docs', 'Docs')
    for (let i = 0; i < 205; i++) t.audit.record(null, { site: site.id }, 'site.publish', String(i))
    const first = await json<Events>(await alex.request(`/api/sites/${site.id}/activity`))
    expect(first.events).toHaveLength(200)
    const rest = await json<Events>(await alex.request(`/api/sites/${site.id}/activity?before=${first.events.at(-1)!.id}`))
    expect(rest.events).toHaveLength(6)
    clock.travel(clock.days(366))
    await t.schedule.run('audit sweep')
    expect((await json<Events>(await alex.request(`/api/sites/${site.id}/activity`))).events).toEqual([])
  })
})

describe('data export', () => {
  it('holds the account, its sites with their subscribers, its vaults and its activity', async () => {
    const t = await setup()
    const alex = await t.user('alex@example.com', { name: 'Alex' })
    const site = await httpSites(alex.request, 'http://localhost:8787').create('alex-docs', 'Docs')
    t.stores.newsletter.request(site.id, 'reader@example.com')
    await httpSyncAccount(alex.request).create('Notes')
    const res = await alex.request('/api/account/export')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-disposition')).toMatch(/attachment; filename="hatch-data-\d{4}-\d{2}-\d{2}\.json"/)
    const data = await json<{
      account: { email: string }
      sites: { site: { slug: string }; features: { newsletter: { subscribers: { email: string }[] } } }[]
      vaults: { name: string; role: string }[]
      activity: { action: string }[]
    }>(res)
    expect(data.account.email).toBe('alex@example.com')
    expect(data.sites[0]).toMatchObject({ site: { slug: 'alex-docs' }, features: { newsletter: { subscribers: [{ email: 'reader@example.com' }] } } })
    expect(data.vaults).toEqual([expect.objectContaining({ name: 'Notes', role: 'owner' })])
    expect(data.activity.map((a) => a.action)).toEqual(['vault.create', 'site.create'])
  })

  it('needs a signed-in account, and a few per hour is plenty', async () => {
    const t = await setup()
    expect((await t.fetch('http://localhost:8787/api/account/export')).status).toBe(401)
    const alex = await t.user('alex@example.com')
    for (let i = 0; i < 5; i++) expect((await alex.request('/api/account/export')).status).toBe(200)
    expect((await alex.request('/api/account/export')).status).toBe(429)
  })

  it('forgets a deleted site’s events, keeping one line for its owner', async () => {
    const t = await setup()
    const alex = await t.user('alex@example.com')
    const sites = httpSites(alex.request, 'http://localhost:8787')
    const site = await sites.create('alex-docs', 'Docs')
    await sites.update(site.id, { title: 'Handbook' })
    await sites.remove(site.id)
    expect(t.db.prepare(`select scope, action, detail from audit_event`).all()).toEqual([{ scope: 'account', action: 'site.delete', detail: 'alex-docs' }])
  })

  it('forgets an account’s own activity when it is deleted', async () => {
    const t = await setup()
    const alex = await t.user('alex@example.com')
    await httpSyncAccount(alex.request).create('Notes')
    expect(t.db.prepare(`select count(*) as n from audit_event`).get()).toEqual({ n: 1 })
    await alex.request('/api/auth/delete-user', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'password-1234' }) })
    expect(t.db.prepare(`select count(*) as n from audit_event`).get()).toEqual({ n: 0 })
  })

  it('takes a deleted teammate’s name and address off the vault’s activity', async () => {
    const t = await setup()
    const alex = await t.user('alex@example.com')
    const sam = await t.user('sam@example.com', { verified: true })
    const vault = await httpSyncAccount(alex.request).create('Hiring')
    await alex.request(`/api/sync/vaults/${vault.id}/invites`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'sam@example.com' }) })
    const invites = await json<{ invites: { id: string }[] }>(await sam.request('/api/sync/invites'))
    await sam.request(`/api/sync/invites/${invites.invites[0]!.id}/accept`, { method: 'POST' })
    await sam.request('/api/auth/delete-user', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'password-1234' }) })
    const events = (await json<Events>(await alex.request(`/api/sync/vaults/${vault.id}/activity`))).events
    expect(events.map((e) => `${e.action}|${e.detail}|${e.actor?.email ?? 'nobody'}`)).toEqual(['vault.join||nobody', 'vault.invite||alex@example.com', 'vault.create|Hiring|alex@example.com'])
  })
})
