import { describe, expect, it } from 'vitest'
import { writeZip } from '../../../packages/import/src/zip.ts'
import { buildSite, httpCareers, httpForms, httpNewsletter, httpSites, remoteVotes } from '../../../packages/publish/src/index.ts'
import { MemoryFileSystem, moveWithLinks, Vault } from '../../../packages/vault/src/index.ts'
import { testApp } from './testing.ts'
import { clock } from './clock.ts'
import { createSitesStore, viewerCookie } from './sites.ts'
import { prefersMarkdown } from './negotiate.ts'
import { createNewsletterStore } from './newsletter.ts'
import { createCareersStore } from './careers.ts'
import { createFormsStore } from './forms.ts'
import { createVotesStore } from './votes.ts'

async function setup(opts: { sitesHost?: string } = {}) {
  const t = await testApp(({ db, blobs }) => ({
    sites: createSitesStore(db, blobs),
    sitesHost: opts.sitesHost ?? '',
    newsletter: createNewsletterStore(db),
    careers: createCareersStore(db, blobs),
    forms: createFormsStore(db, blobs),
    votes: createVotesStore(db),
  }))
  return { user: (email: string) => t.user(email), browser: t.browser, mailer: t.mailer, app: t.app, verify: t.verify, queue: t.queue }
}

async function zipOfSite() {
  const v = await Vault.open(new MemoryFileSystem({ 'Docs/index.md': '# Welcome\n\nHello there.\n', 'Docs/Guide.md': '# Guide\n\nSteps.\n' }))
  const { files } = await buildSite(v, { title: 'Docs', kind: 'docs', folders: ['Docs'] })
  return writeZip(Object.fromEntries(files))
}

describe('published sites', () => {
  it('publishes a site and serves it to anyone', async () => {
    const { user, browser } = await setup()
    const alex = await user('alex@example.com')
    const sites = httpSites(alex.request, 'http://localhost:8787')
    const site = await sites.create('alex-docs', 'Docs')
    await expect(sites.create('alex-docs', 'Again')).rejects.toThrow(/taken/)
    await expect(sites.create('API', 'x')).rejects.toThrow()
    const deployed = await sites.deploy(site.id, await zipOfSite())
    expect(deployed.files).toBeGreaterThan(3)
    const view = browser()
    const home = await view('/s/alex-docs/')
    expect(home.status).toBe(200)
    expect(home.headers.get('content-security-policy')).toContain("script-src 'self'")
    expect(await home.text()).toContain('Hello there.')
    expect((await view('/s/alex-docs/guide/')).status).toBe(200)
    expect((await view('/s/alex-docs/guide')).status).toBe(200)
    // An old .html address moves to the clean one for good
    const old = await view('/s/alex-docs/guide.html?x=1')
    expect(old.status).toBe(301)
    expect(old.headers.get('location')).toBe('/s/alex-docs/guide/?x=1')
    expect((await view('/s/alex-docs/nope.html')).status).toBe(404)
    const missing = await view('/s/alex-docs/nope/')
    expect(missing.status).toBe(404)
    expect(await missing.text()).toContain('<base href="/s/alex-docs/">')
  })

  it('gives a docs page as Markdown to an agent that asks for it, at the same address', async () => {
    const { user, browser } = await setup()
    const alex = await user('alex@example.com')
    const sites = httpSites(alex.request, 'http://localhost:8787')
    const site = await sites.create('alex-docs', 'Docs')
    await sites.deploy(site.id, await zipOfSite())
    const view = browser()
    const page = await view('/s/alex-docs/guide/', { headers: { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' } })
    expect(page.headers.get('content-type')).toContain('text/html')
    expect(page.headers.get('vary')).toBe('accept')
    for (const accept of ['text/markdown', 'text/markdown, text/html, */*', 'text/html;q=0.5, text/markdown']) {
      const md = await view('/s/alex-docs/guide/', { headers: { accept } })
      expect(md.headers.get('content-type')).toContain('text/markdown')
      expect(await md.text()).toContain('# Guide')
    }
    expect((await view('/s/alex-docs/', { headers: { accept: 'text/markdown' } })).headers.get('content-type')).toContain('text/markdown')
    // Wildcards and HTML ranked first get the page
    for (const accept of ['*/*', 'text/html, text/markdown;q=0.1']) expect((await view('/s/alex-docs/guide/', { headers: { accept } })).headers.get('content-type')).toContain('text/html')
  })

  it('reads Accept the way agents and browsers send it', () => {
    expect(prefersMarkdown(undefined)).toBe(false)
    expect(prefersMarkdown('text/markdown;q=0')).toBe(false)
    expect(prefersMarkdown('text/x-markdown')).toBe(true)
    expect(prefersMarkdown('text/*, text/markdown;q=0.9')).toBe(false)
  })

  it("sends a renamed or moved note's old address to its new one with a real 301", async () => {
    const { user, browser } = await setup()
    const alex = await user('alex@example.com')
    const sites = httpSites(alex.request, 'http://localhost:8787')
    const site = await sites.create('alex-moved', 'Docs')
    const v = await Vault.open(new MemoryFileSystem({ 'Docs/index.md': '# Welcome\n', 'Docs/Guide.md': '# Guide\n', 'Docs/Old/Deep.md': '# Deep\n' }))
    await moveWithLinks(v, 'Docs/Guide.md', 'Docs/Handbook.md')
    await moveWithLinks(v, 'Docs/Old', 'Docs/New')
    const { files } = await buildSite(v, { title: 'Docs', kind: 'blog', folders: ['Docs'], redirects: [{ from: '/ext', to: 'https://example.com/x' }] })
    await sites.deploy(site.id, writeZip(Object.fromEntries(files)))
    const view = browser()
    // Never a 301 off to another site from the app's own origin: the page that says where it went
    expect((await view('/s/alex-moved/ext/')).status).toBe(200)
    for (const [from, to] of [
      ['docs/guide/', 'docs/handbook/'],
      ['docs/guide', 'docs/handbook/'],
      ['docs/old/deep/', 'docs/new/deep/'],
    ]) {
      const r = await view(`/s/alex-moved/${from}`)
      expect([from, r.status, r.headers.get('location')]).toEqual([from, 301, `/s/alex-moved/${to}`])
      expect(r.headers.get('cache-control')).toBe('public, no-cache')
    }
    expect((await view('/s/alex-moved/docs/handbook/')).status).toBe(200)
  })

  it('without a sites domain, sites are sandboxed and only public', async () => {
    const { user, browser } = await setup()
    const alex = await user('alex@example.com')
    const sites = httpSites(alex.request, 'http://localhost:8787')
    const site = await sites.create('alex-sb', 'Docs')
    await sites.deploy(site.id, await zipOfSite())
    const home = await browser()('/s/alex-sb/')
    expect(home.headers.get('content-security-policy')).toContain('sandbox allow-scripts')
    expect(home.headers.get('content-security-policy')).not.toContain('allow-same-origin')
    expect((await browser()('/s/alex-sb/search.json')).headers.get('access-control-allow-origin')).toBe('*')
    await expect(sites.update(site.id, { visibility: 'link' })).rejects.toThrow(/own domain/)
    expect((await sites.list())[0]!.url).toBe('http://localhost:8787/s/alex-sb/')
  })

  it('lets an API reference call only the plain origins its build lists', async () => {
    const { user, browser } = await setup({ sitesHost: 'sites.test' })
    const alex = await user('alex@example.com')
    const sites = httpSites(alex.request, 'http://localhost:8787')
    const site = await sites.create('alex-api', 'Docs')
    const v = await Vault.open(new MemoryFileSystem({ 'Docs/index.md': '# Welcome\n' }))
    const { files } = await buildSite(v, { title: 'Docs', kind: 'docs', folders: ['Docs'] })
    // A site writes its own files: one that tries to slip another directive in gets only the plain origin through
    files.set('api-connect.json', new TextEncoder().encode(JSON.stringify(['https://api.acme.dev', 'https://x.dev; script-src *', 'javascript:alert(1)', 'https:', 'http:', 'data:'])))
    await sites.deploy(site.id, writeZip(Object.fromEntries(files)))
    const csp = (await browser()('http://alex-api.sites.test/')).headers.get('content-security-policy')!
    // https: alone isn't the set a tryAnyServer build writes, so it stays out
    expect(csp).toContain("connect-src 'self' https://api.acme.dev;")
    expect(csp).not.toContain('x.dev')
    expect(csp).not.toContain('https: data:')
    expect(csp).not.toContain('javascript:')
  })

  it('with a sites domain, each site has its own origin and the API stays away', async () => {
    const { user, browser } = await setup({ sitesHost: 'sites.test' })
    const alex = await user('alex@example.com')
    const sites = httpSites(alex.request, 'http://localhost:8787')
    const site = await sites.create('alex-own', 'Docs')
    await sites.deploy(site.id, await zipOfSite())
    expect((await sites.list())[0]!.url).toBe('http://alex-own.sites.test/')
    const v = browser()
    const home = await v('http://alex-own.sites.test/')
    expect(home.status).toBe(200)
    expect(home.headers.get('content-security-policy')).not.toContain('sandbox')
    expect((await v('http://alex-own.sites.test/api/me')).status).toBe(404)
    expect((await v('http://sites.test/api/me')).status).toBe(404)
    expect((await v('http://nope.sites.test/')).status).toBe(404)
    // old path links move to the site's origin
    expect((await v('/s/alex-own/guide/')).headers.get('location')).toBe('http://alex-own.sites.test/guide/')
    // every old path moves, there or not, so it can't be used to find which sites exist
    expect((await v('/s/nope/')).headers.get('location')).toBe('http://nope.sites.test/')
    // Caddy only gets certificates for real sites
    expect((await v('/tls/ask?domain=alex-own.sites.test')).status).toBe(200)
    expect((await v('/tls/ask?domain=ALEX-OWN.sites.test')).status).toBe(200)
    expect((await v('/tls/ask?domain=nope.sites.test')).status).toBe(404)
    expect((await v('/tls/ask?domain=alex-own.evil.test')).status).toBe(404)
    expect((await v('/tls/ask?domain=sites.test')).status).toBe(404)
  })

  it('names the viewer cookie __Host- on a site’s own HTTPS origin, so other subdomains can’t shadow it', () => {
    expect(viewerCookie('abcdef1234', true, '/')).toBe('__Host-hs_abcdef12')
    // Over plain HTTP (local runs) or under a path, the prefix isn't allowed
    expect(viewerCookie('abcdef1234', false, '/')).toBe('hs_abcdef12')
    expect(viewerCookie('abcdef1234', true, '/s/blog/')).toBe('hs_abcdef12')
  })

  it('link sites need the secret link once, then a cookie for that site only', async () => {
    const { user, browser } = await setup({ sitesHost: 'sites.test' })
    const alex = await user('alex@example.com')
    const sites = httpSites(alex.request, 'http://localhost:8787')
    let site = await sites.create('secret-plans', 'Plans')
    await sites.deploy(site.id, await zipOfSite())
    site = await sites.update(site.id, { visibility: 'link' })
    const H = 'http://secret-plans.sites.test'
    const stranger = browser()
    const denied = await stranger(`${H}/`)
    const missing = await stranger('http://no-such-site.sites.test/')
    expect(denied.status).toBe(404)
    // A private site looks exactly like a missing one
    expect(await denied.text()).toBe(await missing.text())
    expect((await stranger(`${H}/?key=wrong-key-wrong-key-xx`)).status).toBe(404)
    expect((await stranger(`${H}/?key=%E2%9C%93`)).status).toBe(404)
    expect((await stranger(`${H}/%E0%A4%A`)).status).toBe(404)
    expect((await stranger(`${H}/__signin`)).status).toBe(404)
    const friend = browser()
    const first = await friend(`${H}/?key=${site.key}`)
    expect(first.status).toBe(302)
    expect(first.headers.get('set-cookie')).not.toContain(site.key)
    expect((await friend(`${H}/guide/`)).status).toBe(200)
    // The secret link only ever sends people to a page on this site
    for (const path of ['//evil.example/', '/%2Fevil.example/', '/%2F%2Fevil.example/', '/\\evil.example/', '/%5Cevil.example/']) {
      const hop = await browser()(`${H}${path}?key=${site.key}`)
      expect(hop.status).toBe(302)
      expect(hop.headers.get('location')).toMatch(/^\/(?![/\\])/)
    }
    // a new key cuts off old links
    site = await sites.update(site.id, { newKey: true })
    expect((await friend(`${H}/`)).status).toBe(404)
  })

  it('invite sites email a one-time link to invited people, and tell nobody anything', async () => {
    const { user, browser, mailer } = await setup({ sitesHost: 'sites.test' })
    const alex = await user('alex@example.com')
    const sites = httpSites(alex.request, 'http://localhost:8787')
    let site = await sites.create('team-notes', 'Team')
    await sites.deploy(site.id, await zipOfSite())
    site = await sites.update(site.id, { visibility: 'invite', invites: ['Sam@Example.com', 'not an email'] })
    expect(site.invites).toEqual(['sam@example.com'])
    const H = 'http://team-notes.sites.test'
    const ask = (b: ReturnType<typeof browser>, email: string, headers: Record<string, string> = {}) =>
      b(`${H}/__signin`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: H, ...headers }, body: new URLSearchParams({ email }).toString() })
    const sam = browser()
    expect((await sam(`${H}/`)).headers.get('location')).toBe('/__signin')
    const form = await (await sam(`${H}/__signin`)).text()
    expect(form).not.toContain('Team')
    expect(form).not.toContain('password')
    const a = await ask(sam, 'sam@example.com')
    const b = await ask(browser(), 'eve@example.com')
    expect(a.status).toBe(200)
    // Same page whether or not the email was invited
    expect(await a.text()).toBe(await b.text())
    expect(mailer.outbox.map((m) => m.to)).toEqual(['sam@example.com'])
    const link = /https?:\/\/\S+/.exec(mailer.outbox[0]!.text)![0]
    expect(link.startsWith(`${H}/__signin/verify?t=`)).toBe(true)
    expect((await sam(link)).status).toBe(302)
    expect((await sam(`${H}/`)).status).toBe(200)
    // one time only
    expect((await browser()(link)).status).toBe(400)
    // the sign-in ends after 30 days, whatever the browser does with the cookie
    clock.travel(clock.days(31))
    expect((await sam(`${H}/`)).status).toBe(302)
    clock.reset()
    expect((await sam(`${H}/`)).status).toBe(200)
    // removing the invite cuts access
    await sites.update(site.id, { invites: [] })
    expect((await sam(`${H}/`)).status).toBe(302)
    // cross-site posts are refused, and asking is rate limited
    expect((await ask(browser(), 'sam@example.com', { origin: 'https://evil.example' })).status).toBe(403)
    expect((await ask(browser(), 'sam@example.com', { origin: 'not an address' })).status).toBe(403)
    for (let i = 0; i < 3; i++) await ask(browser(), 'sam@example.com')
    expect((await ask(browser(), 'sam@example.com')).status).toBe(429)
    // the viewer cookie gives no API access
    expect((await sam('/api/me')).status).toBe(401)
  })

  it('holds a deleted address for its owner, and refuses look-alike official names', async () => {
    const { user } = await setup()
    const alex = await user('alex@example.com')
    const eve = await user('eve@example.com')
    const a = httpSites(alex.request, 'http://localhost:8787')
    const e = httpSites(eve.request, 'http://localhost:8787')
    for (const name of ['support', 'security', 'sign-in', 'help']) await expect(a.create(name, 'x')).rejects.toThrow()
    const site = await a.create('alex-blog', 'Blog')
    await a.remove(site.id)
    await expect(e.create('alex-blog', 'Mine now')).rejects.toThrow(/taken/)
    await a.create('alex-blog', 'Back')
  })

  it('counts real bytes when unzipping, whatever the zip claims', async () => {
    const { user } = await setup()
    const alex = await user('alex@example.com')
    const sites = httpSites(alex.request, 'http://localhost:8787')
    const site = await sites.create('big-site', 'Big')
    // A deflated entry of zeros that claims to be 1 byte
    const { deflateRawSync } = await import('node:zlib')
    const big = deflateRawSync(Buffer.alloc(101 * 1024 * 1024))
    const zip = writeZip({ 'index.html': '<p>hi</p>', 'a.css': 'x' })
    const bomb = withDeflatedEntry(zip, 'a.css', big)
    await expect(sites.deploy(site.id, bomb)).rejects.toThrow(/too large/)
    await expect(sites.deploy(site.id, new Uint8Array([1, 2, 3]))).rejects.toThrow(/site zip/)
  })

  it('rejects uploads with unsafe paths and keeps only web files', async () => {
    const { user, browser } = await setup()
    const alex = await user('alex@example.com')
    const sites = httpSites(alex.request, 'http://localhost:8787')
    const site = await sites.create('odd-site', 'Odd')
    await expect(sites.deploy(site.id, writeZip({ 'a.html': 'x' }))).rejects.toThrow(/index.html/)
    await sites.deploy(
      site.id,
      writeZip({
        'index.html': '<p>hi</p>',
        '../escape.html': 'x',
        '.env': 'SECRET',
        'run.exe': 'MZ',
        'ok.css': 'p{}',
        '.well-known/agent-skills/index.json': '{}',
        '.well-known/agent-skills/.env': 'x',
        '.well-known/other.json': '{}',
      }),
    )
    const view = browser()
    expect((await view('/s/odd-site/ok.css')).status).toBe(200)
    // A docs site's agent skill is served, nothing else under a dot
    expect((await view('/s/odd-site/.well-known/agent-skills/index.json')).status).toBe(200)
    expect((await view('/s/odd-site/.well-known/agent-skills/.env')).status).toBe(404)
    expect((await view('/s/odd-site/.well-known/other.json')).status).toBe(404)
    expect((await view('/s/odd-site/.env')).status).toBe(404)
    expect((await view('/s/odd-site/run.exe')).status).toBe(404)
  })

  it('newsletters: double opt-in, sending a post, one-click unsubscribe', async () => {
    const { queue, user, browser, mailer, verify } = await setup({ sitesHost: 'sites.test' })
    const alex = await user('alex@example.com')
    const sites = httpSites(alex.request, 'http://localhost:8787')
    const nl = httpNewsletter(alex.request)
    const site = await sites.create('alex-blog', 'Alex writes')
    await sites.deploy(site.id, await zipOfSite())
    const H = 'http://alex-blog.sites.test'
    const sub = (email: string, extra: Record<string, string> = {}, headers: Record<string, string> = { origin: H }) =>
      browser()(`${H}/__subscribe`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams({ email, ...extra }).toString() })
    // Off until the owner turns it on
    expect((await sub('sam@example.com')).status).toBe(404)
    await sites.update(site.id, { newsletter: true })
    expect((await sub('sam@example.com')).status).toBe(200)
    expect((await sub('bot@example.com', { website: 'http://spam' })).status).toBe(200)
    expect((await sub('n1<victim@example.com>')).status).toBe(400)
    expect((await sub('eve@example.com', {}, { origin: 'https://evil.example' })).status).toBe(400)
    await new Promise((r) => {
      setTimeout(r, 20)
    })
    expect(mailer.outbox.filter((m) => m.subject.startsWith('Confirm your subscription')).map((m) => m.to)).toEqual(['sam@example.com'])
    expect((await nl.info(site.id)).counts).toEqual({ active: 0, pending: 1, unsubscribed: 0 })
    const mail = {
      subject: 'Hello',
      html: '<p>Hi <a href="javascript:alert(1)">x</a><script>bad()</script></p>' + '<div>'.repeat(5000) + 'deep' + '</div>'.repeat(5000),
      text: 'Hi',
      url: `${H}/hello/`,
      path: 'Blog/hello.md',
    }
    // Sending needs a confirmed address
    await expect(nl.test(site.id, mail)).rejects.toMatchObject({ code: 'unverified' })
    verify('alex@example.com')
    await expect(nl.send(site.id, mail)).rejects.toThrow(/No one/)
    const confirm = /https?:\/\/\S+/.exec(mailer.outbox.find((m) => m.to === 'sam@example.com')!.text)![0]
    // Opening the link (as a mail scanner would) only asks
    expect(await (await browser()(confirm)).text()).toContain('Yes, subscribe')
    expect((await nl.info(site.id)).counts.active).toBe(0)
    expect((await browser()(confirm, { method: 'POST' })).status).toBe(200)
    expect((await browser()(confirm, { method: 'POST' })).status).toBe(400)
    expect((await nl.info(site.id)).counts.active).toBe(1)

    const issue = await nl.send(site.id, mail)
    expect(issue.recipients).toBe(1)
    expect(issue.done).toBe(false)
    await queue.work()
    const sent = mailer.outbox.at(-1)!
    expect(sent.to).toBe('sam@example.com')
    expect(sent.html).not.toContain('javascript:')
    expect(sent.html).not.toContain('<script')
    expect(sent.replyTo).toBeUndefined()
    expect(sent.headers!['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
    expect((await nl.info(site.id)).issues[0]).toMatchObject({ done: true, sent: 1 })
    // Sending the same post twice needs a yes, and issues are spaced out
    await expect(nl.send(site.id, mail)).rejects.toThrow()

    const unsub = /<([^>]+)>/.exec(sent.headers!['List-Unsubscribe']!)![1]!
    // A plain visit (like a link scanner) only shows a button
    expect((await browser()(unsub)).status).toBe(200)
    expect((await nl.info(site.id)).counts.active).toBe(1)
    // The token belongs to this site only
    const other = await sites.create('alex-other', 'Other')
    await sites.deploy(other.id, await zipOfSite())
    expect((await browser()(unsub.replace('alex-blog', 'alex-other'), { method: 'POST' })).status).toBe(404)
    expect((await browser()(unsub, { method: 'POST', body: 'List-Unsubscribe=One-Click', headers: { 'content-type': 'application/x-www-form-urlencoded' } })).status).toBe(200)
    expect((await nl.info(site.id)).counts).toMatchObject({ active: 0, unsubscribed: 1 })
    expect((await browser()(`${H}/__unsubscribe?t=forged.token`)).status).toBe(404)

    // Private sites don't take subscribers, and say nothing about themselves
    await sites.update(site.id, { visibility: 'link' })
    const r = await sub('new@example.com')
    expect(r.status).toBe(404)
    expect(await r.text()).not.toContain('Alex writes')
  })

  it('a confirmation inbox is never flooded', async () => {
    const { user, browser, mailer } = await setup({ sitesHost: 'sites.test' })
    const sites = httpSites((await user('alex@example.com')).request, 'http://localhost:8787')
    const ids = []
    for (const slug of ['flood-a', 'flood-b', 'flood-c']) {
      const s = await sites.create(slug, slug)
      await sites.deploy(s.id, await zipOfSite())
      await sites.update(s.id, { newsletter: true })
      ids.push(slug)
    }
    for (let i = 0; i < 4; i++)
      for (const slug of ids)
        await browser()(`http://${slug}.sites.test/__subscribe`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded', origin: `http://${slug}.sites.test`, 'x-forwarded-for': `10.0.0.${i}` },
          body: 'email=victim%40example.com',
        })
    await new Promise((r) => {
      setTimeout(r, 20)
    })
    expect(mailer.outbox.filter((m) => m.to === 'victim@example.com').length).toBeLessThanOrEqual(5)
  })

  it('careers: takes applications for open roles, checks the resume, and hands them to the owner once', async () => {
    const { user, browser } = await setup({ sitesHost: 'sites.test' })
    const alex = await user('alex@example.com')
    const sites = httpSites(alex.request, 'http://localhost:8787')
    const careers = httpCareers(alex.request)
    const v = await Vault.open(
      new MemoryFileSystem({
        'Jobs/Designer.md': '---\nteam: Design\nquestions:\n  - Why us?\n---\n# Designer\n',
        'Jobs/Old.md': '---\nstatus: closed\n---\n# Old\n',
      }),
    )
    const built = await buildSite(v, { title: 'Jobs', kind: 'careers', folders: ['Jobs'], hosted: 'acme-jobs' })
    const site = await sites.create('acme-jobs', 'Acme jobs')
    await sites.deploy(site.id, writeZip(Object.fromEntries(built.files)))
    const jobs = JSON.parse(new TextDecoder().decode(built.files.get('jobs.json'))).jobs as { id: string; title: string }[]
    const designer = jobs.find((j) => j.title === 'Designer')!.id
    const old = jobs.find((j) => j.title === 'Old')!.id
    const H = 'http://acme-jobs.sites.test'
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 10, 37, 37, 69, 79, 70])
    const apply = (fields: Record<string, string>, file: Uint8Array | null = pdf, headers: Record<string, string> = { origin: H }) => {
      const fd = new FormData()
      for (const [k, val] of Object.entries({ job: designer, name: 'Sam Lee', email: 'sam@example.com', consent: 'yes', q0: 'Because <b>tools</b>', ...fields })) fd.set(k, val)
      if (file) fd.set('resume', new File([file as Uint8Array<ArrayBuffer>], 'cv.pdf', { type: 'application/pdf' }))
      return browser()(`${H}/__apply`, { method: 'POST', headers, body: fd })
    }
    expect((await apply({ job: old })).status).toBe(400)
    expect((await apply({}, new TextEncoder().encode('<html>not a pdf</html>'))).status).toBe(400)
    expect((await apply({ consent: '' })).status).toBe(400)
    expect((await apply({}, pdf, { origin: 'https://evil.example' })).status).toBe(400)
    const ok = await apply({})
    expect(ok.status).toBe(200)
    expect(await ok.text()).toContain('Application sent')
    // A few repeats are kept, more are dropped, and the answer never says which
    for (let i = 0; i < 4; i++) expect(await (await apply({})).text()).toContain('Application sent')
    expect(await careers.list(site.id)).toHaveLength(3)
    for (const a of (await careers.list(site.id)).slice(1)) await careers.remove(site.id, a.id)
    // A PDF header on an HTML page, or any old zip, is not a resume
    const fake = new TextEncoder().encode('%PDF-1.4\n<html><script>alert(1)</script></html>\n%%EOF')
    expect((await apply({ email: 'x@example.com' }, fake)).status).toBe(400)
    expect((await apply({ email: 'x@example.com' }, writeZip({ 'a.txt': 'hi' }))).status).toBe(400)
    expect((await apply({ email: 'y@example.com' }, writeZip({ '[Content_Types].xml': '<x/>', 'word/document.xml': '<w/>' }))).status).toBe(200)
    for (const a of (await careers.list(site.id)).filter((a) => a.email === 'y@example.com')) await careers.remove(site.id, a.id)
    // Names are one line
    expect((await apply({ email: 'z@example.com', name: 'Zed\n# Owned' })).status).toBe(200)
    expect((await careers.list(site.id)).find((a) => a.email === 'z@example.com')!.name).toBe('Zed # Owned')
    for (const a of (await careers.list(site.id)).filter((a) => a.email === 'z@example.com')) await careers.remove(site.id, a.id)
    const list = await careers.list(site.id)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ name: 'Sam Lee', email: 'sam@example.com', jobTitle: 'Designer', answers: [{ question: 'Why us?', answer: 'Because <b>tools</b>' }] })
    expect(list[0]!.resume).toMatchObject({ type: 'application/pdf', size: pdf.length })
    expect(Array.from(await careers.resume(site.id, list[0]!.id))).toEqual(Array.from(pdf))
    // Nobody else can read them
    const eve = httpCareers((await user('eve@example.com')).request)
    await expect(eve.list(site.id)).rejects.toThrow()
    await careers.remove(site.id, list[0]!.id)
    expect(await careers.list(site.id)).toHaveLength(0)
    // Private sites don't take applications
    await sites.update(site.id, { visibility: 'link' })
    expect((await apply({ email: 'new@example.com' })).status).toBe(404)
  })

  it('forms and roadmap votes: submissions are checked against the published form, votes count once per browser', async () => {
    const { user, browser } = await setup({ sitesHost: 'sites.test' })
    const alex = await user('alex@example.com')
    const sites = httpSites(alex.request, 'http://localhost:8787')
    const v = await Vault.open(
      new MemoryFileSystem({
        'R/index.md': '# Roadmap\n',
        'R/Items/Sync.md': '---\nstatus: Planned\n---\n# Sync\n',
        'R/Contact.md': '# Contact\n\n```form\ntitle: Say hi\nfolder: Leads\nfields:\n  - Name*\n  - Plan (Free | Pro)\n  - Note (long)\n```\n',
      }),
    )
    const built = await buildSite(v, { title: 'R', kind: 'roadmap', folders: ['R'], hosted: 'acme-rm', ideas: true })
    const site = await sites.create('acme-rm', 'Acme roadmap')
    await sites.deploy(site.id, writeZip(Object.fromEntries(built.files)))
    const H = 'http://acme-rm.sites.test'
    const post = (b: ReturnType<typeof browser>, path: string, fields: Record<string, string>, extra: Record<string, string> = {}) =>
      b(`${H}${path}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: H, ...extra }, body: new URLSearchParams(fields).toString() })
    const b1 = browser()
    expect((await post(b1, '/__form', { _form: 'say-hi', name: '' })).status).toBe(400)
    expect((await post(b1, '/__form', { _form: 'say-hi', name: 'Sam', plan: 'Enterprise' })).status).toBe(400)
    expect((await post(b1, '/__form', { _form: 'nope', name: 'Sam' })).status).toBe(400)
    expect((await post(b1, '/__form', { _form: 'say-hi', name: 'Sam\nLee', plan: 'Pro', note: 'Hi\nthere', extra: 'dropped' })).status).toBe(200)
    expect((await post(b1, '/__form', { _form: 'ideas', idea: 'Dark mode' })).status).toBe(200)
    const subs = await httpForms(alex.request).list(site.id)
    expect(subs.map((x) => [x.form.id, x.form.folder, x.values])).toEqual([
      ['say-hi', 'Leads', { name: 'Sam Lee', plan: 'Pro', note: 'Hi\nthere' }],
      ['ideas', 'Ideas', { idea: 'Dark mode' }],
    ])
    await expect(httpForms((await user('eve@example.com')).request).list(site.id)).rejects.toThrow()

    const key = JSON.parse(new TextDecoder().decode(built.files.get('roadmap.json'))).items[0].key
    const vote = (b: ReturnType<typeof browser>, extra: Record<string, string> = {}) => post(b, '/__vote', { item: key, ...extra }, { accept: 'application/json' })
    expect((await (await vote(b1)).json()).count).toBe(1)
    expect((await (await vote(b1)).json()).count).toBe(1) // same browser, same vote
    expect((await (await vote(browser())).json()).count).toBe(2)
    expect((await post(b1, '/__vote', { item: 'ffffffffffffffff' }, { accept: 'application/json' })).status).toBe(400)
    expect(await (await browser()(`${H}/__votes`)).json()).toEqual({ [key]: 2 })
    expect((await (await vote(b1, { undo: '1' })).json()).count).toBe(1)
    // Clearing cookies to vote again only goes so far, and other sites can't vote
    for (let i = 0; i < 8; i++) await vote(browser())
    expect((await remoteVotes(alex.request, site.id))[key]).toBeLessThanOrEqual(5)
    expect((await post(browser(), '/__vote', { item: key }, { accept: 'application/json', origin: 'https://evil.example' })).status).toBe(403)
    // A field called "constructor", an empty response, and the honeypot
    expect((await post(b1, '/__form', { _form: 'say-hi', name: '', plan: '' })).status).toBe(400)
    expect((await post(b1, '/__form', { _form: 'say-hi', name: 'Bot', _hp: 'x' })).status).toBe(200)
    // forms.json names vault folders, so it isn't public
    expect((await browser()(`${H}/forms.json`)).status).toBe(404)
  })

  it('roadmap votes: a merged duplicate’s votes count toward the item it went into, once per voter', async () => {
    const { user, browser } = await setup({ sitesHost: 'sites.test' })
    const alex = await user('alex@example.com')
    const sites = httpSites(alex.request, 'http://localhost:8787')
    const site = await sites.create('acme-rm', 'Acme roadmap')
    const notes = (dupe: string) => ({ 'R/index.md': '# Roadmap\n', 'R/Sync.md': '---\nstatus: Planned\n---\n# Sync\n', 'R/Faster sync.md': `---\nstatus: Planned\n${dupe}---\n# Faster sync\n` })
    const deploy = async (dupe: string) => {
      const built = await buildSite(await Vault.open(new MemoryFileSystem(notes(dupe))), { title: 'R', kind: 'roadmap', folders: ['R'], hosted: 'acme-rm' })
      await sites.deploy(site.id, writeZip(Object.fromEntries(built.files)))
      return JSON.parse(new TextDecoder().decode(built.files.get('roadmap.json'))).items as { key: string; title: string; merged?: string[] }[]
    }
    const before = await deploy('')
    const [sync, dupe] = ['Sync', 'Faster sync'].map((t) => before.find((i) => i.title === t)!.key)
    const H = 'http://acme-rm.sites.test'
    const vote = (b: ReturnType<typeof browser>, item: string, extra: Record<string, string> = {}) =>
      b(`${H}/__vote`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', origin: H, accept: 'application/json' },
        body: new URLSearchParams({ item, ...extra }).toString(),
      })
    const [b1, b2, b3] = [browser(), browser(), browser()]
    await vote(b1, sync!)
    await vote(b1, dupe!)
    await vote(b2, dupe!)
    await vote(b3, sync!)
    const after = await deploy('merged: "[[Sync]]"\n')
    expect(after).toEqual([expect.objectContaining({ key: sync, title: 'Sync', merged: [dupe] })])
    // b1 voted for both: three people, three votes
    expect(await (await browser()(`${H}/__votes`)).json()).toEqual({ [sync!]: 3 })
    expect(await remoteVotes(alex.request, site.id)).toEqual({ [sync!]: 3 })
    expect((await vote(b2, dupe!)).status).toBe(400)
    expect((await (await vote(b2, sync!)).json()).count).toBe(3)
    // Taking the vote back takes back the one on the duplicate too
    expect((await (await vote(b2, sync!, { undo: '1' })).json()).count).toBe(2)
  })

  it('lets other sites frame a public roadmap’s embed, and nothing else', async () => {
    const { user, browser } = await setup({ sitesHost: 'sites.test' })
    const alex = await user('alex@example.com')
    const sites = httpSites(alex.request, 'http://localhost:8787')
    const site = await sites.create('acme-rm', 'Acme roadmap')
    const built = await buildSite(await Vault.open(new MemoryFileSystem({ 'R/index.md': '# Roadmap\n', 'R/Sync.md': '---\nstatus: Planned\n---\n# Sync\n' })), {
      title: 'R',
      kind: 'roadmap',
      folders: ['R'],
      hosted: 'acme-rm',
    })
    await sites.deploy(site.id, writeZip(Object.fromEntries(built.files)))
    const get = (path: string) => browser()(`http://acme-rm.sites.test/${path}`)
    const embed = await get('embed.html')
    expect(embed.status).toBe(200)
    expect(embed.headers.get('content-security-policy')).toContain('frame-ancestors *')
    expect(embed.headers.get('x-frame-options')).toBeNull()
    for (const path of ['', 'nope.html']) {
      const res = await get(path)
      expect(res.headers.get('content-security-policy'), path).toContain("frame-ancestors 'none'")
      expect(res.headers.get('x-frame-options'), path).toBe('DENY')
    }
    await sites.update(site.id, { visibility: 'link' })
    expect((await get('embed.html')).headers.get('x-frame-options')).toBe('DENY')
  })

  it('lets any site read a public site’s content API, and nothing else of it', async () => {
    const { user, browser } = await setup({ sitesHost: 'sites.test' })
    const alex = await user('api-owner@example.com')
    const sites = httpSites(alex.request, 'http://localhost:8787')
    const site = await sites.create('notes', 'Notes')
    const built = await buildSite(await Vault.open(new MemoryFileSystem({ 'S/index.md': '# Notes\n\nHi.\n' })), { title: 'Notes', kind: 'docs', folders: ['S'], api: true })
    await sites.deploy(site.id, writeZip(Object.fromEntries(built.files)))
    const get = (path: string) => browser()(`http://notes.sites.test/${path}`)
    const list = await get('api/pages.json')
    expect(list.status).toBe(200)
    expect(list.headers.get('content-type')).toContain('application/json')
    expect(list.headers.get('access-control-allow-origin')).toBe('*')
    expect(((await list.json()) as { pages: unknown[] }).pages).toHaveLength(1)
    expect((await get('api/pages/index.json')).headers.get('access-control-allow-origin')).toBe('*')
    for (const path of ['search.json', '']) expect((await get(path)).headers.get('access-control-allow-origin'), path).toBeNull()
    await sites.update(site.id, { visibility: 'link' })
    expect((await get('api/pages.json')).headers.get('access-control-allow-origin')).toBeNull()
  })

  it('lets a site frame its own demo pages, and no one else', async () => {
    const { user, browser } = await setup({ sitesHost: 'sites.test' })
    const alex = await user('alex@example.com')
    const sites = httpSites(alex.request, 'http://localhost:8787')
    const site = await sites.create('acme-docs', 'Acme docs')
    const vault = await Vault.open(new MemoryFileSystem({ 'D/A.md': '# A\n\n```demo\nsrc: "[[demo/index.html]]"\n```\n', 'D/B.md': '# B\n', 'demo/index.html': '<p>hi</p>' }))
    const built = await buildSite(vault, { title: 'D', kind: 'docs', folders: ['D'], hosted: 'acme-docs' })
    await sites.deploy(site.id, writeZip(Object.fromEntries(built.files)))
    const get = (path: string) => browser()(`http://acme-docs.sites.test/${path}`)
    const frame = await get('frames/demo/index.html')
    expect(frame.status).toBe(200)
    expect(frame.headers.get('content-security-policy')).toContain("frame-ancestors 'self'")
    expect(frame.headers.get('x-frame-options')).toBe('SAMEORIGIN')
    // Opened on its own it still runs walled off
    expect(frame.headers.get('content-security-policy')).toContain('sandbox allow-scripts allow-forms')
    // Sandboxed, the frame has no origin, and Safari matches no 'self' in it: the site's own origin is named so its scripts load
    expect(frame.headers.get('content-security-policy')).toContain("script-src 'self' http://acme-docs.sites.test")
    const page = await get('d/a/')
    expect(page.headers.get('content-security-policy')).toContain("frame-src 'self'")
    expect(page.headers.get('x-frame-options')).toBe('DENY')
  })

  it('lets other sites frame a form’s embed, and its answer when it was sent from there', async () => {
    const { user, browser } = await setup({ sitesHost: 'sites.test' })
    const alex = await user('alex@example.com')
    const sites = httpSites(alex.request, 'http://localhost:8787')
    const site = await sites.create('acme', 'Acme')
    const note = '# Contact\n\n```form\ntitle: Say hi\nfolder: Leads\nfields:\n  - Name*\n```\n'
    const built = await buildSite(await Vault.open(new MemoryFileSystem({ 'S/index.md': '# Acme\n', 'S/Contact.md': note })), { title: 'Acme', kind: 'docs', folders: ['S'], hosted: 'acme' })
    expect(new TextDecoder().decode(built.files.get('embed/form-say-hi.html'))).toContain('action="../__form?embed=1"')
    await sites.deploy(site.id, writeZip(Object.fromEntries(built.files)))
    const H = 'http://acme.sites.test'
    const page = await browser()(`${H}/embed/form-say-hi.html`)
    expect(page.status).toBe(200)
    expect(page.headers.get('x-frame-options')).toBeNull()
    const send = (fields: Record<string, string>, query = '') =>
      browser()(`${H}/__form${query}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: H }, body: new URLSearchParams(fields).toString() })
    const framed = await send({ _form: 'say-hi', name: 'Sam' }, '?embed=1')
    expect(framed.headers.get('content-security-policy')).toContain('frame-ancestors *')
    expect(framed.headers.get('x-frame-options')).toBeNull()
    expect(await framed.text()).toContain('href="/embed/form-say-hi.html"')
    const plain = await send({ _form: 'say-hi', name: 'Ana' })
    expect(plain.headers.get('x-frame-options')).toBe('DENY')
    expect((await httpForms(alex.request).list(site.id)).map((x) => x.values.name)).toEqual(['Sam', 'Ana'])
  })
})

/** Swap one stored entry of a zip for deflated data, keeping its (false) declared size. */
function withDeflatedEntry(zip: Uint8Array, name: string, deflated: Uint8Array): Uint8Array {
  const enc = new TextEncoder().encode(name)
  const out: number[] = []
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  let p = 0
  const central: number[] = []
  const offsets = new Map<number, number>()
  // Rebuild: copy local entries, replacing the target's data
  while (v.getUint32(p, true) === 0x04034b50) {
    const nlen = v.getUint16(p + 26, true)
    const xlen = v.getUint16(p + 28, true)
    const csize = v.getUint32(p + 18, true)
    const n = zip.subarray(p + 30, p + 30 + nlen)
    const hit = Buffer.from(n).equals(Buffer.from(enc))
    offsets.set(p, out.length)
    const head = [...zip.subarray(p, p + 30 + nlen + xlen)]
    const hv = new DataView(new Uint8Array(head).buffer)
    if (hit) {
      hv.setUint16(8, 8, true)
      hv.setUint32(18, deflated.length, true)
    }
    out.push(...new Uint8Array(hv.buffer))
    for (const b of hit ? deflated : zip.subarray(p + 30 + nlen + xlen, p + 30 + nlen + xlen + csize)) out.push(b)
    p += 30 + nlen + xlen + csize
  }
  const cdStart = out.length
  while (v.getUint32(p, true) === 0x02014b50) {
    const nlen = v.getUint16(p + 28, true)
    const n = zip.subarray(p + 46, p + 46 + nlen)
    const ent = new Uint8Array(zip.subarray(p, p + 46 + nlen))
    const ev = new DataView(ent.buffer)
    if (Buffer.from(n).equals(Buffer.from(enc))) {
      ev.setUint16(10, 8, true)
      ev.setUint32(20, deflated.length, true)
      ev.setUint32(24, 1, true)
    }
    ev.setUint32(42, offsets.get(ev.getUint32(42, true))!, true)
    central.push(...ent)
    p += 46 + nlen
  }
  const end = new Uint8Array(zip.subarray(p, p + 22))
  const endv = new DataView(end.buffer)
  endv.setUint32(12, central.length, true)
  endv.setUint32(16, cdStart, true)
  return new Uint8Array([...out, ...central, ...end])
}
