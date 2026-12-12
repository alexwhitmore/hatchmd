import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LAYERS, packageGraphDiagnostics } from './boundaries.mjs'

/** A repo with these packages and their Hatch dependencies */
function repo(packages: Record<string, string[]>, apps: Record<string, string[]> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'hatch-layers-'))
  for (const [kind, list] of [
    ['packages', packages],
    ['apps', apps],
  ] as const) {
    for (const [name, deps] of Object.entries(list)) {
      mkdirSync(join(root, kind, name), { recursive: true })
      const dependencies = Object.fromEntries(deps.map((d) => [`@hatch/${d}`, 'workspace:*']))
      writeFileSync(join(root, kind, name, 'package.json'), JSON.stringify({ name: `@hatch/${name}`, dependencies }))
    }
  }
  return root
}
const messages = (root: string) => packageGraphDiagnostics(root).map((d) => `${d.filename}: ${d.message}`)

describe('package layers', () => {
  it('passes the real repo', () => {
    expect(packageGraphDiagnostics()).toEqual([])
  })

  it('lists each package once', () => {
    const all = LAYERS.flatMap((l) => l.packages)
    expect(all.length).toBe(new Set(all).size)
  })

  it('lets a package depend on its own layer and lower ones, and apps on anything', () => {
    expect(messages(repo({ yaml: [], markdown: ['yaml'], toc: ['markdown'], vault: ['markdown'] }, { web: ['vault'] }))).toEqual([])
  })

  it('refuses a dependency on a higher layer', () => {
    expect(messages(repo({ vault: ['editor'], editor: [] }))).toEqual([
      expect.stringMatching(/^packages\/vault\/package.json: @hatch\/vault is in the vault layer, so it can't depend on @hatch\/editor \(engines/),
    ])
  })

  it('refuses a package with no layer', () => {
    expect(messages(repo({ newthing: [] }))).toEqual([expect.stringContaining("@hatch/newthing isn't in a layer")])
  })

  it('finds a loop inside one layer', () => {
    expect(messages(repo({ markdown: ['toc'], toc: ['about'], about: ['markdown'] }))).toEqual([expect.stringContaining('@hatch/about -> @hatch/markdown -> @hatch/toc -> @hatch/about')])
  })

  it('ignores devDependencies, which tests use to build fixtures', () => {
    const root = repo({ vault: [], editor: [] })
    writeFileSync(join(root, 'packages/vault/package.json'), JSON.stringify({ name: '@hatch/vault', devDependencies: { '@hatch/editor': 'workspace:*' } }))
    expect(messages(root)).toEqual([])
  })
})
