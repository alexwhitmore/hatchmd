import { readFileSync } from 'node:fs'
import { BASES_CHART_BUCKETS } from '@hatch/blocks'
import { expect, it } from 'vitest'

it('the collection chart CSS sizes words and hides labels for the same ranges as BASES_CHART_BUCKETS', () => {
  const css = readFileSync(new URL('./styles/27-bases.css', import.meta.url), 'utf8')
  BASES_CHART_BUCKETS.forEach((b, k) => {
    const next = BASES_CHART_BUCKETS[k + 1]
    const range = [b.min ? `(min-width: ${b.min}px)` : '', next ? `(max-width: ${next.min - 0.02}px)` : ''].filter(Boolean).join(' and ')
    const rule = new RegExp(
      `@container ${range.replace(/[().]/g, '\\$&')} \\{\\s*\\.h-base-axis \\{\\s*font-size: ${Number((b.size / 11).toFixed(2))}em;\\s*\\}\\s*\\.h-base-chart \\.hb-xh${k} \\{\\s*display: none;`,
    )
    expect(css).toMatch(rule)
  })
})
