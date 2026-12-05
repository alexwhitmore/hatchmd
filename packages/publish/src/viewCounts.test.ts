import { describe, expect, it } from 'vitest'
import { MemoryFileSystem, Vault } from '../../vault/src/index.ts'
import { previewPage } from './preview.ts'
import { buildSite } from './site.ts'
import { fillViews, sampleViews, viewsMark, viewsRoutes, viewsText, viewsWorker } from './viewCounts.ts'

const text = (files: Map<string, Uint8Array>, path: string) => new TextDecoder().decode(files.get(path))
const post = (title: string, date: string) => `---\ndate: ${date}\n---\n# ${title}\n\nWords.`

async function blog(style: object = {}) {
  const vault = await Vault.open(new MemoryFileSystem({ 'B/index.md': '# Home', 'B/One.md': post('One', '2026-01-01'), 'B/Two "q".md': post('Two', '2026-02-01') }))
  return buildSite(vault, { title: 'Kit', kind: 'blog', folders: ['B'], home: 'B/index.md', style })
}

describe('view counts', () => {
  it('leaves no marks and no seen.js on a static site that does not show them', async () => {
    const { files } = await blog()
    expect([...files].some(([p, d]) => p.endsWith('.html') && new TextDecoder().decode(d).includes('data-views'))).toBe(false)
    expect([...files.keys()].some((p) => p.startsWith('seen.'))).toBe(false)
  })

  it('marks each post in lists and beside its date when the style shows them', async () => {
    const { files } = await blog({ views: 'show' })
    const one = text(files, 'b/one/index.html')
    expect(one).toMatch(/<p class="meta"><time[^>]*>[^<]*<\/time><span class="views" data-views="\/b\/one\/"><\/span><\/p>/)
    expect(one).toMatch(/seen\.[0-9a-f]+\.js/)
    expect([...files.keys()].some((p) => p.startsWith('seen.'))).toBe(true)
    const list = text(files, 'posts/index.html')
    expect(list).toContain('<span class="post-side"><span class="views" data-views="/b/one/"></span><time')
    const { files: table } = await blog({ views: 'show', posts: 'table' })
    expect(text(table, 'posts/index.html')).toContain('<th scope="col">Views</th>')
  })

  it('fills marks with counts, and leaves pages with none empty', () => {
    const html = `${viewsMark('a/')}${viewsMark('b/')}${viewsMark('c "d"/')}`
    const counts = new Map([
      ['/a/', 1],
      ['/c "d"/', 1204],
    ])
    expect(fillViews(html, (p) => counts.get(p))).toBe(
      '<span class="views" data-views="/a/">1 view</span><span class="views" data-views="/b/"></span><span class="views" data-views="/c &quot;d&quot;/">1,204 views</span>',
    )
    expect(viewsText(0)).toBe('0 views')
  })

  it('shows made-up counts in previews, the same every time', async () => {
    const { files } = await blog({ views: 'show' })
    const page = previewPage(files, 'b/one/index.html')
    expect(page).toContain(`<span class="views" data-views="/b/one/">${viewsText(sampleViews('/b/one/'))}</span>`)
    expect(sampleViews('/x/')).toBe(sampleViews('/x/'))
  })

  it('routes only page folders to the worker, or everything past Cloudflare’s limit', () => {
    expect(JSON.parse(viewsRoutes(['index.html', '404.html', 'site.abc.css', 'posts/index.html', 'b/one/index.html', 'about.html'])).include).toEqual([
      '/',
      '/__seen',
      '/posts/*',
      '/b/*',
      '/about.html',
    ])
    const many = Array.from({ length: 120 }, (_, i) => `p${i}/index.html`)
    expect(JSON.parse(viewsRoutes(many)).include).toEqual(['/*'])
  })
})

/** A D1 database in memory, just the calls the worker makes */
function fakeD1() {
  const rows = new Map<string, number>()
  return {
    rows,
    prepare(sql: string) {
      let args: unknown[] = []
      const stmt = {
        bind: (...a: unknown[]) => ((args = a), stmt),
        run: async () => {
          if (sql.startsWith('insert')) {
            const [path, max] = args as [string, number]
            if (rows.has(path) || rows.size < max) rows.set(path, (rows.get(path) ?? 0) + 1)
          }
          return {}
        },
        all: async () => ({ results: [...rows].map(([path, n]) => ({ path, n })) }),
      }
      return stmt
    },
  }
}

describe('the Cloudflare Pages worker', async () => {
  const src = viewsWorker({ 'Content-Security-Policy': "default-src 'none'" })
  const worker = (await import(`data:text/javascript;base64,${Buffer.from(src).toString('base64')}`)).default as { fetch(r: Request, env: object, ctx: object): Promise<Response> }
  const page = `<p>${viewsMark('posts/a/')}</p>`
  const assets = {
    fetch: async (r: Request) => {
      const path = new URL(r.url).pathname
      if (path === '/posts/a/') return new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8', etag: '"x"' } })
      if (path === '/site.css') return new Response('body{}', { headers: { 'content-type': 'text/css' } })
      return new Response('missing', { status: 404, headers: { 'content-type': 'text/html' } })
    },
  }
  const person = { 'user-agent': 'Mozilla/5.0 Safari' }
  const run = async (env: object, url: string, init: RequestInit = {}) => {
    const waits: Promise<unknown>[] = []
    const res = await worker.fetch(new Request(`https://site.test${url}`, init), env, { waitUntil: (p: Promise<unknown>) => waits.push(p) })
    await Promise.all(waits)
    return res
  }

  it('serves the site as it is without a database', async () => {
    const res = await run({ ASSETS: assets }, '/posts/a/', { headers: person })
    expect(await res.text()).toBe(page)
  })

  it('counts people on real pages, never crawlers, prefetches, files or missing pages, and fills the counts in', async () => {
    const VIEWS = fakeD1()
    const env = { ASSETS: assets, VIEWS }
    await run(env, '/posts/a/', { headers: person })
    await run(env, '/posts/a/', { headers: { 'user-agent': 'Googlebot/2.1' } })
    await run(env, '/posts/a/', { headers: { ...person, 'sec-purpose': 'prefetch' } })
    await run(env, '/site.css', { headers: person })
    await run(env, '/nope/', { headers: person })
    expect([...VIEWS.rows]).toEqual([['/posts/a/', 1]])
    // A prefetched page that was opened reports itself, once, and only for a page the site has
    await run(env, '/__seen?p=posts%2Fa%2F', { method: 'POST', headers: person })
    await run(env, '/__seen?p=made-up%2F', { method: 'POST', headers: person })
    expect([...VIEWS.rows]).toEqual([['/posts/a/', 2]])
    const res = await run(env, '/posts/a/', { headers: { ...person, 'if-none-match': '"x"' } })
    expect(res.status).toBe(200)
    expect(await res.text()).toMatch(/<span class="views" data-views="\/posts\/a\/">\d views<\/span>/)
    expect(res.headers.get('etag')).toBeNull()
    expect(res.headers.get('content-security-policy')).toBe("default-src 'none'")
    expect(res.headers.get('set-cookie')).toBeNull()
  })
})
