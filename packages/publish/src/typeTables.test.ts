import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { fillTypeTables, typeTableMarkdown } from './typeTables.ts'

const entry = (name: string, more: Record<string, unknown> = {}) => ({ name, description: '', type: 'string', tags: [], required: true, ...more })

describe('Fumadocs prop tables', () => {
  it('writes a prop table like the site shows', () => {
    const md = typeTableMarkdown([
      entry('title', { description: 'The title', required: false, type: 'string | undefined', tags: [{ name: 'defaultValue', text: "'Untitled'" }] }),
      entry('mode', { type: '"a" | "b"', simplifiedType: 'union' }),
      entry('old', { deprecated: true }),
    ])
    expect(md).toBe(
      [
        '| Prop | Type | Description |',
        '| --- | --- | --- |',
        "| `title?` | `string` | The title. Default: `'Untitled'` |",
        '| `mode` | `"a" \\| "b"` |  |',
        '| `old` | `string` | **Deprecated.** |',
      ].join('\n'),
    )
  })

  // A stand-in for the site's fumadocs-typescript, which echoes what it was asked
  const root = mkdtempSync(join(tmpdir(), 'hatch-tt-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const pkg = join(root, 'node_modules', 'fumadocs-typescript')
  mkdirSync(pkg, { recursive: true })
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ type: 'module', exports: { '.': { types: './x.d.ts', import: './index.js' } } }))
  writeFileSync(
    join(pkg, 'index.js'),
    `export const createGenerator = () => ({ generateTypeTable: async (p, o) => {
      if (p.name === 'Missing') throw new Error('no')
      return [{ name: '', entries: [{ name: (p.name ?? p.type + (process.cwd().endsWith('${basename(root)}') ? ' from the app' : ' from elsewhere')) + '@' + o.basePath.slice(${root.length}), description: '', type: 'string', tags: [], required: true }] }]
    } })`,
  )
  writeFileSync(join(root, 'package.json'), '{}')

  it('fills each tag from the site’s own generator and leaves code examples alone', async () => {
    const text = [
      '<auto-type-table path="./props.ts" name="Opts" />',
      '<AutoTypeTable type={`{ a: string }`} />',
      '<auto-type-table path="docs/props.ts" name="Cwd" cwd />',
      '<auto-type-table path="./props.ts" name="Missing" />',
      '<auto-type-table name="Missing" type="Omit&lt;A, &#x22;b&#x22;&gt;" />',
      '```mdx',
      '<auto-type-table path="./props.ts" name="Opts" />',
      '```',
      '',
    ].join('\n')
    const files = [{ path: 'content/docs/a.mdx', data: new TextEncoder().encode(text) }]
    expect(await fillTypeTables(root, files)).toEqual({ filled: 3, failed: 2 })
    const out = new TextDecoder().decode(files[0]!.data)
    expect(out).toContain('| `Opts@/content/docs` | `string` |  |')
    expect(out).toContain('| `{ a: string } from the app@/content/docs` |')
    expect(out).toContain('| `Cwd@` |')
    expect(out).toContain('<AutoTypeTable path="./props.ts" name="Missing" />\n<AutoTypeTable name="Missing" />\n')
    expect(out).toContain('```mdx\n<auto-type-table path="./props.ts" name="Opts" />\n```')
  })
})
