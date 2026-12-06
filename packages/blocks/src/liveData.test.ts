import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { checkComponent, drawCustom, readComponent } from './custom.ts'
import { numberPart } from './customParts.ts'
import { LIVE_BLOCKS_PER_PAGE, redrawLive } from './liveRedraw.ts'
import { chartData, dataUrl, LIVE_BLOCK, liveOpen, loadData, pickData, publicHost, readData, readLiveMark } from './liveData.ts'

const STARS = readFileSync(new URL('./testdata/github-stars.yaml', import.meta.url), 'utf8')
const PATH = '.hatch/components/github-stars.yaml'
const ctx = { id: 'b1', link: (raw: string) => `/linked/${raw}`, asset: () => null }
const repoKey = [{ name: 'repo', type: 'text' as const, doc: '' }]
const err = (data: unknown, keys = repoKey) => {
  try {
    readData(data as never, keys)
    return ''
  } catch (e) {
    return (e as Error).message
  }
}

describe('live data in components', () => {
  it('reads a component with data, with no problems to fix', () => {
    const { def, errors, warnings } = checkComponent(PATH, STARS)
    expect(errors).toEqual([])
    expect(warnings).toEqual([])
    expect(def?.custom?.data?.every).toBe(3_600_000)
    expect(def?.custom?.data?.host).toBe('api.github.com')
  })

  it('refuses hosts that aren’t public sites, keys in the address, and tokens that aren’t variable names', () => {
    const keys = { stars: { type: 'number', from: 'n' } }
    for (const url of [
      'http://api.github.com/x',
      'https://127.0.0.1/x',
      'https://localhost/x',
      'https://router.local/x',
      'https://{{repo}}.com/x',
      'https://user@api.github.com/x',
      'https://api.github.com:8443/x',
    ])
      expect(err({ url, keys }), url).not.toBe('')
    expect(err({ url: 'https://api.example.org/x?api_key=abc123', keys })).toMatch(/environment variable/)
    expect(err({ url: 'https://api.github.com/{{owner}}', keys })).toMatch(/isn't one of this component's keys/)
    expect(err({ url: 'https://api.github.com/x', keys, token: 'ghp_realkey' })).toMatch(/HATCH_DATA_/)
    expect(err({ url: 'https://api.github.com/x', keys, token: 'AWS_SECRET_ACCESS_KEY' })).toMatch(/HATCH_DATA_/)
    expect(err({ url: 'https://api.github.com/x', keys: { repo: { type: 'text' } } })).toMatch(/both one of the component's keys and a data key/)
    expect(err({ url: 'https://api.github.com/x', keys: { pic: { type: 'image' } } })).toMatch(/Data keys use one of/)
    expect(err({ url: 'https://api.github.com/x', keys, every: '1s' })).toMatch(/5m/)
    expect(() => readData({ url: 'https://api.github.com/x', keys, token: 'HATCH_DATA_GITHUB' }, repoKey, true)).toThrow(/plugins can't send keys/)
    expect(publicHost('api.github.com')).toBe(true)
  })

  it('fills the address from the block, keeping slashes in the path and never leaving the host or path', () => {
    const spec = readData({ url: 'https://api.github.com/repos/{{repo}}?q={{repo}}', keys: { n: { type: 'number' } } }, repoKey)
    expect(dataUrl(spec, { repo: 'vitejs/vite' }, repoKey)).toBe('https://api.github.com/repos/vitejs/vite?q=vitejs%2Fvite')
    expect(dataUrl(spec, { repo: 'a b' }, repoKey)).toBe('https://api.github.com/repos/a%20b?q=a%20b')
    expect(dataUrl(spec, { repo: '' }, repoKey)).toBeNull()
    expect(dataUrl(spec, { repo: '../../users/x' }, repoKey)).toBeNull()
    expect(dataUrl(spec, { repo: 'a/./b' }, repoKey)).toBeNull()
    expect(dataUrl(spec, { repo: '@evil.com' }, repoKey)).toBe('https://api.github.com/repos/%40evil.com?q=%40evil.com')
  })

  it('picks values by type and drops the rest', () => {
    const spec = readData(
      {
        url: 'https://api.github.com/x',
        keys: {
          n: { type: 'number', from: 'a.n' },
          t: { type: 'text', from: 'list.1' },
          d: { type: 'date', from: 'when' },
          l: { type: 'link', from: 'bad' },
          ok: { type: 'link', from: 'good' },
          rows: { type: 'items', from: 'list2', keys: { name: { type: 'text' } } },
        },
      },
      repoKey,
    )
    const got = pickData(spec, {
      a: { n: '42' },
      list: ['x', 'y'],
      when: '2026-12-05T10:00:00Z',
      bad: 'javascript:alert(1)',
      good: 'https://vite.dev',
      list2: [{ name: 'one', extra: 1 }, { nope: 2 }],
      __proto__: { n: 1 },
    })
    expect(got).toEqual({ n: 42, t: 'y', d: '2026-12-05', ok: 'https://vite.dev', rows: [{ name: 'one' }, {}] })
  })

  it('takes the first or last part of a list, so a long daily feed can fill a weeks grid', () => {
    const days = Array.from({ length: 400 }, (_, i) => ({ date: `d${i}`, count: i }))
    const spec = readData(
      {
        url: 'https://api.github.com/x',
        keys: {
          recent: { type: 'items', from: 'days', last: 98, keys: { date: { type: 'text' }, count: { type: 'number' } } },
          counts: { type: 'list', from: 'days.*.count', first: 3 },
        },
      },
      repoKey,
    )
    const got = pickData(spec, { days }) as { recent: { date: string }[]; counts: number[] }
    expect(got.recent).toHaveLength(98)
    expect(got.recent[0]!.date).toBe('d302')
    expect(got.recent.at(-1)!.date).toBe('d399')
    expect(got.counts).toEqual(['0', '1', '2'])
    expect(err({ url: 'https://api.github.com/x', keys: { l: { type: 'list', from: 'a', first: 2, last: 2 } } })).toContain('not both')
    expect(err({ url: 'https://api.github.com/x', keys: { l: { type: 'list', from: 'a', last: 0 } } })).toContain('"last"')
  })

  it('reads a live chart: labels and one list per series, from public sites only', () => {
    const c = chartData({ url: 'https://api.npmjs.org/downloads/range/last-week/vite', x: 'downloads.*.day', y: 'downloads.*.downloads', last: 5 })
    if (typeof c === 'string') throw new Error(c)
    expect(c.spec.keys.map((k) => [k.name, k.from, k.last])).toEqual([
      ['labels', 'downloads.*.day', 5],
      ['s0', 'downloads.*.downloads', 5],
    ])
    const days = Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-0${i + 1}`, downloads: i * 10 }))
    expect(pickData(c.spec, { downloads: days })).toEqual({ labels: days.slice(2).map((d) => d.day), s0: ['20', '30', '40', '50', '60'] })
    expect(chartData({ url: 'https://localhost/x', x: 'a', y: 'b' })).toContain('public')
    expect(chartData({ url: 'https://api.example.com/x?token=abc', x: 'a', y: 'b' })).toContain('key')
    expect(chartData({ url: 'https://api.example.com/x', x: 'a' })).toContain('"y"')
  })

  it('draws values, says whether they arrived, and shows fetched links as they are', () => {
    const def = readComponent(PATH, STARS).def!
    const before = drawCustom(def, { repo: 'vitejs/vite' }, ctx)
    expect(before).toContain('Stars show once loaded')
    const values = { stars: 74213, about: 'Next <gen>', pushed: '2026-12-04', site: 'https://vite.dev' }
    const after = drawCustom(
      def,
      { repo: 'vitejs/vite', stars: 1 },
      { ...ctx, now: new Date(2026, 11, 6), data: (u) => (u === 'https://api.github.com/repos/vitejs/vite' ? { values, at: 5 } : undefined) },
    )
    expect(after).toContain('<strong>74,213</strong> stars, last push 2 days ago')
    expect(after).toContain('Next &lt;gen&gt;')
    expect(after).toContain('href="https://vite.dev"')
    expect(after).not.toContain('/linked/')
  })

  it('marks live blocks for the worker with what it needs to draw them again', () => {
    const def = readComponent(PATH, STARS).def!
    const html = drawCustom(def, { repo: 'vitejs/vite' }, { ...ctx, live: true, data: () => ({ values: { stars: 3 }, at: 99 }) })
    const m = [...html.matchAll(LIVE_BLOCK)]
    expect(m).toHaveLength(1)
    expect(readLiveMark(m[0]![1]!)).toEqual({ c: 'github-stars', v: { repo: 'vitejs/vite' }, id: 'b1', l: {}, t: 99 })
    expect(drawCustom(def, { repo: 'vitejs/vite' }, ctx)).not.toContain('hb-live')
  })

  it('reads an address, follows redirects only on its own host, and drops answers that are too big or not JSON', async () => {
    const spec = readComponent(PATH, STARS).def!.custom!.data!
    const seen: RequestInit[] = []
    const answer = (body: string, url = 'https://api.github.com/repos/a/b') =>
      (async (_u: string, init: RequestInit) => {
        seen.push(init)
        return Object.defineProperty(new Response(body), 'url', { value: url })
      }) as unknown as typeof fetch
    expect(await loadData('https://api.github.com/repos/a/b', spec, { fetch: answer('{"stargazers_count":5}'), token: 'k' })).toEqual({ stars: 5 })
    expect(seen[0]).toMatchObject({ redirect: 'manual', headers: { authorization: 'Bearer k' } })
    // Redirects only to the same host over https
    const hop = (to: string) =>
      (async (u: string) => (u.includes('/moved') ? answer('{"stargazers_count":7}')(u, {}) : new Response(null, { status: 301, headers: { location: to } }))) as unknown as typeof fetch
    expect(await loadData('https://api.github.com/repos/a/b', spec, { fetch: hop('/repos/moved') })).toEqual({ stars: 7 })
    expect(await loadData('https://api.github.com/repos/a/b', spec, { fetch: hop('http://169.254.169.254/latest') })).toBeNull()
    expect(await loadData('https://api.github.com/repos/a/b', spec, { fetch: hop('https://evil.example/moved') })).toBeNull()
    expect(await loadData('https://api.github.com/repos/a/b', spec, { fetch: answer('nope') })).toBeNull()
    expect(await loadData('https://api.github.com/repos/a/b', spec, { fetch: answer(`{"x":"${'a'.repeat(600_000)}"}`) })).toBeNull()
  })

  it('writes numbers short or grouped', () => {
    expect([numberPart(950, 'short'), numberPart(12_345, 'short'), numberPart(999_950, 'short'), numberPart(1_250_000, 'short'), numberPart(123_456, 'short')]).toEqual([
      '950',
      '12.3k',
      '1M',
      '1.3M',
      '123k',
    ])
    expect(numberPart(1234567.891, 'grouped')).toBe('1,234,567.89')
  })

  it('refuses {{@data}} without data and ticking a data value', () => {
    expect(readComponent('.hatch/components/plain.yaml', 'template: "<p>{{@data}}</p>"').error).toMatch(/@data/)
    const tick = STARS.replace('      doc: Its website\n', '      doc: Its website\n    fork:\n      type: boolean\n      from: fork\n').replace(
      '<h3>',
      '<button data-hb-check="fork" aria-label="Fork"></button><h3>',
    )
    expect(readComponent(PATH, tick).error).toMatch(/data-hb-check/)
  })

  it('draws at most 50 blocks a page again, and reads a hostile page in linear time', async () => {
    const mark = liveOpen({ c: '@chart', v: { type: 'bar', url: 'https://api.example.com/d', x: 'd.*.x', y: 'd.*.y' }, id: 'c', l: {}, t: 0 })
    const page = `${mark}<p>old</p><!--/hb-live-->`.repeat(60)
    const got = { values: { labels: ['a'], s0: ['5'] }, at: 1 }
    const out = (await redrawLive(page, {}, async () => got))!
    expect(out.split('<td>5</td>').length - 1).toBe(LIVE_BLOCKS_PER_PAGE)
    expect(out.split('<p>old</p>').length - 1).toBe(60 - LIVE_BLOCKS_PER_PAGE)
    // Openers that never close, and openers before one far closer
    for (const hostile of ['<!--hb-live a-->'.repeat(100_000), `${'<!--hb-live a-->x'.repeat(100_000)}<!--/hb-live-->`]) {
      const start = performance.now()
      expect(await redrawLive(hostile, {}, async () => got)).toBeNull()
      expect(performance.now() - start).toBeLessThan(500)
    }
  })
})
