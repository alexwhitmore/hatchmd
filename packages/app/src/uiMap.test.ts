import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BLOCKS } from '../../blocks/src/defs.ts'
import { type MapRow, namesByFile, parseUiMap, rowPaths } from './uiMap.ts'

/**
 * docs/ui-map.md names every part of the app and where its code is. This keeps it
 * true: what it lists exists, and what the app has is listed.
 */
const root = join(import.meta.dirname, '../../..')
const app = join(root, 'packages/app/src')
const map = readFileSync(join(root, 'docs/ui-map.md'), 'utf8')
const rows = parseUiMap(map)
const code = (r: MapRow) => r.Code ?? r['Shared code'] ?? ''
const ticks = (s: string) => [...s.matchAll(/`([^`]+)`/g)].map((m) => m[1]!)
const paths = rows.flatMap((r) => rowPaths(r))
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]))

describe('the UI map (docs/ui-map.md)', () => {
  it('lists only files that exist', () => {
    const missing = paths.filter((p) => !existsSync(join(root, p)))
    expect(missing, 'paths in docs/ui-map.md that are gone').toEqual([])
  })

  it('names a real suite on every row', () => {
    const affected = readFileSync(join(root, 'scripts/affected.py'), 'utf8')
    const known = new Set([...affected.matchAll(/'((?:e2e|responsive|fit|perf|a11y|device)[\w-]*)'/g)].map((m) => m[1]!).concat(['unit only', 'all']))
    expect(
      rows.flatMap((r) => (r.Suite === undefined ? [] : r.Suite.split(/,\s*/))).filter((s) => !known.has(s)),
      'suites docs/ui-map.md names that scripts/affected.py doesn’t know',
    ).toEqual([])
  })

  it('has every React file and style file of the app', () => {
    const listed = new Set(paths)
    const files = walk(app)
      .filter((f) => /\.tsx$|styles\/.*\.css$/.test(f) && !f.includes('.test.'))
      .map((f) => relative(root, f))
      .filter((f) => !listed.has(f))
    expect(files, 'add these to docs/ui-map.md, under what people call them').toEqual([])
  })

  it('names the files the source overlay points at', () => {
    const names = namesByFile(rows)
    expect(names.get('packages/app/src/components/PageOutline.tsx')).toEqual(['Page outline'])
    expect(names.get('packages/app/src/components/Chrome.tsx')).toContain('Top bar')
  })

  it('has every component in notes and every built-in plugin', () => {
    const names = new Set(rows.flatMap((r) => ticks(code(r))))
    const plugins = [...readFileSync(join(root, 'packages/plugins/src/core-plugins.ts'), 'utf8').matchAll(/^ {2}id: '([\w-]+)'/gm)].map((m) => m[1]!)
    expect(plugins.length).toBeGreaterThan(5)
    expect(
      [...BLOCKS.map((b) => b.name), ...plugins].filter((n) => !names.has(n)),
      'add these to docs/ui-map.md',
    ).toEqual([])
  })
})
