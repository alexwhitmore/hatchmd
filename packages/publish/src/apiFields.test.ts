import { describe, expect, it } from 'vitest'
import { collapseFields } from './apiFields.ts'

describe('nested API fields fold away', () => {
  it('folds each field list nested in a row, counting its fields', () => {
    const html = '<ul><li><strong>a</strong><ul><li><strong>b</strong><ul><li><strong>c</strong></li></ul></li><li><strong>d</strong></li></ul></li><li><strong>e</strong></li></ul>'
    const out = collapseFields(html)
    expect(out).toBe(
      '<ul><li><strong>a</strong><details class="api-fields"><summary><span class="api-show">Show 2 fields</span><span class="api-hide">Hide 2 fields</span></summary><ul><li><strong>b</strong><details class="api-fields"><summary><span class="api-show">Show 1 field</span><span class="api-hide">Hide 1 field</span></summary><ul><li><strong>c</strong></li></ul></details></li><li><strong>d</strong></li></ul></details></li><li><strong>e</strong></li></ul>',
    )
  })

  it('names a list of one-of shapes as shapes', () => {
    expect(collapseFields('<ul><li>a<ul><li>One of: <strong>X</strong></li><li>One of: <strong>Y</strong></li></ul></li></ul>')).toContain(
      '<summary><span class="api-show">Show 2 shapes</span><span class="api-hide">Hide 2 shapes</span></summary>',
    )
  })

  it('changes only the part it is given, and leaves flat lists alone', () => {
    const nav = '<nav><ul><li><details><summary>Group</summary><ul><li>x</li></ul></details></li></ul></nav>'
    const flat = '<ul><li><strong>a</strong></li></ul>'
    expect(collapseFields(nav + flat, nav.length)).toBe(nav + flat)
    const nested = '<ul><li>a<ul><li>b</li></ul></li></ul>'
    expect(collapseFields(nav + nested, nav.length)).toBe(
      `${nav}<ul><li>a<details class="api-fields"><summary><span class="api-show">Show 1 field</span><span class="api-hide">Hide 1 field</span></summary><ul><li>b</li></ul></details></li></ul>`,
    )
  })
})
