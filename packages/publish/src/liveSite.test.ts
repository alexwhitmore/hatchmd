import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildSiteLive, file, source } from '../../../scripts/build-site-live.ts'
import { MemoryFileSystem, Vault } from '../../vault/src/index.ts'
import { siteWorker } from './liveSite.ts'
import { buildSite } from './site.ts'

const STARS = readFileSync(new URL('../../blocks/src/testdata/github-stars.yaml', import.meta.url), 'utf8')
const text = (files: Map<string, Uint8Array>, path: string) => new TextDecoder().decode(files.get(path))
const answer = (stars: number) =>
  Object.defineProperty(new Response(JSON.stringify({ stargazers_count: stars, pushed_at: '2026-12-05T08:00:00Z' })), 'url', { value: 'https://api.github.com/repos/vitejs/vite' })

async function site(fetched: () => Response) {
  const calls: string[] = []
  vi.stubGlobal('fetch', async (u: string) => (calls.push(u), fetched()))
  const vault = await Vault.open(new MemoryFileSystem({ '.hatch/components/github-stars.yaml': STARS, 'D/index.md': '# Home\n\n````tabs\ntab: Card\n```github-stars\nrepo: vitejs/vite\n```\n````\n' }))
  const built = await buildSite(vault, { title: 'Docs', kind: 'docs', folders: ['D'] })
  return { built, calls }
}

afterEach(() => vi.unstubAllGlobals())

describe('live components on sites', () => {
  it("the worker's script is built from the current code", () => {
    expect(readFileSync(file, 'utf8'), 'run npx tsx scripts/build-site-live.ts').toBe(source(buildSiteLive()))
  })

  it('reads values at build, so first paint has them, and marks the block for the worker', async () => {
    const { built, calls } = await site(() => answer(74213))
    expect(calls).toEqual(['https://api.github.com/repos/vitejs/vite'])
    const html = text(built.files, 'index.html')
    expect(html).toContain('<strong>74,213</strong> stars')
    expect(html).toMatch(/<!--hb-live [\w-]+--><div class="hb-custom hb-x-github-stars"/)
    expect(Object.keys(built.live ?? {})).toEqual(['github-stars'])
  })

  it('gives two components reading one address the values each picks, and reads it once for each', async () => {
    const forks =
      'keys:\n  repo: text\ndata:\n  url: https://api.github.com/repos/{{repo}}\n  keys:\n    forks:\n      type: number\n      from: forks_count\nexample: "repo: a/b"\ntemplate: "<p>{{#if @data}}{{forks}} forks{{/if}}</p>"\n'
    vi.stubGlobal('fetch', async () => Object.defineProperty(new Response('{"stargazers_count":5,"forks_count":9}'), 'url', { value: 'https://api.github.com/repos/vitejs/vite' }))
    const vault = await Vault.open(
      new MemoryFileSystem({
        '.hatch/components/github-stars.yaml': STARS,
        '.hatch/components/forks.yaml': forks,
        'D/index.md': '# Home\n\n```github-stars\nrepo: vitejs/vite\nsecret: no\n```\n\n```forks\nrepo: vitejs/vite\n```\n',
      }),
    )
    const html = text((await buildSite(vault, { title: 'Docs', kind: 'docs', folders: ['D'] })).files, 'index.html')
    expect(html).toContain('<strong>5</strong> stars')
    expect(html).toContain('9 forks')
    // The mark carries only what the template and address read
    const mark = /<!--hb-live ([\w-]+)-->/.exec(html)![1]!
    expect(atob(mark.replace(/-/g, '+').replace(/_/g, '/'))).not.toContain('secret')
  })

  it('shows the fallback when the source fails, and still marks the block', async () => {
    const { built } = await site(() => new Response('down', { status: 503 }))
    const html = text(built.files, 'index.html')
    expect(html).toContain('Stars show once loaded')
    expect(html).toContain('<!--hb-live ')
  })

  it('draws blocks again with newer values as pages go out, and leaves the rest of the page alone', async () => {
    const { built } = await site(() => answer(10))
    const page = text(built.files, 'index.html')
    const code = siteWorker({ views: false, live: built.live!, headers: { 'x-frame-options': 'DENY' } })
    const worker = (await import(`data:text/javascript,${encodeURIComponent(code)}`)).default as { fetch(r: Request, env: object, ctx: object): Promise<Response> }
    const env = { ASSETS: { fetch: async () => new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8', etag: '"x"' } }) } }
    const waits: Promise<unknown>[] = []
    const ctx = { waitUntil: (p: Promise<unknown>) => waits.push(p) }
    // Values from the build are fresh for an hour: nothing is read, the page goes out as built
    vi.stubGlobal('fetch', async () => answer(20))
    const first = await worker.fetch(new Request('https://docs.example/'), env, ctx)
    expect(await first.text()).toBe(page)
    // Two hours on, the worker reads them again and draws the block with them
    vi.setSystemTime(Date.now() + 7_200_000)
    try {
      const res = await worker.fetch(new Request('https://docs.example/', { headers: { 'if-none-match': '"x"' } }), env, ctx)
      const html = await res.text()
      expect(html).toContain('<strong>20</strong> stars')
      expect(html.replace(/<!--hb-live[\s\S]*?<!--\/hb-live-->/, '')).toBe(page.replace(/<!--hb-live[\s\S]*?<!--\/hb-live-->/, ''))
      expect(res.headers.get('cache-control')).toBe('public, no-cache')
      expect(res.headers.get('etag')).toBeNull()
      expect(res.headers.get('x-frame-options')).toBe('DENY')
    } finally {
      vi.useRealTimers()
    }
  })

  it('draws a live chart at build and again in the worker once its numbers are old', async () => {
    const feed = (n: number) =>
      Object.defineProperty(
        new Response(
          JSON.stringify({
            downloads: [
              { day: 'Mon', downloads: n },
              { day: 'Tue', downloads: n + 1 },
            ],
          }),
        ),
        'url',
        { value: 'https://api.npmjs.org/downloads/range/last-week/vite' },
      )
    vi.stubGlobal('fetch', async () => feed(100))
    const vault = await Vault.open(
      new MemoryFileSystem({
        'D/index.md': '# Home\n\n```chart\ntype: line\ntitle: Downloads\nurl: https://api.npmjs.org/downloads/range/last-week/vite\nx: downloads.*.day\ny: downloads.*.downloads\n```\n',
      }),
    )
    const built = await buildSite(vault, { title: 'Docs', kind: 'docs', folders: ['D'] })
    const page = text(built.files, 'index.html')
    expect(page).toMatch(/<!--hb-live [\w-]+--><figure class="hb-chart"/)
    expect(page).toContain('<td>100</td>')
    expect(page).not.toContain('hb-chart-wait')
    const code = siteWorker({ views: false, live: built.live ?? {}, headers: {} })
    const worker = (await import(`data:text/javascript,${encodeURIComponent(code)}`)).default as { fetch(r: Request, env: object, ctx: object): Promise<Response> }
    const env = { ASSETS: { fetch: async () => new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8' } }) } }
    vi.stubGlobal('fetch', async () => feed(500))
    vi.setSystemTime(Date.now() + 7_200_000)
    try {
      const html = await (await worker.fetch(new Request('https://docs.example/'), env, { waitUntil: () => {} })).text()
      expect(html).toContain('<td>500</td>')
      expect(html).toContain('<td>501</td>')
    } finally {
      vi.useRealTimers()
    }
  })
})
