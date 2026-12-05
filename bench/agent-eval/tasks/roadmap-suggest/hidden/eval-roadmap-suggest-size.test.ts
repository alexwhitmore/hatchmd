// Hidden grader for the roadmap-suggest eval task. Copied into apps/server/src before grading.
import { describe, expect, it } from 'vitest'
import { type Listed, setup } from './eval-roadmap-suggest.setup.ts'

describe('eval: suggesting ideas on a roadmap', () => {
  it('keeps titles and details to a sane size', async () => {
    const { suggest, list } = await setup()
    const res = await suggest({ title: 'x'.repeat(5000), details: 'y'.repeat(200_000) }, {}, '198.51.100.5')
    if (res.status === 200) {
      const [s] = ((await (await list()).json()) as Listed).suggestions
      expect(s!.title.length).toBeLessThanOrEqual(500)
      expect(s!.details.length).toBeLessThanOrEqual(20_000)
    } else expect([400, 413]).toContain(res.status)
  })
})
