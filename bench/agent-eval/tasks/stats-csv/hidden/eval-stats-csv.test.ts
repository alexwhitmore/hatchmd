// Hidden grader for the stats-csv eval task. Copied into packages/app/src before grading.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const here = import.meta.dirname
/** The file that exports visitorsCsv, wherever the agent put it */
const where = execFileSync('grep', ['-rlE', 'export (async )?(function|const) visitorsCsv\\b', here, '--include=*.ts', '--include=*.tsx']).toString().trim().split('\n').filter((f) => !f.includes('.test.'))[0]!

describe('eval: visits as CSV', () => {
  it('exports visitorsCsv from one module', () => {
    expect(where, 'no module exports visitorsCsv').toBeTruthy()
  })
  it('writes a header and one line per day, in order', async () => {
    const mod = (await import(`./${relative(here, where)}`)) as { visitorsCsv: (days: { day: string; views: number; visitors: number }[]) => string }
    const csv = mod.visitorsCsv([
      { day: '2026-11-01', views: 12, visitors: 5 },
      { day: '2026-11-02', views: 0, visitors: 0 },
      { day: '2026-11-03', views: 1234, visitors: 600 },
    ])
    const lines = csv.trim().split(/\r?\n/)
    expect(lines).toEqual(['day,visitors,views', '2026-11-01,5,12', '2026-11-02,0,0', '2026-11-03,600,1234'])
    expect(mod.visitorsCsv([]).trim()).toBe('day,visitors,views')
  })
  it('stress: a year of days stays one line each, numbers written plainly', async () => {
    const mod = (await import(`./${relative(here, where)}`)) as { visitorsCsv: (days: { day: string; views: number; visitors: number }[]) => string }
    const days = Array.from({ length: 365 }, (_, i) => ({ day: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), views: i * 1000, visitors: i }))
    const lines = mod.visitorsCsv(days).trim().split(/\r?\n/)
    expect(lines).toHaveLength(366)
    expect(lines[365]).toBe('2026-12-31,364,364000')
  })
  it('the Visitors section saves through saveFile with the right name', () => {
    const src = readFileSync(join(here, 'components/SiteStats.tsx'), 'utf8')
    expect(src).toMatch(/saveFile\(/)
    expect(src).toContain('visitorsCsv')
    expect(src).toMatch(/-visits-\$\{[^}]+\}d\.csv/)
    expect(src).not.toMatch(/createElement\(['"]a['"]\)/)
    expect(src).not.toMatch(/<button\b/)
  })
})
