import { describe, expect, it } from 'vitest'
import { writeZip } from '../../../packages/import/src/zip.ts'
import { buildSite, httpCareers, httpSites } from '../../../packages/publish/src/index.ts'
import { httpSyncAccount } from '../../../packages/sync/src/index.ts'
import { MemoryFileSystem, Vault } from '../../../packages/vault/src/index.ts'
import { APPLICATION_DAYS, createCareersStore } from './careers.ts'
import { memoryMailer, type Mailer } from './mail.ts'
import { createSitesStore } from './sites.ts'
import { createSyncStore } from './sync.ts'
import { clock } from './clock.ts'
import { testApp } from './testing.ts'

const H = 'http://acme-jobs.sites.test'
const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 10, 37, 37, 69, 79, 70])

async function setup(o: { mailer?: Mailer & { outbox?: unknown[] } } = {}) {
  const t = await testApp(({ db, blobs, mailer }) => ({
    sync: createSyncStore(db, blobs),
    sites: createSitesStore(db, blobs),
    mailer: o.mailer ?? mailer,
    sitesHost: 'sites.test',
    careers: createCareersStore(db, blobs),
  }))
  const { app, db, blobs } = t
  const { careers } = t.stores
  const mailer = o.mailer ?? t.mailer
  const user = (email: string, name = '') => t.user(email, { name, verified: true })
  const apply = async (email: string, name = 'Sam Lee', job: string) => {
    const fd = new FormData()
    for (const [k, v] of Object.entries({ job, name, email, consent: 'yes' })) fd.set(k, v)
    fd.set('resume', new File([pdf], 'cv.pdf', { type: 'application/pdf' }))
    return app.fetch(new Request(`${H}/__apply`, { method: 'POST', headers: { origin: H, host: 'acme-jobs.sites.test' }, body: fd }))
  }
  // Alex owns a careers site and a vault shared with Kim
  const alex = await user('alex@example.com', 'Alex')
  const kim = await user('kim@example.com', 'Kim')
  const eve = await user('eve@example.com', 'Eve')
  const v = await Vault.open(new MemoryFileSystem({ 'Jobs/Designer.md': '# Designer\n' }))
  const built = await buildSite(v, { title: 'Acme jobs', kind: 'careers', folders: ['Jobs'], hosted: 'acme-jobs' })
  const site = await httpSites(alex.request, 'http://localhost:8787').create('acme-jobs', 'Acme jobs')
  await httpSites(alex.request, 'http://localhost:8787').deploy(site.id, writeZip(Object.fromEntries(built.files)))
  const job = (JSON.parse(new TextDecoder().decode(built.files.get('jobs.json'))) as { jobs: { id: string }[] }).jobs[0]!.id
  const vault = await httpSyncAccount(alex.request).create('Hiring')
  await httpSyncAccount(alex.request).invite(vault.id, 'kim@example.com')
  const [inv] = (await httpSyncAccount(kim.request).invites()).invites
  await httpSyncAccount(kim.request).answerInvite(inv!.id, true)
  return { db, blobs, careers, mailer, schedule: t.schedule, alex, kim, eve, site, vault, job, apply: (email: string, name?: string) => apply(email, name, job) }
}

describe('hiring team', () => {
  it('lets the people a linked vault is shared with bring applications in', async () => {
    const { alex, kim, eve, site, vault, apply } = await setup()
    expect((await apply('sam@example.com')).status).toBe(200)
    const forKim = httpCareers(kim.request)
    // Not linked yet: Kim isn't on the team
    await expect(forKim.list(site.id)).rejects.toThrow()
    expect((await forKim.teamSite(vault.id)).site).toBeNull()
    // Only the owner of both can link them
    await expect(forKim.linkVault(site.id, vault.id)).rejects.toThrow()
    const other = await httpSyncAccount(eve.request).create('Eve’s')
    await expect(httpCareers(alex.request).linkVault(site.id, other.id)).rejects.toThrow()
    await httpCareers(alex.request).linkVault(site.id, vault.id)
    expect((await forKim.teamSite(vault.id)).site).toMatchObject({ id: site.id, slug: 'acme-jobs', title: 'Acme jobs' })
    const [a] = await forKim.list(site.id)
    expect(a).toMatchObject({ name: 'Sam Lee', email: 'sam@example.com' })
    expect((await forKim.resume(site.id, a!.id)).length).toBe(pdf.length)
    await forKim.remove(site.id, a!.id)
    expect(await httpCareers(alex.request).list(site.id)).toEqual([])
    // Eve is not on the team, and can't see the vault's site either
    await expect(httpCareers(eve.request).list(site.id)).rejects.toThrow()
    await expect(httpCareers(eve.request).teamSite(vault.id)).rejects.toThrow()
  })

  it('gives a vault one careers site, and ends access when someone leaves the team', async () => {
    const { alex, kim, site, vault, apply } = await setup()
    await httpCareers(alex.request).linkVault(site.id, vault.id)
    const second = await httpSites(alex.request, 'http://localhost:8787').create('beta-jobs', 'Beta jobs')
    await httpCareers(alex.request).linkVault(second.id, vault.id)
    expect((await httpCareers(kim.request).teamSite(vault.id)).site).toMatchObject({ id: second.id })
    await expect(httpCareers(kim.request).list(site.id)).rejects.toThrow()
    await apply('sam@example.com')
    await httpCareers(alex.request).linkVault(site.id, vault.id)
    expect(await httpCareers(kim.request).list(site.id)).toHaveLength(1)
    // Removed from the vault: off the team at once
    const kimId = (await httpSyncAccount(kim.request).vaults())[0]!
    const people = await httpSyncAccount(alex.request).people(kimId.id)
    await httpSyncAccount(alex.request).removePerson(vault.id, people.members.find((m) => m.email === 'kim@example.com')!.id)
    await expect(httpCareers(kim.request).list(site.id)).rejects.toThrow()
    await expect(httpCareers(kim.request).teamSite(vault.id)).rejects.toThrow()
  })

  it('keeps waiting applications from people a folder rule hides Candidates from', async () => {
    const { alex, kim, site, vault, apply } = await setup()
    await httpCareers(alex.request).linkVault(site.id, vault.id)
    await apply('sam@example.com')
    const [a] = await httpCareers(alex.request).list(site.id)
    await httpSyncAccount(alex.request).setRule(vault.id, { folder: 'Candidates', who: '*', role: 'none' })
    const forKim = httpCareers(kim.request)
    await expect(forKim.list(site.id)).rejects.toThrow()
    await expect(forKim.resume(site.id, a!.id)).rejects.toThrow()
    await expect(forKim.remove(site.id, a!.id)).rejects.toThrow()
    // A rule that lets her read Candidates lets her read applications, but not delete them
    await httpSyncAccount(alex.request).setRule(vault.id, { folder: 'Candidates', who: kim.id, role: 'viewer' })
    expect(await forKim.list(site.id)).toHaveLength(1)
    await expect(forKim.remove(site.id, a!.id)).rejects.toThrow()
    await httpSyncAccount(alex.request).setRule(vault.id, { folder: 'Candidates', who: kim.id, role: 'editor' })
    await forKim.remove(site.id, a!.id)
  })

  it('lets a workspace viewer read applications but not delete them', async () => {
    const { db, alex, eve, site, vault, apply } = await setup()
    await httpCareers(alex.request).linkVault(site.id, vault.id)
    // The vault is in a workspace where Eve only views
    db.prepare(`insert into organization (id, name, slug, createdAt) values ('ws1', 'Acme', 'acme', ?)`).run(Date.now())
    db.prepare(`insert into member (id, organizationId, userId, role, createdAt) values ('m1', 'ws1', ?, 'owner', ?), ('m2', 'ws1', ?, 'viewer', ?)`).run(alex.id, Date.now(), eve.id, Date.now())
    db.prepare(`update sync_vault set workspace_id = 'ws1' where id = ?`).run(vault.id)
    await apply('sam@example.com')
    const [a] = await httpCareers(eve.request).list(site.id)
    expect(a).toMatchObject({ email: 'sam@example.com' })
    await expect(httpCareers(eve.request).remove(site.id, a!.id)).rejects.toThrow()
    expect(await httpCareers(alex.request).list(site.id)).toHaveLength(1)
  })

  it('sends no mail to candidates: the team writes from their own email app', async () => {
    const { mailer, alex, site, vault, apply } = await setup()
    await httpCareers(alex.request).linkVault(site.id, vault.id)
    await apply('sam@example.com')
    const [a] = await httpCareers(alex.request).list(site.id)
    const res = await alex.request(`/api/sites/${site.id}/candidates/${a!.id}/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ to: 'sam@example.com', subject: 'Hi', text: 'Hello' }),
    })
    expect(res.status).toBe(404)
    expect((mailer as ReturnType<typeof memoryMailer>).outbox.filter((m) => m.to === 'sam@example.com')).toEqual([])
  })

  it('drops the team when the vault goes, and keeps the site', async () => {
    const { alex, kim, site, vault, db } = await setup()
    await httpCareers(alex.request).linkVault(site.id, vault.id)
    await httpSyncAccount(alex.request).remove(vault.id)
    expect(db.prepare(`select vault_id from site where id = ?`).get(site.id)).toEqual({ vault_id: null })
    await expect(httpCareers(kim.request).list(site.id)).rejects.toThrow()
    expect(await httpCareers(alex.request).list(site.id)).toEqual([])
  })

  it('deletes applications nobody brought in after 90 days, with their resumes', async () => {
    const { db, blobs, careers, site, apply, schedule } = await setup()
    clock.freeze()
    expect((await apply('old@example.com', 'Old One')).status).toBeLessThan(400)
    clock.travel(clock.days(APPLICATION_DAYS - 10))
    expect((await apply('new@example.com', 'New One')).status).toBeLessThan(400)
    const old = (db.prepare(`select id from inbox where email = 'old@example.com'`).get() as { id: string }).id
    expect(await blobs.get(`inbox/${site.id}/${old}`)).not.toBeNull()
    await schedule.run('careers sweep')
    expect(careers.waiting(site.id)).toBe(2)
    clock.travel(clock.days(11))
    await schedule.run('careers sweep')
    expect(careers.waiting(site.id)).toBe(1)
    expect(await blobs.get(`inbox/${site.id}/${old}`)).toBeNull()
  })
})
