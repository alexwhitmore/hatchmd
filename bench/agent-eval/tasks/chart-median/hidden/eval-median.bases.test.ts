// Hidden grader for the chart-median eval task. Copied into packages/bases/src before grading.
import { describe, expect, it } from 'vitest'
import { chartData, collectionChart, type FileInfo, parseBase, runView, serializeBase, views } from './index.ts'

const NOW = new Date(2026, 10, 28, 12, 0).getTime()
function file(path: string, props: Record<string, unknown>): FileInfo {
  const name = path.split('/').pop()!
  return { path, name, basename: name.replace(/\.md$/, ''), ext: 'md', folder: path.slice(0, path.lastIndexOf('/')), size: 100, ctime: NOW, mtime: NOW, props, tags: [], links: [], embeds: [] }
}
const FILES = [
  file('Books/A.md', { status: 'done', pages: 100 }),
  file('Books/B.md', { status: 'done', pages: 300 }),
  file('Books/C.md', { status: 'done', pages: 1000 }),
  file('Books/D.md', { status: 'reading', pages: 200 }),
  file('Books/E.md', { status: 'reading', pages: 400 }),
  file('Books/F.md', { status: 'to read' }),
]
const ctx = { files: FILES, self: null, resolve: () => null, backlinks: () => [], now: NOW }

describe('eval: median in collection charts', () => {
  it('chartData takes the middle value, or the mean of the two middle ones', () => {
    const rows = runView(parseBase('filters: file.ext == "md"\n'), 0, ctx).rows
    expect(chartData(rows, { kind: 'bar', x: 'note.status', y: 'note.pages', aggregate: 'median' })).toEqual([
      { label: 'done', value: 300 },
      { label: 'reading', value: 300 },
      { label: 'to read', value: 0 },
    ])
  })

  it('a view saved with aggregate: median reads back as median and round-trips', () => {
    const text = 'views:\n  - type: chart\n    name: Pages\n    x: note.status\n    y: note.pages\n    aggregate: median\n'
    const doc = parseBase(text)
    expect(views(doc)[0]!.chart.aggregate).toBe('median')
    expect(serializeBase(doc)).toContain('aggregate: median')
  })

  it('a chart block can ask a collection for the median', () => {
    const doc = parseBase('views:\n  - type: chart\n    name: Pages\n    x: note.status\n    y: note.pages\n')
    const out = collectionChart(doc, ctx, { view: null, x: 'status', y: 'pages', aggregate: 'median' })
    expect(out).toEqual({ labels: ['done', 'reading', 'to read'], series: [expect.objectContaining({ data: [300, 300, 0] })] })
  })
})
