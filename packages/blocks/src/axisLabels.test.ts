import { describe, expect, it } from 'vitest'
import { axisTexts, CHART_BUCKETS, cutToFit, dateLabels, labelSteps, labelWidth } from './axisLabels.ts'
import { type RenderContext, renderBlock } from './render.ts'

const ctx: RenderContext = { link: () => null, markdown: (t) => t, headings: [], id: 'c' }

describe('chart axis labels', () => {
  it('writes dates short on the axis and in full elsewhere', () => {
    expect(dateLabels(['2026-11-30', '2026-12-01'])).toEqual({ axis: ['Nov 30', 'Dec 1'], full: ['Nov 30, 2026', 'Dec 1, 2026'] })
    expect(dateLabels(['2025-12-30', '2025-12-31', '2026-01-01', '2026-01-02']).axis).toEqual(['Dec 30, 2025', 'Dec 31', 'Jan 1, 2026', 'Jan 2'])
    expect(dateLabels(['2026-11', '2026-12']).axis).toEqual(['Nov', 'Dec'])
    expect(dateLabels(['2026-12-01T00:00:00Z']).axis).toEqual(['Dec 1'])
    // Other words, and dates that aren't real, stay as written
    expect(dateLabels(['2026-12-01', 'Empty']).axis).toEqual(['Dec 1', 'Empty'])
    expect(dateLabels(['2026-13-01']).axis).toEqual(['2026-13-01'])
  })

  it('keeps every label that fits and thins the rest, never letting two touch', () => {
    const week = dateLabels(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']).axis
    // The npm downloads chart from the docs: all seven fit on a desktop, on a phone every other one
    const steps = labelSteps(week, CHART_BUCKETS, (box) => (box - 50) / week.length)
    expect(steps.at(-1)).toBe(1)
    expect(steps[0]).toBeGreaterThan(1)
    for (const [k, b] of CHART_BUCKETS.entries()) {
      const band = (b.box - 50) / week.length
      expect(band * steps[k]!).toBeGreaterThanOrEqual(Math.max(...week.map((l) => labelWidth(l, b.size))))
    }
  })

  it('marks the newest label to stay, and older ones to step aside where they would collide', () => {
    const src = `type: line\nlabels: [${Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`).join(', ')}]\nseries:\n  - data: [${Array.from({ length: 30 }, (_, i) => i).join(', ')}]`
    const html = renderBlock('chart', src, ctx)
    const xl = [...html.matchAll(/class="hb-tick hb-xl([^"]*)"[^>]*>([^<]*)</g)]
    expect(xl).toHaveLength(60)
    expect(xl[29]![1]).toBe('')
    expect(xl[29]![2]).toBe('Nov 30')
    expect(xl[0]![1]).toContain('hb-xh0')
    // The tooltip and the table keep the whole date
    expect(html).toContain('Nov 30, 2026')
  })

  it('cuts names to fit instead of hiding them', () => {
    expect(cutToFit('Marketing and sales', labelWidth('Marketing an…', 10), 10)).toBe('Marketing…')
    expect(cutToFit('Zion', 100, 10)).toBe('Zion')
    const names = ['Engineering', 'Marketing and sales', 'Customer support', 'Operations', 'Research', 'Finance and legal']
    const texts = axisTexts(names, CHART_BUCKETS, (box) => (box - 50) / names.length)
    // On a phone (bucket 0) every name shows, some cut
    expect(texts.every((v) => v.some((x) => !x.cls.includes(' hb-xh0 ') && !x.cls.endsWith(' hb-xh0')))).toBe(true)
    expect(texts[1]!.some((x) => x.text.endsWith('…'))).toBe(true)
  })
})
