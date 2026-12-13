import { describe, expect, it } from 'vitest'
import { writeZip } from '../../../packages/import/src/zip.ts'
import { buildSite, httpSites } from '../../../packages/publish/src/index.ts'
import { MemoryFileSystem, Vault } from '../../../packages/vault/src/index.ts'
import { createDomainsStore, domainsModule, normalizeDomain, type Resolver } from './domains.ts'
import { ALL_ENTITLED, type Entitlements } from './features.ts'
import { createSitesStore } from './sites.ts'
import { API, testApp } from './testing.ts'

/** DNS as a table the test fills in. `connect` adds both records the app asks for. */
function fakeDns() {
  const txt = new Map<string, string[]>()
  const cname = new Map<string, string[]>()
  const addrs = new Map<string, string[]>([['cname.sites.test', ['203.0.113.7']]])
  const resolver: Resolver = { txt: async (n) => txt.get(n) ?? [], cname: async (n) => cname.get(n) ?? [], addresses: async (n) => addrs.get(n) ?? [] }
  const connect = (domain: string, proof: string) => {
    cname.set(domain, ['cname.sites.test'])
    txt.set(`_hatch.${domain}`, [proof])
  }
  return { txt, cname, addrs, resolver, connect }
}

/** Plans where the test decides who has custom domains */
function fakePlans() {
  const paid = new Set<string>()
  const plans: Entitlements = { enforced: true, has: (uid, f) => f !== 'domains' || paid.has(uid), limit: (uid, f, k) => ALL_ENTITLED.limit(uid, f, k) }
  return { paid, plans }
}

async function setup(plans: Entitlements = ALL_ENTITLED) {
  const dns = fakeDns()
  const t = await testApp(({ db, blobs }) => ({ sites: createSitesStore(db, blobs), sitesHost: 'sites.test', domains: createDomainsStore(db), resolver: dns.resolver, plans }))
  const user = async (email: string) => {
    const c = await t.user(email)
    return Object.assign(httpSites(c.request, API), { id: async () => ((await (await c.request('/api/me')).json()) as { user: { id: string } }).user.id })
  }
  return { user, visit: t.visit, dns, db: t.db }
}

async function zip() {
  const v = await Vault.open(new MemoryFileSystem({ 'Blog/index.md': '# Hello\n\nMy own domain.\n' }))
  return writeZip(Object.fromEntries((await buildSite(v, { title: 'Blog', kind: 'docs', folders: ['Blog'] })).files))
}

describe('custom domains', () => {
  it('cleans up what people type and refuses hosts that can’t be theirs', () => {
    const own = ['localhost:8787', 'sites.test', 'app.hatch.dev']
    expect(normalizeDomain('https://Blog.Example.com/posts?x=1', own)).toBe('blog.example.com')
    expect(normalizeDomain('blog.example.com.', own)).toBe('blog.example.com')
    expect(normalizeDomain('bücher.example.com', own)).toBe('xn--bcher-kva.example.com')
    for (const bad of [
      '',
      'example',
      '127.0.0.1',
      '[::1]',
      'localhost',
      'a.sites.test',
      'sites.test',
      'app.hatch.dev',
      'x.localhost',
      'user@example.com',
      'exa mple.com',
      '-bad.example.com',
      'foo.test',
    ])
      expect(normalizeDomain(bad, own), bad).toBeNull()
  })

  it('serves a site on its own domain once the owner proves it’s theirs', async () => {
    const { user, visit, dns } = await setup()
    const alex = await user('alex@example.com')
    const site = await alex.create('alex-blog', 'Blog')
    await alex.deploy(site.id, await zip())

    const added = await alex.setDomain(site.id, 'Blog.Alex.dev')
    expect(added).toMatchObject({ domain: 'blog.alex.dev', verified: false, pointing: false, addresses: ['203.0.113.7'] })
    expect(added.records[0]).toEqual({ type: 'CNAME', name: 'blog.alex.dev', value: 'cname.sites.test' })
    const proof = added.records[1]!
    expect(proof.name).toBe('_hatch.blog.alex.dev')

    // Not proven yet: no certificate, nothing served there, the old address still works
    expect((await visit('http://localhost:8787/tls/ask?domain=blog.alex.dev')).status).toBe(404)
    expect((await visit('http://blog.alex.dev/')).status).toBe(404)
    expect((await visit('http://alex-blog.sites.test/')).status).toBe(200)

    // Proof alone doesn't move the site: it would send visitors somewhere that doesn't answer yet
    dns.txt.set(proof.name, [proof.value])
    expect(await alex.checkDomain(site.id)).toMatchObject({ verified: false, proof: true, pointing: false })
    // Pointing alone isn't proof
    dns.txt.delete(proof.name)
    dns.cname.set('blog.alex.dev', ['cname.sites.test'])
    expect(await alex.checkDomain(site.id)).toMatchObject({ verified: false, proof: false, pointing: true })
    dns.txt.set(proof.name, [proof.value])
    expect(await alex.checkDomain(site.id)).toMatchObject({ verified: true, proof: true, pointing: true })

    expect((await visit('http://localhost:8787/tls/ask?domain=blog.alex.dev')).status).toBe(200)
    // Only Caddy may ask: a request that came in through the proxy can't probe for sites
    expect((await visit('http://localhost:8787/tls/ask?domain=blog.alex.dev', { headers: { 'x-forwarded-for': '203.0.113.9' } })).status).toBe(404)
    const home = await visit('http://blog.alex.dev/')
    expect(home.status).toBe(200)
    expect(await home.text()).toContain('My own domain.')
    expect(home.headers.get('content-security-policy')).toContain("script-src 'self'")
    // The old address moves visitors over, path and all
    const moved = await visit('http://alex-blog.sites.test/docs/?a=1')
    expect(moved.status).toBe(301)
    expect(moved.headers.get('location')).toBe('http://blog.alex.dev/docs/?a=1')
    expect((await alex.list())[0]!.url).toBe('http://blog.alex.dev/')
    // The API never answers on a site's domain, and its HSTS covers that host only
    expect((await visit('http://blog.alex.dev/api/sites')).status).toBe(404)
    expect(home.headers.get('strict-transport-security')).toBe('max-age=86400')
    expect((await visit('http://blog.alex.dev./')).status).toBe(200)
    // Hosts Caddy passes on from its catch-all that aren't a proven domain never reach the API
    expect((await visit('http://stranger.example.org/api/sites', { headers: { 'x-hatch-own-domain': '1' } })).status).toBe(404)

    // Removing the domain puts the site back on its own address
    await alex.removeDomain(site.id)
    expect(await (await visit('http://blog.alex.dev/')).text()).not.toContain('My own domain.')
    expect((await visit('http://alex-blog.sites.test/')).status).toBe(200)
    expect((await visit('http://localhost:8787/tls/ask?domain=blog.alex.dev')).status).toBe(404)
  })

  it('gives a domain to whoever proves it, and only its owner can change it', async () => {
    const { user, dns, visit } = await setup()
    const alex = await user('alex@example.com')
    const sam = await user('sam@example.com')
    const a = await alex.create('alex-blog', 'Blog')
    await alex.deploy(a.id, await zip())
    const s = await sam.create('sam-blog', 'Blog')

    // Sam claims Alex's domain first. An unproven claim doesn't keep Alex out.
    const squat = await sam.setDomain(s.id, 'blog.alex.dev')
    const added = await alex.setDomain(a.id, 'blog.alex.dev')
    expect(squat.records[1]!.value).not.toBe(added.records[1]!.value)
    dns.connect('blog.alex.dev', added.records[1]!.value)
    expect((await alex.checkDomain(a.id)).verified).toBe(true)
    // Sam's token never matches Alex's record
    expect((await sam.checkDomain(s.id)).verified).toBe(false)
    expect(await (await visit('http://blog.alex.dev/')).text()).toContain('My own domain.')

    // The domain changes hands: its new owner proves it, and Alex's site goes back to its Hatch address
    dns.connect('blog.alex.dev', squat.records[1]!.value)
    expect((await sam.checkDomain(s.id)).verified).toBe(true)
    expect((await alex.domain(a.id))!.verified).toBe(false)
    expect((await visit('http://alex-blog.sites.test/')).status).toBe(200)

    await expect(sam.domain(a.id)).rejects.toThrow(/No such site/)
    await expect(sam.setDomain(a.id, 'evil.example.com')).rejects.toThrow(/No such site/)
    await expect(sam.removeDomain(a.id)).rejects.toThrow(/No such site/)
    for (const bad of ['x.sites.test', 'intranet.corp', 'nas.home.arpa']) await expect(alex.setDomain(a.id, bad)).rejects.toThrow(/domain you own/)
  })

  it('counts a check only for the domain it looked up, not one swapped in while it waited', async () => {
    const { user, dns, visit } = await setup()
    const alex = await user('alex@example.com')
    const sam = await user('sam@example.com')
    const a = await alex.create('alex-blog', 'Blog')
    await alex.deploy(a.id, await zip())
    const s = await sam.create('sam-blog', 'Blog')
    dns.connect('blog.alex.dev', (await alex.setDomain(a.id, 'blog.alex.dev')).records[1]!.value)
    expect((await alex.checkDomain(a.id)).verified).toBe(true)
    // Sam proves a domain of his own, with DNS that answers slowly
    dns.connect('blog.sam.dev', (await sam.setDomain(s.id, 'blog.sam.dev')).records[1]!.value)
    let answer!: () => void
    const slow = new Promise<void>((r) => {
      answer = r
    })
    const txt = dns.resolver.txt
    dns.resolver.txt = async (n) => (n === '_hatch.blog.sam.dev' ? slow.then(() => txt(n)) : txt(n))
    const checking = sam.checkDomain(s.id)
    await new Promise((r) => {
      setTimeout(r, 20)
    })
    // While it waits, his site switches to Alex's domain
    expect((await sam.setDomain(s.id, 'blog.alex.dev')).verified).toBe(false)
    answer()
    await checking.catch(() => null)
    expect((await sam.domain(s.id))!.verified).toBe(false)
    expect((await alex.domain(a.id))!.verified).toBe(true)
    expect(await (await visit('http://blog.alex.dev/')).text()).toContain('My own domain.')
  })

  it('drops a domain whose records are gone, after two daily checks', async () => {
    const { db, dns, user } = await setup()
    await user('alex@example.com')
    const store = createDomainsStore(db)
    const mod = domainsModule(store, { own: [], target: 'cname.sites.test', resolver: dns.resolver })
    db.prepare(`insert into site (id, user_id, slug, title, link_key) select 'site-1', id, 'alex-blog', 'Blog', 'k' from user limit 1`).run()
    const d = store.set('site-1', 'blog.alex.dev')
    dns.connect('blog.alex.dev', `hatch-verify=${d.token}`)
    store.checked(d, true)
    const later = Date.now() + 25 * 60 * 60_000
    await mod.recheck(later)
    expect(store.site('blog.alex.dev')).not.toBeNull()
    // The domain lapses. One bad day isn't enough, two are.
    dns.txt.clear()
    dns.cname.clear()
    await mod.recheck(later + 25 * 60 * 60_000)
    expect(store.site('blog.alex.dev')).not.toBeNull()
    await mod.recheck(later + 50 * 60 * 60_000)
    expect(store.site('blog.alex.dev')).toBeNull()
  })

  it('goes with its site', async () => {
    const { user, visit, dns } = await setup()
    const alex = await user('alex@example.com')
    const site = await alex.create('alex-blog', 'Blog')
    await alex.deploy(site.id, await zip())
    const added = await alex.setDomain(site.id, 'blog.alex.dev')
    dns.connect('blog.alex.dev', added.records[1]!.value)
    await alex.checkDomain(site.id)
    await alex.remove(site.id)
    expect(await (await visit('http://blog.alex.dev/')).text()).not.toContain('My own domain.')
    expect((await visit('http://localhost:8787/tls/ask?domain=blog.alex.dev')).status).toBe(404)
  })

  it('needs a plan with custom domains, and moves back when the plan ends', async () => {
    const { paid, plans } = fakePlans()
    const { user, visit, dns } = await setup(plans)
    const alex = await user('alex@example.com')
    const site = await alex.create('alex-blog', 'Blog')
    await alex.deploy(site.id, await zip())
    await expect(alex.setDomain(site.id, 'blog.alex.dev')).rejects.toMatchObject({ code: 'plan' })

    paid.add(await alex.id())
    const added = await alex.setDomain(site.id, 'blog.alex.dev')
    dns.connect('blog.alex.dev', added.records[1]!.value)
    expect((await alex.checkDomain(site.id)).verified).toBe(true)
    expect((await visit('http://blog.alex.dev/')).status).toBe(200)

    // The plan lapses: the site goes back to its Hatch address, and the domain keeps its proof for when it's back
    paid.clear()
    expect(await (await visit('http://blog.alex.dev/')).text()).not.toContain('My own domain.')
    expect((await visit('http://localhost:8787/tls/ask?domain=blog.alex.dev')).status).toBe(404)
    expect((await visit('http://alex-blog.sites.test/')).status).toBe(200)
    expect((await alex.list())[0]!.url).toBe('http://alex-blog.sites.test/')
    await expect(alex.checkDomain(site.id)).rejects.toMatchObject({ code: 'plan' })
  })
})
