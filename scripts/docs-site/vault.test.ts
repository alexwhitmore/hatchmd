import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildDocsVault, codeLines, forReaders, titleOf, unlisted } from './vault.ts'

const root = resolve(import.meta.dirname, '../..')

describe("Hatch's own docs site", () => {
  it('builds from docs/ with every link and picture found', () => {
    const { files, problems } = buildDocsVault(root)
    expect(problems).toEqual([])
    expect(files.has('Hatch docs/index.md')).toBe(true)
    expect(files.has('Hatch docs/1 Get started/Quickstart.md')).toBe(true)
  })

  it('lists every guide in docs/ in the sidebar or as internal', () => {
    expect(unlisted(root)).toEqual([])
  })

  it('turns links between pages into note links, and keeps code as written', () => {
    const { files } = buildDocsVault(root)
    const obsidian = String(files.get('Hatch docs/1 Get started/Coming from Obsidian.md'))
    expect(obsidian).toContain('[[Connect an agent|Connect an agent]]')
    expect(obsidian).not.toContain('](mcp.md)')
    const tree = String(files.get('Hatch docs/2 Writing/The file tree and tag colors.md'))
    expect(tree).toContain('`[text](Projects/Cabin.md)`')
  })

  it('names a note by its first heading, without characters a file name can hold', () => {
    expect(titleOf('# React hooks (`@hatchmd/react`)\n', 'react.md')).toBe('React hooks (@hatchmd react)')
    expect(titleOf('---\na: 1\n---\n# Docs: sites\n', 'x.md')).toBe('Docs sites')
  })

  it('converts inside steps and tabs, but not inside the code they hold', () => {
    const text = ['````steps', 'step: One', '[a](b.md)', '```sh', 'npm i', '```', '````', '```js', 'x', '```'].join('\n')
    expect(codeLines(text)).toEqual([false, false, false, true, true, true, false, true, true, true])
  })

  it('leaves the In the code section out of the site', () => {
    expect(forReaders('Use it.\n\n## In the code\n\n- `a.ts`\n\n## Limits\n\nTen.\n')).toBe('Use it.\n\n## Limits\n\nTen.\n')
    expect(forReaders('Use it.\n\n## In the code\n\n- `a.ts`\n')).toBe('Use it.\n')
    const { files } = buildDocsVault(root)
    expect([...files.values()].some((f) => typeof f === 'string' && f.includes('## In the code'))).toBe(false)
  })
})
