import { folderRefsRewriter } from '@hatch/bases'
import { MemoryFileSystem, Vault } from '@hatch/vault'
import { describe, expect, it } from 'vitest'
import { commentsPath, deletedCommentsPath, moveCommentsMany, removeCommentsMany, serializeComments } from '@hatch/comments'
import { deleteFolderKeeping, describeCounts, folderCounts, folderToDelete, moveDestinations, movedPath, moveTarget, moveWithLinks, pathMapper, remapKeys, restoreDeletedFolder } from './fileMoves.ts'
import { MemoryVersionStore, VersionHistory } from './history.ts'

const thread = (text: string) =>
  serializeComments({
    version: 1,
    threads: [{ id: 't1', anchor: { quote: 'x', prefix: '', suffix: '' }, resolved: false, messages: [{ id: 'm1', author: 'Me', at: '2026-01-01T00:00:00.000Z', text }] }],
  })

const seed = () => ({
  'Welcome.md': 'See [[Cabin]], [[Projects/Cabin|the cabin]] and [md](Projects/Roof.md).\n',
  'Projects/Cabin.md': '# Cabin\n\n[Roof](Roof.md) and [home](../Welcome.md)\n\n![](Cabin.assets/plan.png)\n',
  'Projects/Roof.md': '# Roof\n',
  'Projects/Sub/Deep.md': 'Back to [[Cabin]]\n',
  'Projects/Cabin.assets/plan.png': new Uint8Array([1, 2, 3]),
  'Projects/Board.canvas': JSON.stringify({ nodes: [{ id: 'a', type: 'file', file: 'Projects/Cabin.md', x: 0, y: 0, width: 100, height: 100 }], edges: [] }),
  'Other/Map.canvas': JSON.stringify({ nodes: [{ id: 'a', type: 'file', file: 'Projects/Roof.md', x: 0, y: 0, width: 100, height: 100 }], edges: [] }),
  'Archive/Old.md': 'An older cabin\n',
  [commentsPath('Projects/Cabin.md')]: thread('on the cabin'),
  [commentsPath('Projects/Sub/Deep.md')]: thread('deep'),
  [commentsPath('Welcome.md')]: thread('welcome'),
})

/** A file system that cannot rename a folder, like the browser's */
class FileByFile extends MemoryFileSystem {
  override readonly movesFolders = false as unknown as true
}

async function setup(fs: MemoryFileSystem = new MemoryFileSystem(seed())) {
  const vault = await Vault.open(fs, 'V')
  const history = new VersionHistory(new MemoryVersionStore(), () => 'V')
  return { fs, vault, history }
}

describe('where a move lands', () => {
  it('picks a free name when the name is taken, like a new note does', async () => {
    const { vault } = await setup()
    await vault.write('Archive/Cabin.md', 'taken')
    expect(moveTarget(vault, 'Projects/Cabin.md', 'Archive')).toEqual({ to: 'Archive/Cabin 1.md', clash: true })
    expect(moveTarget(vault, 'Projects/Roof.md', '')).toEqual({ to: 'Roof.md', clash: false })
    await vault.createFolder('Archive', 'Sub')
    expect(moveTarget(vault, 'Projects/Sub', 'Archive')).toEqual({ to: 'Archive/Sub 1', clash: true })
    expect(moveTarget(vault, 'Projects/Sub', '')).toEqual({ to: 'Sub', clash: false })
  })

  it('refuses a folder into itself, and has nothing to do when it is there already', async () => {
    const { vault } = await setup()
    expect(moveTarget(vault, 'Projects', 'Projects')).toEqual({ error: "A folder can't be moved into itself" })
    expect(moveTarget(vault, 'Projects', 'Projects/Sub')).toEqual({ error: "A folder can't be moved into itself" })
    expect(moveTarget(vault, 'Projects/Sub', 'Projects')).toBeNull()
    expect(moveTarget(vault, 'Welcome.md', '')).toBeNull()
    expect(moveTarget(vault, 'Welcome.md', 'Nowhere')).toHaveProperty('error')
    expect(moveTarget(vault, 'Gone.md', 'Projects')).toHaveProperty('error')
  })

  it('offers every folder but the one it is in, itself and what is inside it', async () => {
    const { vault } = await setup()
    expect(moveDestinations(vault, 'Projects/Sub')).toEqual(['', 'Archive', 'Other'])
    expect(moveDestinations(vault, 'Projects')).toEqual(['Archive', 'Other'])
    expect(moveDestinations(vault, 'Welcome.md')).toEqual(['Archive', 'Other', 'Projects', 'Projects/Sub'])
  })

  it('maps paths, boards and settings that are keyed by folder', () => {
    expect(movedPath('Projects/Sub/a.md', 'Projects', 'Work')).toBe('Work/Sub/a.md')
    expect(movedPath('Projects', 'Projects', 'Work')).toBe('Work')
    expect(movedPath('Projects 2/a.md', 'Projects', 'Work')).toBeNull()
    const where = pathMapper([['Projects/a.md', 'Work/a.md']], [['Projects', 'Work']])
    expect(where('Projects/a.md')).toBe('Work/a.md')
    expect(where('/board:Projects/Sub')).toBe('/board:Work/Sub')
    expect(where('/board:Other')).toBeNull()
    expect(where('Other/a.md')).toBeNull()
    const icons = { Projects: 'a', 'Projects/Sub': 'b', Other: 'c' }
    expect(remapKeys(icons, 'Projects', 'Work')).toEqual({ Work: 'a', 'Work/Sub': 'b', Other: 'c' })
    expect(remapKeys(icons, 'Nope', 'X')).toBe(icons)
  })
})

for (const [label, make] of [
  ['renaming folders in one step', () => new MemoryFileSystem(seed())],
  ['moving file by file', () => new FileByFile(seed())],
] as const) {
  describe(`renaming a folder with notes in it (${label})`, () => {
    it('moves every file and fixes the links that would break', async () => {
      const { vault, fs } = await setup(make())
      const done = await moveWithLinks(vault, 'Projects', 'Work')
      expect(done.moves.map((m) => m[1]).sort()).toEqual(['Work/Board.canvas', 'Work/Cabin.assets/plan.png', 'Work/Cabin.md', 'Work/Roof.md', 'Work/Sub/Deep.md'])
      expect(done.failed).toEqual([])
      expect(await fs.exists('Projects')).toBe(false)
      // A link by name still works, so it is left alone. Paths follow the folder.
      expect(await vault.read('Welcome.md')).toBe('See [[Cabin]], [[Work/Cabin|the cabin]] and [md](Work/Roof.md).\n')
      // Inside the folder nothing had to change
      expect(await vault.read('Work/Cabin.md')).toBe(seed()['Projects/Cabin.md'])
      expect(await vault.read('Work/Sub/Deep.md')).toBe('Back to [[Cabin]]\n')
      // Canvas cards point at files by path
      expect(JSON.parse(await vault.read('Work/Board.canvas')).nodes[0].file).toBe('Work/Cabin.md')
      expect(JSON.parse(await vault.read('Other/Map.canvas')).nodes[0].file).toBe('Work/Roof.md')
      expect(done.updated.sort()).toEqual(['Other/Map.canvas', 'Welcome.md', 'Work/Board.canvas'])
      expect(vault.resolveLink('Work/Cabin', 'Welcome.md')).toBe('Work/Cabin.md')
      expect(
        vault
          .backlinks('Work/Roof.md')
          .map((b) => b.note.path)
          .sort(),
      ).toEqual(['Welcome.md', 'Work/Cabin.md'])
    })

    it('takes comments and version history along', async () => {
      const { vault, fs, history } = await setup(make())
      await history.snapshot('Projects/Cabin.md', 'v1')
      await history.snapshot('Projects/Sub/Deep.md', 'deep v1')
      await history.snapshot('Welcome.md', 'w1')
      // A save still waiting to be recorded follows too
      history.saved('Projects/Roof.md', 'roof now', 'roof before')
      const done = await moveWithLinks(vault, 'Projects', 'Work')
      expect(await moveCommentsMany(fs, done.moves, { from: 'Projects', to: 'Work' })).toBe(true)
      await history.renamedMany(done.moves)
      await history.flush()
      expect(await fs.readText(commentsPath('Work/Cabin.md'))).toBe(thread('on the cabin'))
      expect(await fs.readText(commentsPath('Work/Sub/Deep.md'))).toBe(thread('deep'))
      expect(await fs.exists(commentsPath('Projects/Cabin.md'))).toBe(false)
      expect(await fs.readText(commentsPath('Welcome.md'))).toBe(thread('welcome'))
      expect((await history.list('Work/Cabin.md')).length).toBe(1)
      expect((await history.list('Work/Sub/Deep.md')).length).toBe(1)
      expect((await history.list('Work/Roof.md')).length).toBe(1)
      expect(await history.list('Projects/Cabin.md')).toEqual([])
      expect((await history.list('Welcome.md')).length).toBe(1)
      // Back again (Undo): everything is as it was
      const back = await moveWithLinks(vault, 'Work', 'Projects')
      await moveCommentsMany(fs, back.moves, { from: 'Work', to: 'Projects' })
      await history.renamedMany(back.moves)
      expect(await vault.read('Welcome.md')).toBe(seed()['Welcome.md'])
      expect(JSON.parse(await vault.read('Other/Map.canvas')).nodes[0].file).toBe('Projects/Roof.md')
      expect(await fs.readText(commentsPath('Projects/Cabin.md'))).toBe(thread('on the cabin'))
      expect((await history.list('Projects/Cabin.md')).length).toBe(1)
    })
  })
}

describe('moving', () => {
  it('moves a folder into another one', async () => {
    const { vault } = await setup()
    await vault.write('Archive/2019/Cabin.md', 'another cabin, deeper in')
    expect(vault.resolveLink('Cabin', 'Welcome.md')).toBe('Projects/Cabin.md')
    const target = moveTarget(vault, 'Projects', 'Archive') as { to: string }
    await moveWithLinks(vault, 'Projects', target.to)
    expect(vault.get('Archive/Projects/Sub/Deep.md')).toBeTruthy()
    // "Cabin" alone would now find the other cabin, so the link by name got its path
    expect(vault.resolveLink('Cabin', 'Welcome.md')).toBe('Archive/2019/Cabin.md')
    expect(await vault.read('Welcome.md')).toBe('See [[Archive/Projects/Cabin]], [[Archive/Projects/Cabin|the cabin]] and [md](Archive/Projects/Roof.md).\n')
    expect(await vault.read('Archive/Projects/Cabin.md')).toBe('# Cabin\n\n[Roof](Roof.md) and [home](../../Welcome.md)\n\n![](Cabin.assets/plan.png)\n')
  })

  it('moves a note with its attachments, and fixes its own relative links', async () => {
    const { vault, fs } = await setup()
    const done = await moveWithLinks(vault, 'Projects/Cabin.md', 'Other/Cabin.md')
    expect(done.moves).toEqual([
      ['Projects/Cabin.assets/plan.png', 'Other/Cabin.assets/plan.png'],
      ['Projects/Cabin.md', 'Other/Cabin.md'],
    ])
    expect(await fs.exists('Projects/Cabin.assets')).toBe(false)
    expect(await vault.read('Other/Cabin.md')).toBe('# Cabin\n\n[Roof](../Projects/Roof.md) and [home](../Welcome.md)\n\n![](Cabin.assets/plan.png)\n')
    expect(await vault.read('Welcome.md')).toBe('See [[Cabin]], [[Other/Cabin|the cabin]] and [md](Projects/Roof.md).\n')
    expect(JSON.parse(await vault.read('Projects/Board.canvas')).nodes[0].file).toBe('Other/Cabin.md')
  })

  it('renames a note: links, attachments and its own links to them follow', async () => {
    const { vault } = await setup()
    await moveWithLinks(vault, 'Projects/Cabin.md', 'Projects/Hut.md')
    expect(await vault.read('Welcome.md')).toBe('See [[Hut]], [[Projects/Hut|the cabin]] and [md](Projects/Roof.md).\n')
    expect(await vault.read('Projects/Sub/Deep.md')).toBe('Back to [[Hut]]\n')
    expect(await vault.read('Projects/Hut.md')).toBe('# Cabin\n\n[Roof](Roof.md) and [home](../Welcome.md)\n\n![](Hut.assets/plan.png)\n')
    expect(vault.has('Projects/Hut.assets/plan.png')).toBe(true)
  })

  it("takes a note's pages folder along when it is renamed or moved", async () => {
    const fs = new MemoryFileSystem({ ...seed(), 'Projects/Cabin/Untitled.md': '# Untitled\n', 'Projects/Cabin.md': 'See [[Projects/Cabin/Untitled]]\n' })
    const { vault } = await setup(fs)
    await moveWithLinks(vault, 'Projects/Cabin.md', 'Projects/Hut.md')
    expect(vault.has('Projects/Hut/Untitled.md')).toBe(true)
    expect(await fs.exists('Projects/Cabin')).toBe(false)
    expect(await vault.read('Projects/Hut.md')).toBe('See [[Projects/Hut/Untitled]]\n')
    await moveWithLinks(vault, 'Projects/Hut.md', 'Other/Hut.md')
    expect(vault.has('Other/Hut/Untitled.md')).toBe(true)
    // Into its own pages folder: the folder stays where it is
    await moveWithLinks(vault, 'Other/Hut.md', 'Other/Hut/Hut.md')
    expect(vault.has('Other/Hut/Hut.md') && vault.has('Other/Hut/Untitled.md')).toBe(true)
  })

  it('keeps a link by name on the note it meant when a note with the same name moves closer', async () => {
    const { vault } = await setup(new MemoryFileSystem({ 'A/Plan.md': 'the one meant', 'Deep/Down/Here/Plan.md': 'another', 'Index.md': '[[Plan]]' }))
    expect(vault.resolveLink('Plan', 'Index.md')).toBe('A/Plan.md')
    const done = await moveWithLinks(vault, 'Deep/Down/Here/Plan.md', 'Plan.md')
    expect(await vault.read('Index.md')).toBe('[[A/Plan]]')
    expect(done.updated).toEqual(['Index.md'])
  })

  it('points collections that filter on a renamed folder at its new name, and keeps them when it is moved back', async () => {
    const base = 'filters:\n  and:\n    - file.inFolder("Projects")\nviews:\n  - type: table\n    name: Table\n'
    const { fs, vault } = await setup(new MemoryFileSystem({ ...seed(), 'Overview.base': base, 'Hub.md': '# Hub\n\n```base\nfilters: file.folder == "Projects/Sub"\n```\n' }))
    const hooks = { rewriters: [folderRefsRewriter] }
    const out = await moveWithLinks(vault, 'Projects', 'Work', hooks)
    expect(await fs.readText('Overview.base')).toBe(base.replace('"Projects"', '"Work"'))
    expect(await fs.readText('Hub.md')).toBe('# Hub\n\n```base\nfilters: file.folder == "Work/Sub"\n```\n')
    expect(out.updated).toEqual(expect.arrayContaining(['Overview.base', 'Hub.md']))
    // Without the rewriter a move leaves them as they were
    await moveWithLinks(vault, 'Work', 'Projects', hooks)
    expect(await fs.readText('Overview.base')).toBe(base)
    expect(await fs.readText('Hub.md')).toContain('file.folder == "Projects/Sub"')
    await moveWithLinks(vault, 'Projects', 'Plans')
    expect(await fs.readText('Overview.base')).toBe(base)
  })

  it('fixes the open note in its editor, never on disk behind it', async () => {
    const { vault } = await setup()
    const live = new Map([['Welcome.md', 'Typed just now. [[Projects/Cabin]]\n']])
    const done = await moveWithLinks(vault, 'Projects', 'Work', { live: (p) => live.get(p) ?? null, setLive: (p, text) => void live.set(p, text) })
    expect(live.get('Welcome.md')).toBe('Typed just now. [[Work/Cabin]]\n')
    expect(await vault.read('Welcome.md')).toBe(seed()['Welcome.md'])
    expect(done.updated).toContain('Welcome.md')
  })
})

describe('deleting a folder with notes in it', () => {
  it('says what goes with it', async () => {
    const { vault } = await setup()
    expect(folderCounts(vault, 'Projects')).toEqual({ notes: 3, files: 2 })
    expect(describeCounts({ notes: 3, files: 2 })).toBe('3 notes and 2 other files')
    expect(describeCounts({ notes: 1, files: 0 })).toBe('1 note')
    expect(describeCounts({ notes: 0, files: 1 })).toBe('1 file')
    expect(describeCounts({ notes: 0, files: 0 })).toBe('')
  })

  it('deletes everything, keeps each note in History and sets comments aside', async () => {
    const { vault, fs, history } = await setup()
    await vault.createFolder('Projects', 'Empty')
    const gone = await deleteFolderKeeping(vault, 'Projects', {
      snapshot: (p, t) => history.snapshot(p, t),
      comments: async (notes, root) => {
        await removeCommentsMany(fs, notes, root)
      },
    })
    expect(gone.notes).toEqual(['Projects/Cabin.md', 'Projects/Roof.md', 'Projects/Sub/Deep.md'])
    expect(gone.files).toEqual(['Projects/Board.canvas', 'Projects/Cabin.assets/plan.png'])
    expect(await fs.exists('Projects')).toBe(false)
    expect(vault.allNotes().map((n) => n.path)).toEqual(['Archive/Old.md', 'Welcome.md'])
    // History: the deleted notes are listed with their last text
    const kept = (await history.notes()).map((v) => v.path).sort()
    expect(kept).toEqual(['Projects/Cabin.md', 'Projects/Roof.md', 'Projects/Sub/Deep.md'])
    const last = (await history.list('Projects/Sub/Deep.md'))[0]!
    expect(await history.text(last.id)).toBe('Back to [[Cabin]]\n')
    // Comments wait where a single deleted note's do
    expect(await fs.readText(deletedCommentsPath('Projects/Cabin.md'))).toBe(thread('on the cabin'))
    expect(await fs.exists(commentsPath('Projects/Cabin.md'))).toBe(false)
    expect(await fs.exists('.hatch/comments/Projects')).toBe(false)
    expect(await fs.readText(commentsPath('Welcome.md'))).toBe(thread('welcome'))

    // Undo: the folder comes back with its notes, files, empty folders and comments
    const back = await restoreDeletedFolder(vault, gone)
    expect(back.missing).toEqual([])
    expect(back.restored).toHaveLength(5)
    expect(await vault.read('Projects/Cabin.md')).toBe(seed()['Projects/Cabin.md'])
    expect([...(await fs.readBinary('Projects/Cabin.assets/plan.png'))]).toEqual([1, 2, 3])
    expect(vault.hasFolder('Projects/Empty')).toBe(true)
    expect(vault.get('Projects/Sub/Deep.md')).toBeTruthy()
    expect(await fs.readText(commentsPath('Projects/Cabin.md'))).toBe(thread('on the cabin'))
  })

  it('reads the folder from disk first: files the index has not seen are counted and kept for Undo', async () => {
    const { vault, fs } = await setup()
    const p = await vault.createFolder('', 'Fresh')
    await fs.writeText('Fresh/plan.md', 'important\n')
    expect(vault.isEmptyFolder(p)).toBe(true)
    // The question counts it
    expect(await folderToDelete(vault, p)).toEqual({ notes: 1, files: 0 })
    expect(await folderToDelete(vault, 'Archive')).toEqual({ notes: 1, files: 0 })
    await vault.createFolder('', 'Bare')
    expect(await folderToDelete(vault, 'Bare')).toBeNull()
    // One that turns up after the question still goes to Undo
    await fs.writeText('Projects/late.md', 'late\n')
    const gone = await deleteFolderKeeping(vault, 'Projects')
    expect(gone.notes).toContain('Projects/late.md')
    expect(new TextDecoder().decode(gone.kept.get('Projects/late.md'))).toBe('late\n')
    await restoreDeletedFolder(vault, gone)
    expect(await fs.readText('Projects/late.md')).toBe('late\n')
  })

  it('keeps notes for Undo whatever their size, and says which big files it could not', async () => {
    const { vault } = await setup()
    const gone = await deleteFolderKeeping(vault, 'Projects', { keepBytes: 2 })
    expect([...gone.kept.keys()].sort()).toEqual(['Projects/Cabin.md', 'Projects/Roof.md', 'Projects/Sub/Deep.md'])
    // Something else took a note's place meanwhile: it is not replaced
    await vault.write('Projects/Roof.md', 'new roof')
    const back = await restoreDeletedFolder(vault, gone)
    expect(back.missing.sort()).toEqual(['Projects/Board.canvas', 'Projects/Cabin.assets/plan.png', 'Projects/Roof.md'])
    expect(await vault.read('Projects/Roof.md')).toBe('new roof')
  })
})
