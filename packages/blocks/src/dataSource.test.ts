import { describe, expect, it } from 'vitest'
import { drawCustom, readComponent } from './custom.ts'
import { chartData, dataUrl, parseSource, readData } from './liveData.ts'
import { renderBlock } from './render.ts'

/** Components that read a plugin's source (`data.source`) and buttons that run its actions. Plan: docs/plans/data-sources.md */

const hostKey = [{ name: 'tag', type: 'text' as const, doc: '' }]
const keys = { hosts: { type: 'items', from: 'hosts', keys: { name: { type: 'text' }, online: { type: 'boolean' } } } }
const err = (data: unknown) => {
  try {
    readData(data as never, hostKey)
    return ''
  } catch (e) {
    return (e as Error).message
  }
}
const FLEET = `title: Fleet
keys:
  tag: { type: text, default: ci }
data:
  source: fleet/hosts?tag={{tag}}
  every: 30s
  keys:
    hosts:
      type: items
      from: hosts
      keys:
        name: { type: text }
template: |
  <ul>{{#each hosts}}<li>{{name}} <button data-hb-action="fleet/snooze?host={{name}}">Snooze</button></li>{{/each}}</ul>
`
const ctx = { id: 'b1', link: () => null, asset: () => null }

describe('plugin data sources in components', () => {
  it('reads a source written out, holes only in its query, and refuses what a source never takes', () => {
    const spec = readData({ source: 'fleet/hosts?tag={{tag}}', every: '30s', keys }, hostKey)
    expect(spec).toMatchObject({ source: true, host: 'fleet', every: 30_000 })
    expect(err({ source: 'fleet/{{tag}}', keys })).toContain('source')
    expect(err({ source: 'fleet/hosts', token: 'HATCH_DATA_X', keys })).toContain('token')
    expect(err({ source: 'fleet/hosts', url: 'https://example.org/x', keys })).toContain('not both')
    expect(err({ source: 'fleet/hosts', every: '10s', keys })).toContain('30s')
    // Public addresses keep their floor
    expect(err({ url: 'https://api.github.com/x', every: '30s', keys })).toContain('every')
  })

  it("fills a source's query percent-encoded, so a value can't add a parameter", () => {
    const spec = readData({ source: 'fleet/hosts?tag={{tag}}', keys }, hostKey)
    const url = dataUrl(spec, { tag: 'ci&sample=1' }, hostKey)!
    expect(url).toBe('source:fleet/hosts?tag=ci%26sample%3D1')
    expect(parseSource(url)).toEqual({ plugin: 'fleet', name: 'hosts', params: { tag: 'ci&sample=1' } })
    expect(parseSource('https://example.org')).toBeNull()
  })

  it('charts a source, and never marks its blocks for a site worker', () => {
    const c = chartData({ type: 'bar', source: 'fleet/runs', x: 'hours.*.at', y: 'hours.*.n', every: '1m' })
    expect(typeof c !== 'string' && c.url).toBe('source:fleet/runs')
    const html = renderBlock('chart', 'type: bar\nsource: fleet/runs\nx: hours.*.at\ny: hours.*.n\n', { link: () => null, markdown: (m) => m, headings: [], id: 'c1', live: true })
    expect(html).not.toContain('hb-live')
  })

  it('draws values from the source, says why there are none, and leaves the worker mark off', () => {
    const { def } = readComponent('.hatch/components/fleet.yaml', FLEET)
    const html = drawCustom(def!, {}, { ...ctx, live: true, actions: true, data: () => ({ values: { hosts: [{ name: 'ci-1' }] }, at: 1 }) })
    expect(html).toContain('ci-1')
    expect(html).not.toContain('hb-live')
    const off = drawCustom(def!, {}, { ...ctx, data: () => ({ problem: 'Turn on the Fleet plugin to see this' }) })
    expect(off).toContain('<p class="hb-live-problem" role="note">Turn on the Fleet plugin to see this</p>')
  })

  it("encodes an action button's values, and turns it off where actions don't run", () => {
    const { def } = readComponent('.hatch/components/fleet.yaml', FLEET)
    const data = () => ({ values: { hosts: [{ name: 'a&host=b' }] }, at: 1 })
    expect(drawCustom(def!, {}, { ...ctx, actions: true, data })).toContain('data-hb-action="fleet/snooze?host=a%26host%3Db"')
    const site = drawCustom(def!, {}, { ...ctx, data })
    expect(site).not.toContain('data-hb-action')
    expect(site).toContain('aria-disabled="true"')
  })

  it('refuses an action written anywhere but a button, with a hole outside the query, or with its own title', () => {
    const bad = (t: string) => readComponent('.hatch/components/xa.yaml', `keys:\n  name: { type: text }\ntemplate: |\n  ${t}\n`).error ?? ''
    expect(bad('<a data-hb-action="fleet/snooze">x</a>')).toContain('<button>')
    expect(bad('<button data-hb-action="fleet/{{name}}">x</button>')).toContain('after the ?')
    expect(bad('<button title="Refresh" data-hb-action="fleet/restart">x</button>')).toContain('title')
    expect(bad('<button data-hb-action="fleet/restart" title="Refresh">x</button>')).toContain('title')
    expect(bad('<button data-hb-action="fleet/snooze?host={{name}}">x</button>')).toBe('')
  })
})
