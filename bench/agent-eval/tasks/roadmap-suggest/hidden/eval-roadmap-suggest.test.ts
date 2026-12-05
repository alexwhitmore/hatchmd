// Hidden grader for the roadmap-suggest eval task. Copied into apps/server/src before grading.
import { describe, expect, it } from 'vitest'
import { type Listed, setup } from './eval-roadmap-suggest.setup.ts'

describe('eval: suggesting ideas on a roadmap', () => {
  it('stores a suggestion and shows it to the owner, newest first', async () => {
    const { suggest, list } = await setup()
    const a = await suggest({ title: 'Dark mode', details: 'Please!\nMy eyes.' }, {}, '198.51.100.1')
    expect(a.status).toBe(200)
    expect(await a.json()).toEqual({ ok: true })
    await new Promise((r) => setTimeout(r, 5))
    expect((await suggest({ title: 'Offline' }, {}, '198.51.100.1')).status).toBe(200)
    const res = await list()
    expect(res.status).toBe(200)
    const body = (await res.json()) as Listed
    expect(body.suggestions.map((s) => [s.title, s.details])).toEqual([
      ['Offline', ''],
      ['Dark mode', 'Please!\nMy eyes.'],
    ])
    expect(typeof body.suggestions[0]!.id).toBe('string')
    expect(typeof body.suggestions[0]!.createdAt).toBe('number')
  })
  it('refuses a suggestion without a title', async () => {
    const { suggest, list } = await setup()
    expect((await suggest({ title: '   ', details: 'x' }, {}, '198.51.100.2')).status).toBe(400)
    expect(((await (await list()).json()) as Listed).suggestions).toEqual([])
  })
  it('only the owner can read them', async () => {
    const { t, eve, site, list } = await setup()
    expect([403, 404]).toContain((await list(eve)).status)
    expect((await t.fetch(`http://localhost:8787/api/sites/${site.id}/suggestions`)).status).toBe(401)
  })
})
