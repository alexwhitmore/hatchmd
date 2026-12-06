import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { writeZip } from '../../../packages/import/src/zip.ts'
import { buildSite, httpSites } from '../../../packages/publish/src/index.ts'
import { MemoryFileSystem, Vault } from '../../../packages/vault/src/index.ts'
import { createFormsStore } from './forms.ts'
import { createSitesStore } from './sites.ts'
import { migrate } from './auth.ts'
import { SEALED_FOR, sealer } from './sealed.ts'
import { testApp } from './testing.ts'
import { guardedLookup, publicAddress } from '@hatch/net'
import { deliver, DeliveryError, webhookProblem } from './webhooks.ts'

describe('webhook addresses', () => {
  it('only reach the public internet', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.20.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      '::',
      'fe80::1',
      'fd00::1',
      '::ffff:10.0.0.1',
      '::ffff:a00:1',
      '::ffff:127.0.0.1',
      '224.0.0.1',
      'fec0::1',
      '::a00:1',
      '64:ff9b::a00:1',
      '2001:db8::1',
      '2002:a00:1::1',
      '100::1',
    ])
      expect(publicAddress(ip), ip).toBe(false)
    for (const ip of ['1.1.1.1', '8.8.8.8', '2606:4700:4700::1111', '::ffff:1.1.1.1']) expect(publicAddress(ip), ip).toBe(true)
    expect(webhookProblem('https://hooks.example.com/hatch')).toBeNull()
    for (const bad of [
      'http://hooks.example.com/',
      'https://localhost/',
      'https://127.0.0.1/',
      'https://[::1]/',
      'https://169.254.169.254/latest',
      'https://user:pw@example.com/',
      'https://intranet/',
      'https://printer.local/',
      'https://hooks.example.com:8443/',
      'nope',
    ])
      expect(webhookProblem(bad), bad).not.toBeNull()
  })

  it('refuses a name that resolves somewhere private, before connecting', async () => {
    await expect(deliver('https://localhost./x', '{}', {})).rejects.toThrow()
    const resolveTo =
      (...ips: string[]) =>
      (_host: string, _o: unknown, cb: (e: Error | null, a: { address: string; family: number }[]) => void) =>
        cb(
          null,
          ips.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
        )
    const look = (...ips: string[]) =>
      new Promise<string>((resolve, reject) => {
        guardedLookup(resolveTo(...ips))('hooks.example.com', {}, (e, address) => (e ? reject(e) : resolve(address as string)))
      })
    await expect(look('127.0.0.1')).rejects.toThrow()
    await expect(look('169.254.169.254')).rejects.toThrow()
    await expect(look('1.1.1.1', '10.0.0.1')).rejects.toThrow()
    await expect(look()).rejects.toThrow()
    expect(await look('1.1.1.1')).toBe('1.1.1.1')
  })
})

describe('form webhooks', () => {
  it('posts each new response, signed, and the owner can test, change and remove it', async () => {
    const sent: { url: string; body: string; headers: Record<string, string> }[] = []
    let fail: Error | null = null
    const t = await testApp(({ db, blobs }) => ({
      sites: createSitesStore(db, blobs),
      sitesHost: 'sites.test',
      forms: createFormsStore(db, blobs, {
        deliver: async (url, body, headers) => {
          if (fail) throw fail
          sent.push({ url, body, headers })
        },
      }),
    }))
    const alex = await t.user('alex@example.com')
    const sites = httpSites(alex.request, 'http://localhost:8787')
    const site = await sites.create('acme', 'Acme')
    const built = await buildSite(await Vault.open(new MemoryFileSystem({ 'S/index.md': '# Acme\n\n```form\ntitle: Say hi\nfolder: Leads\nfields:\n  - Name*\n```\n' })), {
      title: 'Acme',
      kind: 'docs',
      folders: ['S'],
      hosted: 'acme',
    })
    await sites.deploy(site.id, writeZip(Object.fromEntries(built.files)))
    const params = { id: site.id }
    const send = (name: string) =>
      t.visit('http://acme.sites.test/__form', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'http://acme.sites.test' },
        body: `_form=say-hi&name=${name}`,
      })

    // No address: nothing is queued
    await send('Before')
    await t.queue.work()
    expect(sent).toEqual([])

    await expect(alex.api.setWebhook({ params, body: { url: 'https://10.0.0.5/hook' } })).rejects.toMatchObject({ status: 400 })
    const set = await alex.api.setWebhook({ params, body: { url: 'https://hooks.example.com/hatch' } })
    expect(set.webhook.secret).toMatch(/^whsec_/)
    expect(await alex.api.testWebhook({ params })).toEqual({ ok: true })
    expect(JSON.parse(sent.at(-1)!.body)).toMatchObject({ type: 'form.response', test: true })

    await send('Sam')
    await t.queue.work()
    const hit = sent.at(-1)!
    expect(hit.url).toBe('https://hooks.example.com/hatch')
    expect(JSON.parse(hit.body)).toMatchObject({ type: 'form.response', site: { slug: 'acme' }, form: { id: 'say-hi' }, values: { name: 'Sam' } })
    const want = createHmac('sha256', set.webhook.secret).update(`${hit.headers['x-hatch-timestamp']}.${hit.body}`).digest('hex')
    expect(hit.headers['x-hatch-signature']).toBe(`sha256=${want}`)

    // A new address keeps the secret
    const moved = await alex.api.setWebhook({ params, body: { url: 'https://hooks.example.com/v2' } })
    expect(moved.webhook.secret).toBe(set.webhook.secret)

    // A failing receiver gets told the reason on a test
    fail = new DeliveryError('The address answered 500')
    await expect(alex.api.testWebhook({ params })).rejects.toThrow('500')
    // Anything else says nothing about the server's network
    fail = new Error('connect ECONNREFUSED 10.0.0.7:22')
    await expect(alex.api.testWebhook({ params })).rejects.toThrow('couldn’t be reached')
    // A refusal ends the job at once, and nothing is left in the failed jobs
    fail = new DeliveryError('The address answered 410', true)
    await send('Gone')
    await t.queue.work()
    expect(t.db.prepare('select count(*) as n from job').get()).toEqual({ n: 0 })
    fail = null

    // Setting and removing it shows in the site's activity
    const { events } = await alex.api.siteActivity({ params })
    expect(events.filter((e) => e.action === 'site.webhook').map((e) => e.detail)).toEqual(['hooks.example.com', 'hooks.example.com'])

    // The site list has the address but not the secret
    const listed = (await sites.list()).find((x) => x.id === site.id)!
    expect(listed.webhook).toEqual({ url: 'https://hooks.example.com/v2' })
    expect((await sites.webhook(site.id))?.secret).toBe(set.webhook.secret)

    // The database holds it sealed, bound to its site: a copy of the file doesn't give it away
    const stored = () => (t.db.prepare('select secret from site_webhook where site_id = ?').get(site.id) as { secret: string }).secret
    expect(stored()).toMatch(/^sealed:v1:/)
    expect(stored()).not.toContain(set.webhook.secret.slice(6))
    // A row written before sealing still reads, and is sealed at the next start
    t.db.prepare('update site_webhook set secret = ? where site_id = ?').run(set.webhook.secret, site.id)
    expect((await sites.webhook(site.id))?.secret).toBe(set.webhook.secret)
    await migrate(t.auth)
    expect(stored()).toMatch(/^sealed:v1:/)
    expect((await sites.webhook(site.id))?.secret).toBe(set.webhook.secret)
    // Under another auth secret it won't open: the site list and responses still work, nothing goes out unsigned,
    // and the owner gets a new secret when they come to copy it
    t.db.prepare('update site_webhook set secret = ? where site_id = ?').run(sealer('another-auth-secret', SEALED_FOR.webhooks).seal(set.webhook.secret, site.id), site.id)
    expect((await sites.list()).find((x) => x.id === site.id)!.webhook).toEqual({ url: 'https://hooks.example.com/v2' })
    sent.length = 0
    expect((await send('Lost')).status).toBeLessThan(400)
    await t.queue.work()
    expect(sent).toEqual([])
    const renewed = (await sites.webhook(site.id))!.secret
    expect(renewed).toMatch(/^whsec_/)
    expect(renewed).not.toBe(set.webhook.secret)
    expect((await sites.webhook(site.id))!.secret).toBe(renewed)

    // Only the owner sees or changes it
    const eve = await t.user('eve@example.com')
    await expect(eve.api.webhook({ params })).rejects.toMatchObject({ status: 404 })

    expect(await alex.api.removeWebhook({ params })).toEqual({ ok: true })
    const before = sent.length
    await send('After')
    await t.queue.work()
    expect(sent.length).toBe(before)
  })
})
