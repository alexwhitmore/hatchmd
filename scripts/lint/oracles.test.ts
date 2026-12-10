import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// scripts/oracle-gaps.mjs only checks the oracles scripts/oracles.json lists,
// so an oracle left out of it could lose its laws' reach without anyone noticing
const root = resolve(import.meta.dirname, '../..')
const manifest = JSON.parse(readFileSync(join(root, 'scripts/oracles.json'), 'utf8')) as { checks: { oracle: string; source: string; gaps: number }[] }

function oracles(dir: string): string[] {
  const out: string[] = []
  for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
    if (e.name === 'node_modules') continue
    const path = `${dir}/${e.name}`
    if (e.isDirectory()) out.push(...oracles(path))
    else if (e.name.endsWith('.oracle.test.ts')) out.push(path)
  }
  return out
}

describe('the oracle gap check', () => {
  it('lists every oracle in scripts/oracles.json', () => {
    const listed = new Set(manifest.checks.map((c) => c.oracle))
    expect(oracles('packages').filter((o) => !listed.has(o))).toEqual([])
  })

  it('lists files that exist, in packages with a gap check config', () => {
    for (const c of manifest.checks) {
      const pkg = c.oracle.slice(0, c.oracle.indexOf('/src/'))
      expect(existsSync(join(root, c.oracle)), c.oracle).toBe(true)
      expect(existsSync(join(root, pkg, c.source)), `${pkg}/${c.source}`).toBe(true)
      expect(existsSync(join(root, pkg, 'vitest.oracle.config.ts')), `${pkg}/vitest.oracle.config.ts`).toBe(true)
      expect(Number.isInteger(c.gaps) && c.gaps >= 0, c.oracle).toBe(true)
    }
  })
})
