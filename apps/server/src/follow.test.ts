import { describe, expect, it } from 'vitest'
import { writeZip } from '../../../packages/import/src/zip.ts'
import { buildSite, httpSites } from '../../../packages/publish/src/index.ts'
import { MemoryFileSystem, Vault } from '../../../packages/vault/src/index.ts'
import { createSitesStore } from './sites.ts'
import { testApp } from './testing.ts'
import { createVotesStore } from './votes.ts'

const H = 'http://acme-rm.sites.test'

async function setup() {
  const t = await testApp(({ db, blobs }) => ({ sites: createSitesStore(db, blobs), sitesHost: 'sites.test', votes: createVotesStore(db) }))
  const alex = await t.user('alex@example.com')
  const sites = httpSites(alex.request, 'http://localhost:8787')
  const site = await sites.create('acme-rm', 'Acme roadmap')
  /** Publish the roadmap with these statuses, by note name */
  const publish = async (items: Record<string, string>, o: { updates?: boolean } = {}) => {
    const files: Record<string, string> = { 'R/index.md': '# Roadmap\n' }
    for (const [name, fm] of Object.entries(items)) files[`R/${name}.md`] = `---\n${fm}\n---\n# ${name}\n`
    const built = await buildSite(await Vault.open(new MemoryFileSystem(files)), { title: 'Acme', kind: 'roadmap', folders: ['R'], hosted: 'acme-rm', updates: o.updates ?? true })
    await sites.deploy(site.id, writeZip(Object.fromEntries(built.files)))
    return {
      built,
      keys: Object.fromEntries((JSON.parse(new TextDecoder().decode(built.files.get('roadmap.json'))) as { items: { key: string; title: string }[] }).items.map((i) => [i.title, i.key])),
    }
  }
  const post = (path: string, fields: Record<string, string>) =>
    t.visit(`${H}/${path}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: H }, body: new URLSearchParams(fields).toString() })
  const link = (pattern: RegExp) => {
    const m = pattern.exec(t.mailer.outbox.at(-1)!.text)
    return m![0]
  }
  /** Follow an idea and click the confirm link */
  const follow = async (item: string, email: string) => {
    expect((await post('__follow', { item, email })).status).toBe(200)
    const url = link(/http:\/\/\S+__follow\/confirm\?t=\S+/)
    expect(await (await t.visit(url)).text()).toContain('Yes, follow it')
    expect(await (await t.visit(url, { method: 'POST' })).text()).toContain('following this idea')
  }
  return { t, alex, site, sites, publish, post, follow, link }
}

describe('following roadmap ideas', () => {
  it('emails confirmed followers once when an idea’s status changes, and stops with one click', async () => {
    const { t, publish, post, follow, link } = await setup()
    const { built, keys } = await publish({ Sync: 'status: Planned', Canvas: 'status: Planned' })
    const page = new TextDecoder().decode(built.files.get('r/sync/index.html'))
    expect(page).toContain('action="../../__follow"')
    await follow(keys.Sync!, 'sam@example.com')
    // Someone who never confirms gets nothing
    await post('__follow', { item: keys.Sync!, email: 'ghost@example.com' })
    const before = t.mailer.outbox.length

    await publish({ Sync: 'status: In progress', Canvas: 'status: Planned' })
    await t.queue.work()
    const mails = t.mailer.outbox.slice(before)
    expect(mails.map((m) => [m.to, m.subject])).toEqual([['sam@example.com', 'Sync: In progress']])
    expect(mails[0]!.text).toContain('moved from Planned to In progress')
    expect(mails[0]!.text).toContain(`${H}/r/sync/`)
    expect(mails[0]!.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')

    // Publishing without a change sends nothing
    await publish({ Sync: 'status: In progress', Canvas: 'status: Planned' })
    await t.queue.work()
    expect(t.mailer.outbox.length).toBe(before + 1)

    const unfollow = link(/http:\/\/\S+__unfollow\?t=\S+/)
    expect(await (await t.visit(unfollow)).text()).toContain('Stop following')
    expect(await (await t.visit(unfollow, { method: 'POST' })).text()).toContain('stopped following')
    await publish({ Sync: 'status: Done', Canvas: 'status: Planned' })
    await t.queue.work()
    expect(t.mailer.outbox.length).toBe(before + 1)
  })

  it('follows a merged duplicate into the idea it went into, one email per person', async () => {
    const { t, publish, follow } = await setup()
    const { keys } = await publish({ Sync: 'status: Planned', 'Faster sync': 'status: Planned' })
    await follow(keys['Faster sync']!, 'sam@example.com')
    await follow(keys.Sync!, 'sam@example.com')
    await follow(keys.Sync!, 'ana@example.com')
    await publish({ Sync: 'status: Planned', 'Faster sync': 'status: Planned\nmerged: "[[Sync]]"' })
    const before = t.mailer.outbox.length
    await publish({ Sync: 'status: Done', 'Faster sync': 'status: Planned\nmerged: "[[Sync]]"' })
    await t.queue.work()
    expect(
      t.mailer.outbox
        .slice(before)
        .map((m) => m.to)
        .sort(),
    ).toEqual(['ana@example.com', 'sam@example.com'])
  })

  it('forgets followers of an idea that left the roadmap, and only takes follows from the site', async () => {
    const { t, site, publish, post, follow } = await setup()
    const { keys } = await publish({ Sync: 'status: Planned' })
    await follow(keys.Sync!, 'sam@example.com')
    await publish({ Other: 'status: Planned' })
    expect(t.db.prepare(`select count(*) as n from roadmap_follower where site_id = ?`).get(site.id)).toEqual({ n: 0 })
    expect((await post('__follow', { item: keys.Sync!, email: 'sam@example.com' })).status).toBe(400)
    const { keys: now } = await publish({ Other: 'status: Planned' })
    const other = await t.visit(`${H}/__follow`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://evil.example' },
      body: `item=${now.Other}&email=x%40example.com`,
    })
    expect(other.status).toBe(400)
    expect((await post('__follow', { item: now.Other!, email: 'not an email' })).status).toBe(400)
  })

  it('only when the owner turned it on: turning it off forgets everyone', async () => {
    const { t, site, publish, post, follow } = await setup()
    const { keys } = await publish({ Sync: 'status: Planned' })
    await follow(keys.Sync!, 'sam@example.com')
    await publish({ Sync: 'status: Planned' }, { updates: false })
    expect(t.db.prepare(`select count(*) as n from roadmap_follower where site_id = ?`).get(site.id)).toEqual({ n: 0 })
    expect((await post('__follow', { item: keys.Sync!, email: 'ana@example.com' })).status).toBe(404)
  })

  it('emails once for overlapping publishes, and a few times a day at most when a status flips back and forth', async () => {
    const { t, publish, follow } = await setup()
    const { keys } = await publish({ Sync: 'status: Planned' })
    await follow(keys.Sync!, 'lee@example.com')
    const before = t.mailer.outbox.length
    await Promise.all([publish({ Sync: 'status: Done' }), publish({ Sync: 'status: Done' })])
    await t.queue.work()
    expect(t.mailer.outbox.length).toBe(before + 1)
    for (let i = 0; i < 6; i++) await publish({ Sync: `status: ${i % 2 ? 'Done' : 'Planned'}` })
    await t.queue.work()
    expect(t.mailer.outbox.length).toBeLessThanOrEqual(before + 3)
  })

  it('keeps followers in the owner’s data export', async () => {
    const { alex, publish, follow } = await setup()
    const { keys } = await publish({ Sync: 'status: Planned' })
    await follow(keys.Sync!, 'kim@example.com')
    const data = (await (await alex.request('/api/account/export')).json()) as { sites: { features: { votes: { followers: { item: string; email: string; status: string }[] } } }[] }
    expect(data.sites[0]!.features.votes.followers).toEqual([expect.objectContaining({ item: keys.Sync, email: 'kim@example.com', status: 'active' })])
  })
})
