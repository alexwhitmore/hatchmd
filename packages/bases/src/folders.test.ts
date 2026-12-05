import { describe, expect, it } from 'vitest'
import { MemoryFileSystem, moveWithLinks, Vault } from '@hatch/vault'
import { folderRefsRewriter, mapBaseBlocks, moveFolderInExpr, moveFolderRefs, moveFolderRefsInNote, parseBase, runView, vaultFiles } from './index.ts'

const OLD_NEW = [['Old', 'Archive/New']] as const

describe('folder strings in one expression', () => {
  it('follows inFolder() and file.folder comparisons', () => {
    expect(moveFolderInExpr('file.inFolder("Old")', OLD_NEW)).toBe('file.inFolder("Archive/New")')
    expect(moveFolderInExpr("file.inFolder('Old/Sub')", OLD_NEW)).toBe("file.inFolder('Archive/New/Sub')")
    expect(moveFolderInExpr('file.folder == "Old"', OLD_NEW)).toBe('file.folder == "Archive/New"')
    expect(moveFolderInExpr('file.folder != "Old/Sub"', OLD_NEW)).toBe('file.folder != "Archive/New/Sub"')
    expect(moveFolderInExpr('"Old" == file.folder', OLD_NEW)).toBe('"Archive/New" == file.folder')
  })

  it('leaves other folders, other strings and other properties alone', () => {
    for (const same of [
      'file.inFolder("Older")',
      'file.inFolder("Elsewhere/Old")',
      'file.folder == "old"',
      'status == "Old"',
      'file.name == "Old"',
      'file.hasTag("Old")',
      'file.inFolder("")',
      'file.inFolder(folderName)',
    ]) {
      expect(moveFolderInExpr(same, OLD_NEW)).toBe(same)
    }
  })

  it('treats inFolder() as the app does: case and end slashes do not matter', () => {
    expect(moveFolderInExpr('file.inFolder("old/")', OLD_NEW)).toBe('file.inFolder("Archive/New/")')
    expect(moveFolderInExpr('file.inFolder("/OLD")', OLD_NEW)).toBe('file.inFolder("/Archive/New")')
    // == compares exactly
    expect(moveFolderInExpr('file.folder == "Old/"', OLD_NEW)).toBe('file.folder == "Old/"')
  })

  it('changes every mention in a longer filter', () => {
    expect(moveFolderInExpr('file.inFolder("Old") && status != "done" || file.folder == "Old/Sub"', OLD_NEW)).toBe(
      'file.inFolder("Archive/New") && status != "done" || file.folder == "Archive/New/Sub"',
    )
  })
})

describe('folder strings in a .base file', () => {
  const base = `# Reading
filters:
  and:
    - file.inFolder("Old")
    - 'file.ext == "md"'
views:
  - type: table
    name: Table
    filters:
      or:
        - file.folder == "Old/Sub"
        - 'status != "done"'
    order:
      - file.name
`

  it('changes only the folder strings and keeps the rest as written', () => {
    const next = moveFolderRefs(base, OLD_NEW)
    expect(next).toBe(base.replace('inFolder("Old")', 'inFolder("Archive/New")').replace('"Old/Sub"', '"Archive/New/Sub"'))
    expect(next).toContain('# Reading')
  })

  it('reaches strings quoted either way in YAML', () => {
    const src = `filters: 'file.folder == "Old"'\nviews:\n  - type: table\n    filters: "file.inFolder(\\"Old\\")"\n`
    expect(moveFolderRefs(src, OLD_NEW)).toBe(`filters: 'file.folder == "Archive/New"'\nviews:\n  - type: table\n    filters: "file.inFolder(\\"Archive/New\\")"\n`)
  })

  it('changes a filter written over several lines in place, keeping comments and numbers as written', () => {
    const src = `# my collection
filters:
  and:
    - >-
      file.inFolder("Old") &&
      status != "done"
properties:
  price: 1.50
  code: 0012
  empty:
views:
  - type: table
    name: Old   # comment
`
    expect(moveFolderRefs(src, OLD_NEW)).toBe(src.replace('inFolder("Old")', 'inFolder("Archive/New")'))
  })

  it('never writes the file out again: a folder string it cannot change in place throws', () => {
    // An escape YAML reads as "l": the text never says "Old" as such
    const src = 'filters: "file.inFolder(\\"O\\x6cd\\")"\nprice: 1.50\n'
    expect(() => moveFolderRefs(src, OLD_NEW)).toThrow(/could not be changed/)
  })

  it('is the same text when no filter names the folder, or the file is not a collection', () => {
    expect(moveFolderRefs(base, [['Elsewhere', 'Else']])).toBe(base)
    expect(moveFolderRefs(base, [])).toBe(base)
    expect(moveFolderRefs('filters: [unclosed\n  folder: "Old"', OLD_NEW)).toBe('filters: [unclosed\n  folder: "Old"')
  })
})

describe('base blocks in a note', () => {
  const note = [
    '# Reading',
    '',
    '```base',
    'filters:',
    '  and:',
    '    - file.inFolder("Old")',
    '```',
    '',
    'Mentions file.inFolder("Old") in prose.',
    '',
    '```js',
    'file.inFolder("Old")',
    '```',
    '',
    '~~~base',
    'filters: file.folder == "Old"',
    '~~~',
    '',
    '````md',
    '```base',
    'filters: file.inFolder("Old")',
    '```',
    '````',
    '',
  ].join('\n')

  it('changes the base fences and nothing else, not even a base example inside another code block', () => {
    const next = moveFolderRefsInNote(note, OLD_NEW)
    expect(next).toBe(note.replace('    - file.inFolder("Old")', '    - file.inFolder("Archive/New")').replace('filters: file.folder == "Old"', 'filters: file.folder == "Archive/New"'))
    expect(next).toContain('Mentions file.inFolder("Old") in prose.')
    expect(next).toContain('```js\nfile.inFolder("Old")\n```')
    expect(next).toContain('````md\n```base\nfilters: file.inFolder("Old")')
  })

  it('maps each base block once and keeps empty ones', () => {
    const seen: string[] = []
    mapBaseBlocks('```base\n```\n```base\na: 1\n```\n', (b) => (seen.push(b), b))
    expect(seen).toEqual(['a: 1'])
  })
})

describe('moving a folder in a vault', () => {
  const baseFile = 'filters:\n  and:\n    - file.inFolder("Projects")\nviews:\n  - type: table\n    name: Table\n'
  const seed = () => ({
    'Projects/A.md': '# A\n',
    'Projects/Sub/B.md': '# B\n',
    'Projects/Projects.base': 'filters: file.inFolder("Projects")\n',
    'Dashboards/Open.base': baseFile,
    'Dashboards/Other.base': 'filters: file.inFolder("Elsewhere")\n',
    'Home.md': '# Home\n\n```base\nfilters:\n  and:\n    - file.inFolder("Projects/Sub")\n```\n\nSee [[A]].\n',
    'Quiet.md': '# Quiet\n\nNothing here.\n',
  })

  it('rewrites collections that name the folder, in .base files and in notes', async () => {
    const fs = new MemoryFileSystem(seed())
    const vault = await Vault.open(fs, 'V')
    const wrote: string[] = []
    const out = await moveWithLinks(vault, 'Projects', 'Work/Active', { rewriters: [folderRefsRewriter], wrote: (p) => wrote.push(p) })
    expect(out.failed).toEqual([])
    expect(await fs.readText('Dashboards/Open.base')).toBe(baseFile.replace('"Projects"', '"Work/Active"'))
    expect(await fs.readText('Work/Active/Projects.base')).toBe('filters: file.inFolder("Work/Active")\n')
    expect(await fs.readText('Home.md')).toBe('# Home\n\n```base\nfilters:\n  and:\n    - file.inFolder("Work/Active/Sub")\n```\n\nSee [[A]].\n')
    expect(await fs.readText('Dashboards/Other.base')).toBe('filters: file.inFolder("Elsewhere")\n')
    expect(await fs.readText('Quiet.md')).toBe('# Quiet\n\nNothing here.\n')
    expect(out.updated.sort()).toEqual(['Dashboards/Open.base', 'Home.md', 'Work/Active/Projects.base'])
    expect(wrote.sort()).toEqual(['Dashboards/Open.base', 'Work/Active/Projects.base'])
  })

  it('does the same for a rename, and leaves collections alone when a note moves', async () => {
    const fs = new MemoryFileSystem(seed())
    const vault = await Vault.open(fs, 'V')
    await moveWithLinks(vault, 'Projects/A.md', 'Elsewhere/A.md', { rewriters: [folderRefsRewriter] })
    expect(await fs.readText('Dashboards/Open.base')).toBe(baseFile)
    await moveWithLinks(vault, 'Projects/Sub', 'Projects/Parts', { rewriters: [folderRefsRewriter] })
    expect(await fs.readText('Home.md')).toContain('file.inFolder("Projects/Parts")')
    expect(await fs.readText('Dashboards/Open.base')).toBe(baseFile)
  })

  it('lists a collection it cannot change in place as not updated, and leaves it as it was', async () => {
    const odd = 'filters: "file.inFolder(\\"Pro\\x6aects\\")"\nprice: 1.50\n'
    const fs = new MemoryFileSystem({ ...seed(), 'Dashboards/Odd.base': odd })
    const vault = await Vault.open(fs, 'V')
    const out = await moveWithLinks(vault, 'Projects', 'Work', { rewriters: [folderRefsRewriter] })
    expect(out.failed).toEqual(['Dashboards/Odd.base'])
    expect(await fs.readText('Dashboards/Odd.base')).toBe(odd)
    expect(await fs.readText('Dashboards/Open.base')).toBe(baseFile.replace('"Projects"', '"Work"'))
  })

  it('lists the same notes afterwards', async () => {
    const fs = new MemoryFileSystem(seed())
    const vault = await Vault.open(fs, 'V')
    const list = async () => {
      const doc = parseBase(await fs.readText('Dashboards/Open.base'))
      const r = runView(doc, 0, { files: vaultFiles(vault), self: null, resolve: () => null, backlinks: () => [] })
      return r.rows.map((x) => x.file.basename).sort()
    }
    expect(await list()).toEqual(['A', 'B', 'Projects'])
    await moveWithLinks(vault, 'Projects', 'Work/Active', { rewriters: [folderRefsRewriter] })
    expect(await list()).toEqual(['A', 'B', 'Projects'])
  })
})
