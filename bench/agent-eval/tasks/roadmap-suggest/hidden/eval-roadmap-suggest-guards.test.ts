// Hidden grader for the roadmap-suggest eval task. Copied into apps/server/src before grading.
import { describe, expect, it } from 'vitest'
import { type Listed, setup } from './eval-roadmap-suggest.setup.ts'

describe('eval: suggesting ideas on a roadmap', () => {
  it('a form post without the script goes back to the site', async () => {
    const { suggest } = await setup()
    const res = await suggest({ title: 'Tags' }, { accept: 'text/html' }, '198.51.100.3')
    expect([301, 302, 303]).toContain(res.status)
  })
  it('refuses posts from another site', async () => {
    const { suggest, list } = await setup()
    const res = await suggest({ title: 'Spam' }, { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }, '198.51.100.4')
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(((await (await list()).json()) as Listed).suggestions).toEqual([])
  })
  it('only on roadmap sites', async () => {
    const { suggest } = await setup('docs')
    expect((await suggest({ title: 'Hello' }, {}, '198.51.100.6')).status).toBe(404)
  })
})
