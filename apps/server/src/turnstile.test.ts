import type { Context } from 'hono'
import { describe, expect, it } from 'vitest'
import { writeZip } from '../../../packages/import/src/zip.ts'
import { buildSite, httpSites } from '../../../packages/publish/src/index.ts'
import { MemoryFileSystem, Vault } from '../../../packages/vault/src/index.ts'
import { createAbuseStore } from './abuse.ts'
import { createFormsStore } from './forms.ts'
import { createSitesStore } from './sites.ts'
import { testApp } from './testing.ts'
import { createTurnstile, type HumanCheck, humanCheckCsp, humanCheckFor, withHumanCheck } from './turnstile.ts'

describe('Turnstile', () => {
  it('adds the widget to public forms only, by their send button, and the script once', () => {
    const page =
      '<html><head><title>x</title></head><body><form method="post" action="/s/__form"><input name="a"><button type="submit">Send</button></form><form class="vote" method="post" action="/s/__vote"><button>▲</button></form><form method="post" action="/s/__subscribe"><input name="email"><button>Subscribe</button></form></body></html>'
    const out = withHumanCheck(page, 'key"1')!
    expect(out.match(/cf-turnstile"/g)).toHaveLength(2)
    expect(out).toContain(
      '<div class="cf-turnstile" data-sitekey="key&#34;1" data-appearance="interaction-only" data-response-field-name="cf-turnstile-response"></div><button type="submit">Send</button>',
    )
    // Votes stay one tap
    expect(out).toContain('action="/s/__vote"><button>▲</button>')
    expect(out.match(/turnstile\/v0\/api\.js/g)).toHaveLength(1)
    expect(out.indexOf('api.js')).toBeLessThan(out.indexOf('</head>'))
    expect(withHumanCheck('<html><body><p>No forms</p></body></html>', 'k')).toBeNull()
    expect(withHumanCheck('<form action="/s/__form?embed=1"><button>Go</button></form>', 'k')).toContain('cf-turnstile')
  })

  it('reads the page once, skipping comments and text, and takes either quote style', () => {
    const page =
      "<html><head><title>a </head> b</title><!-- <form action='__form'><button>x</button></form> --></head><body><form action='__apply'><textarea><button></textarea><button>Apply</button></form><form action=__form><button>Go</button></form></body></html>"
    const out = withHumanCheck(page, 'k')!
    expect(out.match(/cf-turnstile"/g)).toHaveLength(2)
    expect(out).toContain("<!-- <form action='__form'><button>x</button></form> -->")
    expect(out).toContain('<textarea><button></textarea><div class="cf-turnstile"')
    expect(out).toContain('<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script></head><body>')
    // Unclosed forms, and thousands of them, cost one read
    const big = '<form action="__form">'.repeat(80_000)
    const started = performance.now()
    withHumanCheck(big, 'k')
    withHumanCheck('<form '.repeat(80_000), 'k')
    withHumanCheck(`<form ${'action='.repeat(100_000)}>`, 'k')
    expect(performance.now() - started).toBeLessThan(1000)
  })

  it('lets Cloudflare’s script and frame into a page’s CSP', () => {
    expect(humanCheckCsp("default-src 'none'; script-src 'self'; frame-src 'self' https://www.youtube.com; frame-ancestors 'none'")).toBe(
      "default-src 'none'; script-src 'self' https://challenges.cloudflare.com; frame-src 'self' https://www.youtube.com https://challenges.cloudflare.com; frame-ancestors 'none'",
    )
    expect(humanCheckCsp("default-src 'none'; form-action 'self'")).toBe(
      "default-src 'none'; form-action 'self'; frame-src https://challenges.cloudflare.com; script-src https://challenges.cloudflare.com",
    )
  })

  it('asks Cloudflare about the token, sends nothing about the visitor, and fails closed', async () => {
    const calls: { url: string; body: string }[] = []
    let answer: () => Promise<Response> = async () => Response.json({ success: true, hostname: 'acme.sites.test' })
    const check = createTurnstile({
      siteKey: 'k',
      secret: 's3cret',
      fetch: (async (url: string, init: RequestInit) => {
        calls.push({ url, body: init.body as string })
        return answer()
      }) as typeof fetch,
    })
    expect(await check.verify('tok', 'ACME.sites.test.:443')).toBe(true)
    // A token made on another site isn't good here
    expect(await check.verify('tok', 'evil.sites.test')).toBe(false)
    expect(calls.slice(0, 1)).toEqual([{ url: 'https://challenges.cloudflare.com/turnstile/v0/siteverify', body: 'secret=s3cret&response=tok' }])
    // Missing or oversized tokens never reach Cloudflare
    expect(await check.verify(undefined, 'acme.sites.test')).toBe(false)
    expect(await check.verify('x'.repeat(2049), 'acme.sites.test')).toBe(false)
    expect(calls).toHaveLength(2)
    answer = async () => Response.json({ success: false, 'error-codes': ['timeout-or-duplicate'] })
    expect(await check.verify('tok', 'acme.sites.test')).toBe(false)
    answer = async () => new Response('down', { status: 500 })
    expect(await check.verify('tok', 'acme.sites.test')).toBe(false)
    answer = async () => Promise.reject(new Error('offline'))
    expect(await check.verify('tok', 'acme.sites.test')).toBe(false)
  })
})

describe('Turnstile on a server', () => {
  const fake: HumanCheck = { siteKey: 'site-key', verify: async (t, host) => t === 'good' && !host.includes('evil') }

  async function setup() {
    const t = await testApp(({ db, blobs }) => ({ sites: createSitesStore(db, blobs), sitesHost: 'sites.test', forms: createFormsStore(db, blobs), abuse: createAbuseStore(db), humanCheck: fake }))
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
    return { ...t, site }
  }

  it('checks a site’s forms on the sites host', async () => {
    const t = await setup()
    const page = await t.visit('http://acme.sites.test/')
    const html = await page.text()
    expect(html).toContain('data-sitekey="site-key"')
    expect(page.headers.get('content-security-policy')).toMatch(/script-src 'self' 'inline-speculation-rules' ('sha256-[^']+' )+https:\/\/challenges\.cloudflare\.com/)
    expect(page.headers.get('etag')).toMatch(/-h[0-9a-f]{8}"$/)
    const send = (token?: string) =>
      t.visit('http://acme.sites.test/__form', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'http://acme.sites.test' },
        body: `_form=say-hi&name=Sam${token ? `&cf-turnstile-response=${token}` : ''}`,
      })
    const refused = await send()
    expect(refused.status).toBe(400)
    expect(await refused.text()).toContain('Check that you’re a person')
    expect((await send('bad')).status).toBe(400)
    expect((await send('good')).status).toBe(200)
    expect(t.stores.forms.waiting(t.site.id)).toBe(1)
  })

  it('leaves a site on its owner’s own domain, or a sandboxed one, to the rate limits', () => {
    const at = (host: string) => ({ req: { header: (n: string) => (n === 'host' ? host : undefined) } }) as unknown as Context
    const opts = { secret: 's', baseURL: 'https://api.test', sitesHost: 'sites.test', humanCheck: fake }
    expect(humanCheckFor(opts, at('acme.sites.test:443'))).toBe(fake)
    expect(humanCheckFor(opts, at('acme.SITES.test.'))).toBe(fake)
    expect(humanCheckFor(opts, at('acme.sites.test.:8080.'))).toBe(fake)
    expect(humanCheckFor(opts, at('www.acme.example'))).toBeNull()
    expect(humanCheckFor(opts, at('sites.test.evil.example'))).toBeNull()
    expect(humanCheckFor({ ...opts, sitesHost: undefined }, at('api.test'))).toBeNull()
  })

  it('checks the report page', async () => {
    const t = await setup()
    const page = await t.app.request('http://localhost:8787/report')
    expect(await page.text()).toContain('data-sitekey="site-key"')
    expect(page.headers.get('content-security-policy')).toContain('script-src https://challenges.cloudflare.com')
    const report = (extra: string) =>
      t.app.request('http://localhost:8787/report', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'http://localhost:8787', 'sec-fetch-site': 'same-origin' },
        body: `site=acme&reason=phishing&details=bad${extra}`,
      })
    expect(await (await report('')).text()).toContain('Check that you’re a person')
    expect(await (await report('&cf-turnstile-response=good')).text()).toContain('Thanks for telling us')
  })
})
