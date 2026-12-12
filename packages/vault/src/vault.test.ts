import { mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { indexNote, MemoryFileSystem, moveWithLinks, Vault, type VaultEvent } from './index.ts'
import { NodeFileSystem } from './node-fs.ts'

const DEMO = join(import.meta.dirname, '../../../fixtures/demo-vault')

describe('vault', async () => {
  const vault = await Vault.open(new NodeFileSystem(DEMO), 'Demo')

  it('indexes notes with titles, tags and links', () => {
    const cabin = vault.get('Projects/Cabin.md')!
    expect(cabin.title).toBe('Cabin build')
    expect(cabin.tags).toEqual(['build', 'off-grid'])
    expect(cabin.embeds).toEqual(['site-sketch.png'])
    // Pictures a component names count as used, so the Files panel never offers to delete them
    expect(indexNote('a.md', '```carousel\nslides:\n  - image: "[[Cabin.assets/porch plan.png]]"\n  - image: "[[b.jpg|alt]]"\n```\n\n```js\nconst x = "[[note]]"\n```\n', 0, 0).embeds).toEqual([
      'Cabin.assets/porch plan.png',
      'b.jpg',
    ])
    const journal = vault.get('Journal/2026-11-28.md')!
    expect(journal.tags.sort()).toEqual(['hatch', 'journal'])
  })

  it('hides attachment folders from the tree', () => {
    const json = JSON.stringify(vault.tree())
    expect(json).not.toContain('.assets')
    expect(vault.tree().map((n) => n.name)).toEqual(['Journal', 'Projects', 'Reading', 'Obsidian', 'Welcome'])
  })

  it('resolves links like Obsidian', () => {
    expect(vault.resolveLink('Projects/Cabin')).toBe('Projects/Cabin.md')
    expect(vault.resolveLink('Cabin')).toBe('Projects/Cabin.md')
    expect(vault.resolveLink('site-sketch.png', 'Projects/Cabin.md')).toBe('Projects/Cabin.assets/site-sketch.png')
    expect(vault.resolveLink('Welcome#What makes it different')).toBe('Welcome.md')
    expect(vault.resolveLink('Nope')).toBeNull()
  })

  it('a dot in a note’s name isn’t an extension', async () => {
    const v = await Vault.open(new MemoryFileSystem({ 'Docs/Next.js Glossary.md': '# G\n', 'Docs/page.js.md': '# page.js\n', 'Docs/app.js': 'x' }))
    expect(v.resolveLink('Next.js Glossary#Foo')).toBe('Docs/Next.js Glossary.md')
    expect(v.resolveLink('page.js')).toBe('Docs/page.js.md')
    // A file with that very name still wins
    expect(v.resolveLink('app.js')).toBe('Docs/app.js')
  })

  it('finds backlinks', () => {
    expect(
      vault
        .backlinks('Welcome.md')
        .map((b) => b.note.path)
        .sort(),
    ).toEqual(['Obsidian.md', 'Projects/Cabin.md'])
  })

  it('narrows search with filters: tags, folders, properties and left-out words', async () => {
    const v = await Vault.open(
      new MemoryFileSystem({
        'Projects/Cabin.md': '---\nstatus: in progress\ntags: [work]\n---\n# Cabin\nCedar roof.\n',
        'Projects/Porch.md': '---\nstatus: done\n---\n# Porch\nCedar deck.\n',
        'Reading/Cedar.md': '# Cedar\nA book. #work\n',
      }),
    )
    const paths = (q: string) =>
      v
        .search(q)
        .map((h) => h.path)
        .sort()
    expect(paths('cedar path:Projects')).toEqual(['Projects/Cabin.md', 'Projects/Porch.md'])
    expect(paths('#work')).toEqual(['Projects/Cabin.md', 'Reading/Cedar.md'])
    expect(paths('status:"in progress"')).toEqual(['Projects/Cabin.md'])
    expect(paths('cedar -path:Reading -status:done')).toEqual(['Projects/Cabin.md'])
    // Only names some note has become filters
    expect(v.parseQuery('status:done mood:ok').map((p) => p.kind)).toEqual(['property', 'word'])
  })

  it('searches by title, tag and body', () => {
    expect(vault.search('cabin')[0]!.path).toBe('Projects/Cabin.md')
    expect(vault.search('overhang')[0]!.path).toBe('Journal/2026-11-28.md')
    expect(vault.search('red ris')[0]!.path).toBe('Reading/Red Rising.md')
  })

  it('reads notes byte for byte', async () => {
    expect(await vault.read('Welcome.md')).toBe(readFileSync(join(DEMO, 'Welcome.md'), 'utf8'))
  })
})

describe('writing', () => {
  it('creates notes with free names and stores attachments next to the note', async () => {
    const v = await Vault.open(new MemoryFileSystem({ 'Ideas/Hatch.md': '# Hatch' }))
    const a = await v.create('Ideas', 'Hatch')
    expect(a.path).toBe('Ideas/Hatch 1.md')
    const img = await v.saveAttachment('Ideas/Hatch.md', 'Screen Shot.png', new Uint8Array([1, 2, 3]))
    expect(img).toEqual({ path: 'Ideas/Hatch.assets/Screen Shot.png', link: 'Hatch.assets/Screen Shot.png' })
    const again = await v.saveAttachment('Ideas/Hatch.md', 'Screen Shot.png', new Uint8Array([4]))
    expect(again.path).toBe('Ideas/Hatch.assets/Screen Shot 1.png')
    expect(v.attachmentsFor('Ideas/Hatch.md')).toHaveLength(2)
    expect(v.resolveLink('Hatch.assets/Screen%20Shot.png', 'Ideas/Hatch.md')).toBe('Ideas/Hatch.assets/Screen Shot.png')
  })

  it('writes over a file, never a note or a file it has not seen', async () => {
    const v = await Vault.open(new MemoryFileSystem({ 'Data/sales.csv': 'a,b\n1,2\n', 'Note.md': '# Note' }))
    await v.writeBinary('Data/sales.csv', new TextEncoder().encode('a,b\n3,4\n'))
    expect(await v.read('Data/sales.csv')).toBe('a,b\n3,4\n')
    await expect(v.writeBinary('Note.md', new Uint8Array([1]))).rejects.toThrow()
    await expect(v.writeBinary('Data/new.csv', new Uint8Array([1]))).rejects.toThrow()
  })

  it('refuses paths outside the vault', async () => {
    const v = await Vault.open(new MemoryFileSystem())
    await expect(v.write('../escape.md', 'x')).rejects.toThrow(/escapes/)
  })
})

describe('natural language search', async () => {
  const vault = await Vault.open(new NodeFileSystem(DEMO), 'Demo')
  it('ranks notes for a question an agent would ask', () => {
    expect(vault.search('what is the v0.1 goal for hatch?')[0]!.path).toBe('Journal/2026-11-28.md')
    expect(vault.search('how much will the land cost')[0]!.path).toBe('Projects/Cabin.md')
  })
})

describe('renames and outside changes', () => {
  it('updates wikilinks that pointed at a renamed note', async () => {
    const v = await Vault.open(new MemoryFileSystem({ 'A.md': 'See [[B]] and [[B#Part|alias]] and ![[B]]', 'B.md': '# B', 'C.md': 'no links' }))
    const sources = v.backlinks('B.md').map((b) => b.note.path)
    await v.rename('B.md', 'Renamed.md')
    await v.updateLinks(sources, 'B.md', 'Renamed.md')
    expect(await v.read('A.md')).toBe('See [[Renamed]] and [[Renamed#Part|alias]] and ![[Renamed]]')
    expect(v.backlinks('Renamed.md').map((b) => b.note.path)).toEqual(['A.md'])
  })
  it('syncFromDisk re-reads only what changed', async () => {
    const fs = new MemoryFileSystem({ 'A.md': '# A', 'B.md': '# B' })
    const v = await Vault.open(fs)
    await new Promise((r) => {
      setTimeout(r, 5)
    })
    await fs.writeText('A.md', '# A2')
    await fs.remove('B.md')
    await fs.writeText('C.md', '# C')
    expect(await v.syncFromDisk()).toEqual({ changed: 2, removed: 1 })
    expect(v.get('A.md')!.title).toBe('A2')
    expect(v.get('B.md')).toBeUndefined()
  })
})

describe('node filesystem safety', () => {
  it('refuses to write through a symlink that leaves the vault', async () => {
    const root = mkdtempSync(join(tmpdir(), 'hatch-'))
    const outside = mkdtempSync(join(tmpdir(), 'outside-'))
    symlinkSync(outside, join(root, 'link'))
    const fs = new NodeFileSystem(root)
    await expect(fs.writeText('link/evil.md', 'x')).rejects.toThrow(/escapes/)
    await expect(fs.remove('')).rejects.toThrow(/root/)
  })

  it('refuses to read, move or delete through a link that leaves the vault', async () => {
    const root = mkdtempSync(join(tmpdir(), 'hatch-'))
    const outside = mkdtempSync(join(tmpdir(), 'outside-'))
    writeFileSync(join(outside, 'secret.md'), 'x')
    symlinkSync(outside, join(root, 'link'))
    symlinkSync(join(outside, 'secret.md'), join(root, 'file.md'))
    const fs = new NodeFileSystem(root)
    await expect(fs.readText('link/secret.md')).rejects.toThrow(/escapes/)
    await expect(fs.readText('file.md')).rejects.toThrow(/escapes/)
    await expect(fs.readBinary('link/secret.md')).rejects.toThrow(/escapes/)
    await expect(fs.rename('link/secret.md', 'mine.md')).rejects.toThrow(/escapes/)
    await expect(fs.remove('link/secret.md')).rejects.toThrow(/escapes/)
    expect(await fs.exists('link/secret.md')).toBe(false)
    await expect(fs.list('link')).rejects.toThrow(/escapes/)
    expect(readFileSync(join(outside, 'secret.md'), 'utf8')).toBe('x')
    // Notes in the vault itself still work
    await fs.writeText('a/b.md', 'hi')
    expect(await fs.readText('a/b.md')).toBe('hi')
    await fs.rename('a/b.md', 'c.md')
    await fs.remove('a')
    expect(await fs.exists('c.md')).toBe(true)
  })
})

describe('review 2: names and links', () => {
  it('never overwrites a note whose name differs only in case', async () => {
    const v = await Vault.open(new MemoryFileSystem({ 'Ideas.md': '# Ideas', 'Draft.md': '# Draft', 'journal/2026-11-28.md': '# today' }))
    await expect(v.rename('Draft.md', 'ideas.md')).rejects.toThrow(/Ideas\.md/)
    await expect(v.write('ideas.md', 'x')).rejects.toThrow(/already exists/)
    expect(v.freePath('IDEAS.md')).toBe('Ideas 1.md')
    expect(v.findPath('Journal/2026-11-28.md')).toBe('journal/2026-11-28.md')
    expect((await v.create('Journal', 'Tomorrow')).path).toBe('journal/Tomorrow.md')
    await v.rename('Draft.md', 'draft.md')
    expect(v.get('draft.md')).toBeTruthy()
  })
  it('rewrites links case-insensitively and leaves code alone', async () => {
    const text = 'See [[note 3]] and [[Note 3#H|alias]].\n\n`[[Note 3]]` stays.\n\n```\n[[Note 3]]\n```\n\n$$\n[[Note 3]]\n$$\nEnd [[NOTE 3]]'
    const v = await Vault.open(new MemoryFileSystem({ 'A.md': text, 'Note 3.md': '# N' }))
    await v.rename('Note 3.md', 'Renamed.md')
    await v.updateLinks(['A.md'], 'Note 3.md', 'Renamed.md')
    expect(await v.read('A.md')).toBe('See [[Renamed]] and [[Renamed#H|alias]].\n\n`[[Note 3]]` stays.\n\n```\n[[Note 3]]\n```\n\n$$\n[[Note 3]]\n$$\nEnd [[Renamed]]')
  })
})

describe('folders', () => {
  const names = (v: Vault) => v.tree().map((n) => `${n.kind}:${n.path}`)

  it('lists spreadsheets (.csv, .tsv) beside notes, but not other attachments', async () => {
    const v = await Vault.open(new MemoryFileSystem({ 'a.md': '# A\n', 'Orders.csv': 'a,b\n', 'Log.tsv': 'a\tb\n', 'pic.png': new Uint8Array([1]) }), 'V')
    expect(names(v)).toEqual(['note:a.md', 'sheet:Log.tsv', 'sheet:Orders.csv'])
  })

  it('creates an empty folder that survives reopening the vault', async () => {
    const fs = new MemoryFileSystem({ 'a.md': '# A\n' })
    const v = await Vault.open(fs, 'V')
    const events: string[] = []
    v.on((e) => events.push(e.type))
    const path = await v.createFolder('', 'Ideas')
    expect(path).toBe('Ideas')
    expect(await fs.exists('Ideas')).toBe(true)
    expect(names(v)).toEqual(['folder:Ideas', 'note:a.md'])
    expect(events).toEqual(['reindexed'])
    // A fresh index reads it back from the disk
    expect(names(await Vault.open(fs, 'V'))).toEqual(['folder:Ideas', 'note:a.md'])
    // So does an index opened from a snapshot
    const snap = JSON.parse(JSON.stringify(v.snapshot()))
    expect(names(Vault.fromSnapshot(fs, 'V', snap)!)).toEqual(['folder:Ideas', 'note:a.md'])
  })

  it('nests, picks a free name and cleans the name', async () => {
    const fs = new MemoryFileSystem({ 'Projects/Cabin.md': '# Cabin\n' })
    const v = await Vault.open(fs, 'V')
    expect(await v.createFolder('Projects')).toBe('Projects/Untitled folder')
    expect(await v.createFolder('Projects')).toBe('Projects/Untitled folder 1')
    // Same name in another case is the same folder on macOS and Windows
    expect(await v.createFolder('', 'projects')).toBe('projects 1')
    expect(await v.createFolder('projects', 'Plans')).toBe('Projects/Plans')
    expect(await v.createFolder('', '.hidden/x')).toBe('hidden-x')
    expect(await v.createFolder('', 'v1.2')).toBe('v1.2')
    expect(await v.createFolder('', 'v1.2')).toBe('v1.2 1')
    expect(v.hasFolder('Projects/Plans')).toBe(true)
    expect(v.hasFolder('Nope')).toBe(false)
  })

  it('new notes land in a folder made this way', async () => {
    const v = await Vault.open(new MemoryFileSystem({}), 'V')
    const folder = await v.createFolder('', 'Inbox')
    const note = await v.create(folder, 'Untitled')
    expect(note.path).toBe('Inbox/Untitled.md')
    expect(v.tree()[0]!.children!.map((c) => c.path)).toEqual(['Inbox/Untitled.md'])
  })

  it('renames and deletes only empty folders', async () => {
    const fs = new MemoryFileSystem({ 'Full/a.md': '# A\n' })
    const v = await Vault.open(fs, 'V')
    await v.createFolder('', 'Empty')
    expect(v.isEmptyFolder('Empty')).toBe(true)
    expect(v.isEmptyFolder('Full')).toBe(false)
    expect(await v.renameEmptyFolder('Empty', 'Later')).toBe('Later')
    expect(await fs.exists('Empty')).toBe(false)
    expect(await fs.exists('Later')).toBe(true)
    // A taken name gets a number
    await v.createFolder('', 'Other')
    expect(await v.renameEmptyFolder('Other', 'Later')).toBe('Later 1')
    await expect(v.renameEmptyFolder('Full', 'X')).rejects.toThrow(/empty/)
    await expect(v.removeEmptyFolder('Full')).rejects.toThrow(/empty/)
    await v.removeEmptyFolder('Later')
    expect(names(v)).toEqual(['folder:Full', 'folder:Later 1'])
    expect(names(await Vault.open(fs, 'V'))).toEqual(['folder:Full', 'folder:Later 1'])
  })

  it('keeps a folder after its last note is deleted, and sees folders made outside', async () => {
    const fs = new MemoryFileSystem({ 'Solo/a.md': '# A\n', 'b.md': '# B\n', '.hatch/x.json': '{}', 'b.assets/i.png': new Uint8Array([1]) })
    const v = await Vault.open(fs, 'V')
    await v.remove('Solo/a.md')
    expect(names(v)).toEqual(['folder:Solo', 'note:b.md'])
    await fs.mkdir('Outside')
    const events: string[] = []
    v.on((e) => events.push(e.type))
    await v.syncFromDisk()
    expect(names(v)).toEqual(['folder:Outside', 'folder:Solo', 'note:b.md'])
    expect(events).toEqual(['reindexed'])
  })
})

describe('moving and deleting folders with notes in them', () => {
  const seed = () => ({
    'Welcome.md': 'See [[Cabin]], [[Projects/Cabin|the cabin]], [[Projects/Cabin#Budget]] and [md](Projects/Cabin.md#budget).\n\n![[plan.png]] `[[Projects/Cabin]]`\n',
    'Projects/Cabin.md': '# Cabin\n\nNext to [Roof](Roof.md), [the roof](./Sub/Deep%20note.md) and [[Welcome]]. Up: [home](../Welcome.md)\n\n![](Cabin.assets/plan.png)\n',
    'Projects/Roof.md': '# Roof\n',
    'Projects/Sub/Deep note.md': 'Back to [cabin](../Cabin.md)\n',
    'Projects/Cabin.assets/plan.png': new Uint8Array([1, 2]),
    'Projects/Board.canvas': '{}',
    'Other/Note.md': '[cabin](../Projects/Cabin.md) and [[Roof]]\n',
    '.hatch/comments/Projects/Cabin.md.json': '{}',
  })
  /** A file system that cannot rename a folder, like the browser's */
  class FileByFile extends MemoryFileSystem {
    override readonly movesFolders = false as unknown as true
    renames: string[] = []
    override async rename(from: string, to: string) {
      if (
        !(await this.readBinary(from).then(
          () => true,
          () => false,
        ))
      )
        throw new Error('Cannot rename a folder here')
      this.renames.push(from)
      this.renames.push(`${from} -> ${to}`)
      return super.rename(from, to)
    }
  }
  const moveMap = (v: Vault, from: string, to: string) => new Map(v.folderContents(from).files.map((f) => [f, to + f.slice(from.length)]))

  for (const [label, make] of [
    ['a file system that renames folders', () => new MemoryFileSystem(seed())],
    ['a file system that moves file by file', () => new FileByFile(seed())],
  ] as const) {
    it(`renames a folder with everything in it on ${label}`, async () => {
      const fs = make()
      const v = await Vault.open(fs, 'V')
      await v.createFolder('Projects', 'Empty')
      const events: VaultEvent[] = []
      v.on((e) => events.push(e))
      const moves = await v.move('Projects', 'Work')
      expect(moves.map((m) => m[0]).sort()).toEqual(['Projects/Board.canvas', 'Projects/Cabin.assets/plan.png', 'Projects/Cabin.md', 'Projects/Roof.md', 'Projects/Sub/Deep note.md'])
      expect(moves.find((m) => m[0] === 'Projects/Sub/Deep note.md')![1]).toBe('Work/Sub/Deep note.md')
      expect(events.map((e) => e.type)).toEqual(['moved'])
      expect(await fs.exists('Projects')).toBe(false)
      expect(await fs.exists('Work/Empty')).toBe(true)
      expect(await v.read('Work/Roof.md')).toBe('# Roof\n')
      expect([...(await fs.readBinary('Work/Cabin.assets/plan.png'))]).toEqual([1, 2])
      // The index moved without re-reading: same answers as a fresh one
      const fresh = await Vault.open(fs, 'V')
      expect(v.allNotes().map((n) => [n.path, n.title, n.folder])).toEqual(fresh.allNotes().map((n) => [n.path, n.title, n.folder]))
      expect(v.allFiles()).toEqual(fresh.allFiles())
      expect(v.folders()).toEqual(fresh.folders())
      expect(v.hasFolder('Projects')).toBe(false)
      expect(
        v
          .backlinks('Work/Cabin.md')
          .map((b) => b.note.path)
          .sort(),
      ).toEqual(['Other/Note.md', 'Welcome.md', 'Work/Sub/Deep note.md'])
      expect(v.tree().map((n) => n.path)).toEqual(['Other', 'Work', 'Welcome.md'])
    })
  }

  it('moves a folder file by file only where it has to', async () => {
    const fs = new FileByFile(seed())
    const v = await Vault.open(fs, 'V')
    // A file the index has not seen yet goes along
    await fs.writeText('Projects/New outside.md', 'x')
    await v.move('Projects', 'Work')
    expect(fs.renames).toHaveLength(12)
    expect(await fs.exists('Work/New outside.md')).toBe(true)
    expect(v.has('Work/New outside.md')).toBe(true)
  })

  it('changes only the capitals by way of another name where files are copied', async () => {
    const fs = new FileByFile(seed())
    const v = await Vault.open(fs, 'V')
    const moves = await v.move('Projects', 'projects')
    expect(moves).toContainEqual(['Projects/Sub/Deep note.md', 'projects/Sub/Deep note.md'])
    expect(fs.renames).not.toContain('Projects/Roof.md -> projects/Roof.md')
    expect(await v.read('projects/Roof.md')).toBe('# Roof\n')
    expect(v.hasFolder('Projects moving')).toBe(false)
    expect(v.allFiles()).toEqual((await Vault.open(fs, 'V')).allFiles())
  })

  it('moves a folder into another, and refuses to put it inside itself or over something', async () => {
    const v = await Vault.open(new MemoryFileSystem(seed()), 'V')
    await expect(v.move('Projects', 'Projects/Sub/Projects')).rejects.toThrow(/into itself/)
    await expect(v.move('Projects', 'other')).rejects.toThrow(/already exists/)
    await expect(v.move('Nope', 'X')).rejects.toThrow(/not in this vault/)
    await v.move('Projects/Sub', 'Other/Sub')
    expect(v.get('Other/Sub/Deep note.md')).toBeTruthy()
    expect(v.hasFolder('Projects/Sub')).toBe(false)
    // A lone note moves the same way
    await v.move('Welcome.md', 'Other/Sub/Welcome.md')
    expect(v.get('Other/Sub/Welcome.md')!.folder).toBe('Other/Sub')
    // Only the capitals change: the same folder on some disks, and allowed
    await v.move('Other', 'other')
    expect(v.get('other/Note.md')).toBeTruthy()
  })

  it('fixes links across a folder rename and leaves the ones that still work', async () => {
    const v = await Vault.open(new MemoryFileSystem(seed()), 'V')
    const moves = moveMap(v, 'Projects', 'Work')
    const fixes = v.planLinkFixes(moves)
    expect(fixes.sources).toEqual(['Other/Note.md', 'Welcome.md'])
    const welcome = fixes.fix(await v.read('Welcome.md'), 'Welcome.md')
    // By name: untouched. By path: the new path, with its alias and heading. Code: untouched.
    expect(welcome).toBe('See [[Cabin]], [[Work/Cabin|the cabin]], [[Work/Cabin#Budget]] and [md](Work/Cabin.md#budget).\n\n![[plan.png]] `[[Projects/Cabin]]`\n')
    expect(fixes.fix(await v.read('Other/Note.md'), 'Other/Note.md')).toBe('[cabin](../Work/Cabin.md) and [[Roof]]\n')
    // Notes inside the folder link to each other the same way as before
    const cabin = await v.read('Projects/Cabin.md')
    expect(fixes.fix(cabin, 'Projects/Cabin.md')).toBe(cabin)
    await v.move('Projects', 'Work')
    for (const [path, text] of [['Welcome.md', welcome]] as const) await v.write(path, text)
    expect(v.resolveLink('Work/Cabin', 'Welcome.md')).toBe('Work/Cabin.md')
    expect(v.backlinks('Work/Cabin.md').map((b) => b.note.path)).toContain('Welcome.md')
  })

  it('fixes the relative links of a note that moves on its own', async () => {
    const v = await Vault.open(new MemoryFileSystem(seed()), 'V')
    const moves = new Map([
      ['Projects/Cabin.md', 'Other/Deep/Cabin.md'],
      ['Projects/Cabin.assets/plan.png', 'Other/Deep/Cabin.assets/plan.png'],
    ])
    const fixes = v.planLinkFixes(moves)
    expect(fixes.sources).toEqual(['Other/Note.md', 'Projects/Cabin.md', 'Projects/Sub/Deep note.md', 'Welcome.md'])
    expect(fixes.fix(await v.read('Projects/Cabin.md'), 'Projects/Cabin.md')).toBe(
      '# Cabin\n\nNext to [Roof](../../Projects/Roof.md), [the roof](../../Projects/Sub/Deep%20note.md) and [[Welcome]]. Up: [home](../../Welcome.md)\n\n![](Cabin.assets/plan.png)\n',
    )
    expect(fixes.fix(await v.read('Projects/Sub/Deep note.md'), 'Projects/Sub/Deep note.md')).toBe('Back to [cabin](../../Other/Deep/Cabin.md)\n')
    expect(fixes.fix(await v.read('Other/Note.md'), 'Other/Note.md')).toBe('[cabin](Deep/Cabin.md) and [[Roof]]\n')
  })

  it('points a link at the full path when a name is shared, and renames like before', async () => {
    const v = await Vault.open(new MemoryFileSystem({ 'A/Note.md': 'a', 'B/Note.md': 'b', 'Index.md': '[[Note]] [[B/Note]] [[note|x]] [[Old name]] [[Old name.md]]', 'Old name.md': 'o' }), 'V')
    // "Note" finds A/Note.md (the shorter path). Once A is deeper than B it would find the other one.
    const deep = v.planLinkFixes(new Map([['A/Note.md', 'B/C/D/Note.md']]))
    expect(deep.fix(await v.read('Index.md'), 'Index.md')).toBe('[[B/C/D/Note]] [[B/Note]] [[B/C/D/Note|x]] [[Old name]] [[Old name.md]]')
    const renamed = v.planLinkFixes(new Map([['Old name.md', 'New name.md']]))
    expect(renamed.fix(await v.read('Index.md'), 'Index.md')).toBe('[[Note]] [[B/Note]] [[note|x]] [[New name]] [[New name.md]]')
  })

  it('deletes a folder with everything in it', async () => {
    const fs = new MemoryFileSystem(seed())
    const v = await Vault.open(fs, 'V')
    expect(v.folderContents('Projects')).toEqual({
      files: ['Projects/Board.canvas', 'Projects/Cabin.assets/plan.png', 'Projects/Cabin.md', 'Projects/Roof.md', 'Projects/Sub/Deep note.md'],
      folders: ['Projects/Cabin.assets', 'Projects/Sub'],
    })
    const events: VaultEvent[] = []
    v.on((e) => events.push(e))
    const removed = await v.removeFolder('Projects')
    expect(removed).toHaveLength(5)
    expect(events).toEqual([{ type: 'reindexed', changed: [], removed }])
    expect(await fs.exists('Projects')).toBe(false)
    expect(v.allNotes().map((n) => n.path)).toEqual(['Other/Note.md', 'Welcome.md'])
    expect(v.hasFolder('Projects')).toBe(false)
    expect(v.backlinks('Projects/Cabin.md')).toEqual([])
    await expect(v.removeFolder('')).rejects.toThrow(/root/)
    await expect(v.removeFolder('Welcome.md')).rejects.toThrow(/file/)
  })
})

describe('review: files the index has not seen are never lost', () => {
  /** Copies file by file, like the browser's file system, and refuses to copy over a file, like it does */
  class FileByFile extends MemoryFileSystem {
    override readonly movesFolders = false as unknown as true
    override async rename(from: string, to: string) {
      if (await this.exists(to)) throw new Error(`"${to}" already exists`)
      await this.writeBinary(to, await this.readBinary(from))
      await this.remove(from)
    }
  }

  for (const [label, make] of [
    ['memory', async () => ({ fs: new MemoryFileSystem({ 'a.md': '# a\n' }) })],
    [
      'disk',
      async () => {
        const root = mkdtempSync(join(tmpdir(), 'hatch-rm-'))
        writeFileSync(join(root, 'a.md'), '# a\n')
        return { fs: new NodeFileSystem(root) }
      },
    ],
  ] as const) {
    it(`deletes or renames a folder the index thinks is empty only when it is empty on disk (${label})`, async () => {
      const { fs } = await make()
      const v = await Vault.open(fs, 'V')
      const p = await v.createFolder('', 'Projects')
      // Another app (or sync) puts a note there before the index has seen it
      await fs.writeText('Projects/plan.md', 'important')
      expect(v.isEmptyFolder(p)).toBe(true)
      await expect(v.removeEmptyFolder(p)).rejects.toThrow(/files in it/)
      expect(await fs.readText('Projects/plan.md')).toBe('important')
      // It shows up now, so the next try asks first
      expect(v.has('Projects/plan.md')).toBe(true)
      const q = await v.createFolder('', 'Later')
      await fs.writeText('Later/x.md', 'x')
      await expect(v.renameEmptyFolder(q, 'Renamed')).rejects.toThrow(/files in it/)
      expect(await fs.readText('Later/x.md')).toBe('x')
      expect(await fs.exists('Renamed')).toBe(false)
    })

    it(`removes only empty folders and lists one folder (${label})`, async () => {
      const { fs } = await make()
      await fs.writeText('Full/Sub/n.md', 'n')
      await fs.mkdir('Empty/Inner')
      await expect(fs.removeDir('Full')).rejects.toThrow()
      await expect(fs.removeDir('Empty')).rejects.toThrow()
      await expect(fs.removeDir('a.md')).rejects.toThrow()
      await expect(fs.removeDir('')).rejects.toThrow(/root/)
      await fs.removeDir('Empty/Inner')
      await fs.removeDir('Empty')
      expect(await fs.exists('Empty')).toBe(false)
      expect(await fs.readText('Full/Sub/n.md')).toBe('n')
      expect((await fs.list('Full')).map((e) => e.path).sort()).toEqual(['Full/Sub', 'Full/Sub/n.md'])
      expect(await fs.list('Nowhere')).toEqual([])
    })
  }

  it('moves files the index has not seen, even out of a folder it thinks is empty, and keeps a folder that fills up meanwhile', async () => {
    const fs = new FileByFile({ 'a.md': '# a\n' })
    const v = await Vault.open(fs, 'V')
    await v.createFolder('', 'Empty')
    await fs.writeText('Empty/plan.md', 'important')
    await v.move('Empty', 'Renamed')
    expect(await fs.readText('Renamed/plan.md')).toBe('important')
    expect(v.has('Renamed/plan.md')).toBe(true)
    expect(await fs.exists('Empty')).toBe(false)
  })

  it('never copies over a file that is already at the new path', async () => {
    const fs = new FileByFile({ 'Big/n1.md': 'one\n', 'Big/n2.md': 'two\n' })
    const v = await Vault.open(fs, 'V')
    // A save that got to the new path first
    await fs.writeText('Moved/n2.md', 'typed\n')
    await expect(v.move('Big', 'Moved')).rejects.toThrow(/already exists/)
    expect(await fs.readText('Moved/n2.md')).toBe('typed\n')
    expect(await fs.readText('Big/n2.md')).toBe('two\n')
    // The index shows what is really there
    expect(v.allFiles().sort()).toEqual((await Vault.open(fs, 'V')).allFiles().sort())
  })

  it('refuses a change of capitals onto another file that has that name', async () => {
    const fs = new FileByFile({ 'Note.md': 'upper', 'note.md': 'lower' })
    const v = await Vault.open(fs, 'V')
    await expect(v.move('Note.md', 'note.md')).rejects.toThrow(/already exists/)
    expect(v.allFiles().sort()).toEqual(['Note.md', 'note.md'])
    expect([await fs.readText('Note.md'), await fs.readText('note.md')]).toEqual(['upper', 'lower'])
  })

  it('reads one folder from disk again', async () => {
    const fs = new MemoryFileSystem({ 'P/a.md': '# a\n', 'Q/b.md': '# b\n' })
    const v = await Vault.open(fs, 'V')
    expect(await v.syncFolder('P')).toBe(false)
    await fs.writeText('P/new.md', '# New\n[[a]]')
    await fs.remove('P/a.md')
    await fs.writeText('Q/c.md', 'not looked at')
    const events: VaultEvent[] = []
    v.on((e) => events.push(e))
    expect(await v.syncFolder('P')).toBe(true)
    expect(v.get('P/new.md')?.title).toBe('New')
    expect(v.has('P/a.md')).toBe(false)
    expect(v.has('Q/c.md')).toBe(false)
    expect(events).toEqual([{ type: 'reindexed', changed: ['P/new.md'], removed: ['P/a.md'] }])
  })
})

describe('review: links written in tables and with other capitals', () => {
  it('fixes a link with an escaped pipe, and a path link whose capitals differ', async () => {
    const v = await Vault.open(new MemoryFileSystem({ 'Projects/Cabin.md': '# Cabin\n', 'Home.md': '| t | [[Projects/Cabin\\|c]] |\n\nl [[projects/cabin]] and [[Cabin]]\n' }), 'V')
    // The table link is found as a backlink too
    expect(v.get('Home.md')!.links).toEqual(['Projects/Cabin', 'projects/cabin', 'Cabin'])
    expect(v.resolveLink('projects/cabin', 'Home.md')).toBe('Projects/Cabin.md')
    const out = await moveWithLinks(v, 'Projects', 'Plans')
    expect(out.failed).toEqual([])
    expect(await v.read('Home.md')).toBe('| t | [[Plans/Cabin\\|c]] |\n\nl [[Plans/Cabin]] and [[Cabin]]\n')
  })
})

describe('property types', () => {
  it("reads and writes Obsidian's types.json", async () => {
    const fs = new MemoryFileSystem({ 'A.md': '---\ndue:\n---\n', '.obsidian/types.json': '{"types":{"due":"date"},"keep":true}' })
    const v = await Vault.open(fs)
    expect(v.propertyTypes()).toEqual({ due: 'date' })
    const before = v.propertyTypes()
    expect(await v.setPropertyType('done', 'checkbox')).toBe(true)
    expect(v.propertyTypes()).toEqual({ due: 'date', done: 'checkbox' })
    expect(JSON.parse(await fs.readText('.obsidian/types.json'))).toEqual({ types: { due: 'date', done: 'checkbox' }, keep: true })
    expect(v.propertyTypes()).not.toBe(before)
  })

  it('leaves a broken types.json alone', async () => {
    const fs = new MemoryFileSystem({ '.obsidian/types.json': '{oops' })
    const v = await Vault.open(fs)
    expect(v.propertyTypes()).toEqual({})
    expect(await v.setPropertyType('due', 'date')).toBe(false)
    expect(await fs.readText('.obsidian/types.json')).toBe('{oops')
  })

  it('picks up types from a snapshot and from changes on disk', async () => {
    const fs = new MemoryFileSystem({ 'A.md': '# A' })
    const first = await Vault.open(fs)
    const v = Vault.fromSnapshot(fs, 'Vault', first.snapshot())!
    expect(v.propertyTypes()).toEqual({})
    // The same object each time, so a UI selecting it doesn't redraw forever
    expect(v.propertyTypes()).toBe(v.propertyTypes())
    // Nothing changed on disk: no event, even though the types were read for the first time
    const quiet: VaultEvent[] = []
    const off = v.on((e) => quiet.push(e))
    await v.syncFromDisk()
    off()
    expect(quiet).toEqual([])
    await fs.writeText('.obsidian/types.json', '{"types":{"n":"number"}}')
    const events: VaultEvent[] = []
    v.on((e) => events.push(e))
    await v.syncFromDisk()
    expect(v.propertyTypes()).toEqual({ n: 'number' })
    expect(events.map((e) => e.type)).toEqual(['reindexed'])
    const same = v.propertyTypes()
    await v.syncFromDisk()
    expect(v.propertyTypes()).toBe(same)
  })
})

describe('links in properties', () => {
  it('count as links: backlinks find them and renames fix them', async () => {
    const v = await Vault.open(
      new MemoryFileSystem({ 'a/Roof.md': 'x', 'a/Gutter.md': '---\nparent: "[[Roof]]"\nrelated:\n  - "[[Roof|the roof]]"\n  - "![[pic.png]]"\n---\n\nNo link in the text.\n' }),
    )
    expect(v.get('a/Gutter.md')!.links).toEqual(['Roof', 'Roof'])
    expect(v.backlinks('a/Roof.md').map((b) => b.note.path)).toEqual(['a/Gutter.md'])
    await moveWithLinks(v, 'a/Roof.md', 'a/Roof and walls.md')
    expect(await v.read('a/Gutter.md')).toContain('parent: "[[Roof and walls]]"')
  })
})
