import { describe, expect, it } from 'vitest'
import { httpNewsletter, httpSites } from '../../../packages/publish/src/index.ts'
import { clock } from './clock.ts'
import type { Mail } from './mail.ts'
import { createNewsletterStore } from './newsletter.ts'
import { createSitesStore } from './sites.ts'
import { API, testApp } from './testing.ts'

/** An issue to 120 people, sent from the queue in batches, with a provider that refuses some addresses */
async function setup(refuse: (m: Mail, tries: number) => boolean) {
  const tries = new Map<string, number>()
  const sent: Mail[] = []
  const mailer = {
    configured: true,
    from: 'Test <test@localhost>',
    send: async (m: Mail) => {
      const n = (tries.get(m.to) ?? 0) + 1
      tries.set(m.to, n)
      if (refuse(m, n)) throw new Error('refused')
      sent.push(m)
    },
  }
  const t = await testApp(({ db, blobs }) => ({ sites: createSitesStore(db, blobs), sitesHost: 'sites.test', newsletter: createNewsletterStore(db), mailer }))
  clock.freeze()
  const alex = await t.user('alex@example.com', { verified: true })
  const site = await httpSites(alex.request, API).create('alex-blog', 'Alex writes')
  await httpSites(alex.request, API).update(site.id, { newsletter: true })
  const add = t.db.prepare(`insert into subscriber (id, site_id, email, status, created_at) values (?, ?, ?, 'active', ?)`)
  for (let i = 0; i < 120; i++) add.run(`s${i}`, site.id, `reader${i}@example.com`, clock.now())
  const nl = httpNewsletter(alex.request)
  const issue = await nl.send(site.id, { subject: 'Hello', html: `<p>${'Long post. '.repeat(20_000)}</p>`, text: 'Hi', url: '', path: 'Blog/hello.md' })
  const info = async () => (await nl.info(site.id)).issues[0]!
  return { t, site, sent, issue, info }
}

describe('sending an issue', () => {
  it('goes out in batches from the queue, whole, and finishes after the first round', async () => {
    const { t, sent, issue, info } = await setup((m) => m.to === 'reader7@example.com')
    expect(issue.recipients).toBe(120)
    expect(await info()).toMatchObject({ done: false, sent: 0 })
    await t.queue.work()
    expect(sent).toHaveLength(119)
    // A long post isn't cut short
    expect(sent[0]!.html!.length).toBeGreaterThan(200_000)
    expect(await info()).toMatchObject({ done: true, sent: 119, failed: 1, recipients: 120 })
  })

  it('retries refused addresses later, moving each one that goes through from failed to sent', async () => {
    const { t, sent, info } = await setup((m, tries) => m.to === 'reader7@example.com' && tries < 3)
    await t.queue.work()
    expect(await info()).toMatchObject({ done: true, sent: 119, failed: 1 })
    clock.travel(10 * 60_000)
    await t.queue.work()
    expect(await info()).toMatchObject({ sent: 119, failed: 1 })
    clock.travel(20 * 60_000)
    await t.queue.work()
    expect(await info()).toMatchObject({ done: true, sent: 120, failed: 0 })
    expect(sent.filter((m) => m.to === 'reader7@example.com')).toHaveLength(1)
  })

  it('sends nothing to people who left, or from a site taken down, and still finishes', async () => {
    const { t, site, sent, info } = await setup(() => false)
    t.db.prepare(`update subscriber set status = 'unsubscribed' where id in ('s0', 's1')`).run()
    t.db.prepare(`update site set takedown_at = ? where id = ?`).run(clock.now(), site.id)
    await t.queue.work()
    expect(sent).toHaveLength(0)
    expect(await info()).toMatchObject({ done: true, sent: 0, failed: 120 })
  })
})
