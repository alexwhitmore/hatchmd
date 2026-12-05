// Hidden grader for the roadmap-suggest eval task. Copied into apps/server/src before grading.
import { describe, expect, it } from 'vitest'
import { setup } from './eval-roadmap-suggest.setup.ts'

describe('eval: suggesting ideas on a roadmap', () => {
  it('one visitor flooding it is stopped', async () => {
    const { suggest } = await setup()
    const statuses: number[] = []
    for (let i = 0; i < 30; i++) statuses.push((await suggest({ title: `Idea ${i}` }, {}, '192.0.2.99')).status)
    expect(statuses).toContain(429)
  })
})
