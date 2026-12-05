// Hidden grader for the chart-median eval task. Copied into packages/blocks/src before grading.
import { describe, expect, it } from 'vitest'
import { BLOCKS, componentGuide, parseBlock } from './index.ts'

describe('eval: median in the chart block', () => {
  it('accepts aggregate: median without a warning', () => {
    expect(parseBlock('chart', 'type: bar\ncollection: "[[Books.base]]"\nx: status\ny: pages\naggregate: median').diagnostics).toEqual([])
  })
  it('lists median among the aggregate values', () => {
    const chart = BLOCKS.find((b) => b.name === 'chart')!
    const agg = chart.keys.find((p) => p.name === 'aggregate')!
    expect(agg.values).toContain('median')
    expect(componentGuide()).toContain('median')
  })
})
