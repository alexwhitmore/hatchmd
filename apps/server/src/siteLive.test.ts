import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { writeZip } from '../../../packages/import/src/zip.ts'
import { buildSite, httpSites } from '../../../packages/publish/src/index.ts'
import { MemoryFileSystem, Vault } from '../../../packages/vault/src/index.ts'
import { clock } from './clock.ts'
import { guardedLookup } from '@hatch/net'
import { createSiteLive, guardedFetch, guardedFetchWith, type LiveFetch } from './siteLive.ts'
import { createSitesStore } from './sites.ts'
import { API, testApp } from './testing.ts'

const STARS = readFileSync(new URL('../../../packages/blocks/src/testdata/github-stars.yaml', import.meta.url), 'utf8')
const answer = (url: string, stars: number) => Object.defineProperty(new Response(JSON.stringify({ stargazers_count: stars })), 'url', { value: url })
const NOTE =
  '# Home\n\n```github-stars\nrepo: vitejs/vite\n```\n\n```chart\ntype: bar\ntitle: Downloads\nurl: https://api.npmjs.org/downloads/range/last-week/vite\nx: downloads.*.day\ny: downloads.*.downloads\n```\n'
const feed = (url: string, n: number) => Object.defineProperty(new Response(JSON.stringify({ downloads: [{ day: 'Mon', downloads: n }] })), 'url', { value: url })

afterEach(() => vi.unstubAllGlobals())

async function setup(fetchLive: LiveFetch, extra: Record<string, string> = {}) {
  const t = await testApp(({ db, blobs }) => ({ sites: createSitesStore(db, blobs), sitesHost: 'sites.test', siteLive: createSiteLive({ fetch: fetchLive }) }))
  const c = await t.user('alex@example.com')
  const sites = httpSites(c.request, API)
  const site = await sites.create('acme', 'Acme')
  // The build reads values itself, with the global fetch
  vi.stubGlobal('fetch', async (u: string) => (u.includes('npmjs') ? feed(u, 100) : answer(u, 10)))
  const vault = await Vault.open(new MemoryFileSystem({ '.hatch/components/github-stars.yaml': STARS, 'S/index.md': NOTE }))
  const built = await buildSite(vault, { title: 'Acme', kind: 'docs', folders: ['S'], hosted: 'acme' })
  for (const [k, v] of Object.entries(extra)) built.files.set(k, new TextEncoder().encode(v))
  await sites.deploy(site.id, writeZip(Object.fromEntries(built.files)))
  const get = (path: string) => t.app.fetch(new Request(`http://acme.sites.test${path}`, { headers: { host: 'acme.sites.test' } }))
  return { built, get }
}

describe('live blocks on hosted sites', () => {
  it('publishes the live components with the site, and never serves them', async () => {
    const { built, get } = await setup(async () => {
      throw new Error('not read')
    })
    expect(JSON.parse(new TextDecoder().decode(built.files.get('_live.json')))).toHaveProperty('github-stars')
    expect((await get('/_live.json')).status).toBe(404)
  })

  it('goes out as published while values are fresh, then draws blocks again with newer ones', async () => {
    const reads: string[] = []
    const { get } = await setup(async (u) => (reads.push(u), u.includes('npmjs') ? feed(u, 500) : answer(u, 20)))
    const first = await get('/')
    const page = await first.text()
    expect(page).toContain('<strong>10</strong> stars')
    expect(page).toContain('<td>100</td>')
    expect(reads).toEqual([])
    clock.freeze(Date.now() + 7_200_000)
    const later = await get('/')
    const html = await later.text()
    expect(html).toContain('<strong>20</strong> stars')
    expect(html).toContain('<td>500</td>')
    expect(later.headers.get('etag')).not.toBe(first.headers.get('etag'))
    expect(reads.sort()).toEqual(['https://api.github.com/repos/vitejs/vite', 'https://api.npmjs.org/downloads/range/last-week/vite'])
    // Read once per `every`, not once per visit
    await get('/')
    expect(reads).toHaveLength(2)
  })

  it('keeps the published values when a source fails, and tries it again only after a minute', async () => {
    let reads = 0
    const { get } = await setup(async () => (reads++, new Response('down', { status: 503 })))
    clock.freeze(Date.now() + 7_200_000)
    expect(await (await get('/')).text()).toContain('<strong>10</strong> stars')
    const n = reads
    await get('/')
    expect(reads).toBe(n)
    clock.travel(61_000)
    await get('/')
    expect(reads).toBeGreaterThan(n)
  })

  it('reads only public https addresses', async () => {
    for (const url of ['http://example.com/x', 'https://127.0.0.1/x', 'https://10.0.0.8/x', 'https://169.254.169.254/latest', 'https://localhost/x', 'https://example.com:8443/x'])
      await expect(guardedFetch(url, { headers: {} }), url).rejects.toThrow()
  })

  it('serves the page as built when its live components file is broken', async () => {
    const { get } = await setup(async (u) => answer(u, 20), { '_live.json': 'null' })
    clock.freeze(Date.now() + 7_200_000)
    const res = await get('/')
    expect(res.status).toBe(200)
    expect(await res.text()).toContain('<strong>10</strong> stars')
  })

  it('refuses a public name that resolves to a private address', async () => {
    const lookup = guardedLookup((_h, _o, cb) => cb(null, [{ address: '10.0.0.8', family: 4 }]))
    await expect(guardedFetchWith(lookup)('https://example.com/x', { headers: {} })).rejects.toThrow()
  })
})
