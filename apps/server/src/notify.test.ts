import { describe, expect, it } from 'vitest'
import { httpSites } from '../../../packages/publish/src/index.ts'
import { clock } from './clock.ts'
import { createFormsStore } from './forms.ts'
import { createNotifyStore, DIGEST_DELAY } from './notify.ts'
import { createSitesStore } from './sites.ts'
import { API, testApp } from './testing.ts'

const FORM = { id: 'contact', title: 'Contact', folder: 'Inbox', fields: [{ name: 'message', label: 'Message', type: 'long' as const, required: true, options: [] }], thanks: 'Thanks' }

async function world() {
  const t = await testApp(({ db, blobs }) => ({
    sites: createSitesStore(db, blobs),
    sitesHost: 'sites.test',
    forms: createFormsStore(db, blobs),
    notify: { store: createNotifyStore(db), db },
  }))
  const alex = await t.user('alex@example.com', { verified: true })
  const site = await httpSites(alex.request, API).create('alex-docs', 'Alex docs')
  const respond = (message: string) => t.stores.forms.add(site.id, FORM, { message })
  return { t, alex, site, respond }
}

describe('notifications', () => {
  it('emails the owner once for a burst, without what people wrote', async () => {
    const w = await world()
    await w.respond('secret one')
    await w.respond('secret two')
    await w.t.queue.work()
    expect(w.t.mailer.outbox).toHaveLength(0)
    clock.travel(DIGEST_DELAY + 1000)
    await w.t.queue.work()
    expect(w.t.mailer.outbox).toHaveLength(1)
    const mail = w.t.mailer.outbox[0]!
    expect(mail.to).toBe('alex@example.com')
    expect(mail.subject).toBe('Alex docs has 2 new form responses')
    expect(mail.text).not.toContain('secret')
    // The next one starts a new email
    await w.respond('three')
    clock.travel(DIGEST_DELAY + 1000)
    await w.t.queue.work()
    expect(w.t.mailer.outbox.at(-1)!.subject).toBe('Alex docs has a new form response')
  })

  it('keeps the count when the email fails, for the retry', async () => {
    const w = await world()
    await w.respond('one')
    await w.respond('two')
    const send = w.t.mailer.send.bind(w.t.mailer)
    let down = true
    w.t.mailer.send = async (m) => {
      if (down) throw new Error('provider down')
      return send(m)
    }
    clock.travel(DIGEST_DELAY + 1000)
    await w.t.queue.work()
    expect(w.t.mailer.outbox).toHaveLength(0)
    down = false
    clock.travel(clock.hours(1))
    await w.t.queue.work()
    expect(w.t.mailer.outbox.map((m) => m.subject)).toEqual(['Alex docs has 2 new form responses'])
  })

  it('sends a second email for what arrived while the first was going out', async () => {
    const w = await world()
    await w.respond('one')
    const send = w.t.mailer.send.bind(w.t.mailer)
    let first = true
    w.t.mailer.send = async (m) => {
      if (first) {
        first = false
        await w.respond('two')
      }
      return send(m)
    }
    clock.travel(DIGEST_DELAY + 1000)
    await w.t.queue.work()
    clock.travel(DIGEST_DELAY + 1000)
    await w.t.queue.work()
    expect(w.t.mailer.outbox.map((m) => m.subject)).toEqual(['Alex docs has a new form response', 'Alex docs has a new form response'])
  })

  it('sends no email when the owner turns it off', async () => {
    const w = await world()
    expect(await w.alex.api.setNotifications({ params: { id: w.site.id }, body: { email: false } })).toEqual({ email: false })
    await w.respond('hi')
    clock.travel(DIGEST_DELAY + 1000)
    await w.t.queue.work()
    expect(w.t.mailer.outbox).toHaveLength(0)
  })

  it('keeps settings to the site owner', async () => {
    const w = await world()
    const eve = await w.t.user('eve@example.com', { verified: true })
    await expect(eve.api.notifications({ params: { id: w.site.id } })).rejects.toMatchObject({ status: 404 })
  })
})
