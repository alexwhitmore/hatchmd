import { describe, expect, it } from 'vitest'
import { MemoryFileSystem, Vault } from '@hatch/vault'
import { NoteSync } from './noteSync.ts'
import { warmRead } from './warmReads.ts'

/** Just enough of an editor for NoteSync. */
function fakeEditor(onChange: () => void) {
  let text = ''
  return {
    getMarkdown: () => text,
    setMarkdown(md: string, opts?: { keepHistory?: boolean }) {
      text = md
      if (opts?.keepHistory) onChange() // the real editor fires onChange here too
    },
    type(more: string) {
      text += more
      onChange()
    },
    view: { dom: { setAttribute() {} }, state: { selection: { from: 0 } } },
  }
}

function setup(seed: Record<string, string>) {
  const fs = new MemoryFileSystem(seed)
  const states: string[] = []
  const conflicts: string[] = []
  let sync!: NoteSync
  const ed = fakeEditor(() => sync.changed())
  return Vault.open(fs).then((vault) => {
    sync = new NoteSync(vault, () => ed as never, { onState: (s) => states.push(s), onConflict: (c) => conflicts.push(c), onExternalReload() {} })
    return { fs, vault, sync, ed, states, conflicts }
  })
}

const failWrites = (fs: MemoryFileSystem, times: number) => {
  const real = fs.writeText.bind(fs)
  let left = times
  fs.writeText = async (p, t) => {
    if (left-- > 0) throw new Error('EBUSY')
    return real(p, t)
  }
}

describe('NoteSync (review 2)', () => {
  it('keeps a failed save when you move to another note', async () => {
    const { fs, sync, ed, states } = await setup({ 'A.md': 'a\n', 'B.md': 'b\n' })
    await sync.load('A.md', ed as never)
    failWrites(fs, 2) // the save, and the retry when switching notes
    ed.type('typed\n')
    await sync.flush()
    expect(states.at(-1)).toBe('error')
    await sync.load('B.md', ed as never)
    expect(sync.dirty).toBe(true)
    expect(ed.getMarkdown()).toBe('b\n')
    await sync.flush()
    expect(await fs.readText('A.md')).toBe('a\ntyped\n')
    expect(await fs.readText('B.md')).toBe('b\n')
    expect(sync.dirty).toBe(false)
  })

  it('does not duplicate an agent append when the write fails', async () => {
    const { fs, sync, ed } = await setup({ 'A.md': 'mine\n' })
    await sync.load('A.md', ed as never)
    ed.type('more\n')
    await fs.writeText('A.md', 'mine\nagent\n')
    failWrites(fs, 1)
    await sync.flush()
    await sync.flush()
    expect(await fs.readText('A.md')).toBe('mine\nmore\nagent\n')
    expect(ed.getMarkdown()).toBe('mine\nmore\nagent\n')
  })

  it('writes one conflict copy however many retries it takes', async () => {
    const { fs, vault, sync, ed, conflicts } = await setup({ 'A.md': 'one\n' })
    await sync.load('A.md', ed as never)
    ed.type('ours\n')
    await fs.writeText('A.md', 'theirs\n')
    const real = vault.write.bind(vault)
    let fails = 3
    vault.write = async (p, t) => {
      if (p === 'A.md' && fails-- > 0) throw new Error('EBUSY')
      return real(p, t)
    }
    for (let i = 0; i < 5; i++) await sync.flush().then(() => (ed.type(''), sync.flush()))
    expect(conflicts).toHaveLength(1)
    expect(await fs.readText('A.md')).toBe('one\nours\n')
  })

  it('reloading text into the editor is not an edit', async () => {
    const { sync, ed } = await setup({ 'A.md': 'x\n' })
    await sync.load('A.md', ed as never)
    expect(sync.applyExternal('A.md', 'y\n')).toBe(true)
    expect(sync.dirty).toBe(false)
  })

  it('drops a load into an editor that was destroyed while the file was read', async () => {
    // Open a note, then a canvas right away: the note's editor is gone before its text arrives
    const { sync, ed } = await setup({ 'A.md': 'x\n' })
    const view = ed.view as { isDestroyed?: boolean }
    const real = ed.setMarkdown.bind(ed)
    ed.setMarkdown = (md, opts) => {
      if (view.isDestroyed) throw new TypeError("Cannot read properties of null (reading 'matchesNode')")
      real(md, opts)
    }
    const loading = sync.load('A.md', ed as never)
    view.isDestroyed = true
    expect(await loading).toBeNull()
    expect(ed.getMarkdown()).toBe('')
    expect(sync.holds('A.md', ed as never)).toBe(false)
    // Nothing later writes into it either
    expect(sync.applyExternal('A.md', 'y\n')).toBe(false)
    await sync.adopt(ed as never)
    expect(ed.getMarkdown()).toBe('')
  })

  it('a rebuilt editor takes over a load its old instance never finished', async () => {
    const { sync, ed } = await setup({ 'A.md': 'x\n' })
    const loading = sync.load('A.md', ed as never)
    // Wait until the load has claimed the note and is reading the file
    while (sync.path !== 'A.md') await Promise.resolve()
    ;(ed.view as { isDestroyed?: boolean }).isDestroyed = true
    const next = fakeEditor(() => sync.changed())
    await Promise.all([loading, sync.adopt(next as never)])
    expect(next.getMarkdown()).toBe('x\n')
    expect(sync.holds('A.md', next as never)).toBe(true)
  })

  it('holds saves while the note moves, then saves what was typed to the new path', async () => {
    const { fs, vault, sync, ed } = await setup({ 'Big/n.md': 'note\n', 'Big/m.md': 'm\n' })
    await sync.load('Big/n.md', ed as never)
    ed.type('before\n')
    await sync.hold()
    // What was typed before the hold is on disk at the old path
    expect(await fs.readText('Big/n.md')).toBe('note\nbefore\n')
    const writes: string[] = []
    const real = fs.writeText.bind(fs)
    fs.writeText = async (p, t) => {
      writes.push(p)
      return real(p, t)
    }
    // Typing goes on during the move, and nothing is written anywhere
    ed.type('during\n')
    await sync.flush()
    const moves = await vault.move('Big', 'Moved')
    ed.type('more\n')
    await sync.flush()
    expect(writes).toEqual([])
    expect(sync.dirty).toBe(true)
    // Once the files are there, saves follow and the hold ends
    for (const [a, b] of moves) sync.retarget(a, b)
    sync.release()
    while (sync.dirty)
      await new Promise((r) => {
        setTimeout(r, 1)
      })
    expect(writes).toEqual(['Moved/n.md'])
    expect(await fs.readText('Moved/n.md')).toBe('note\nbefore\nduring\nmore\n')
    expect(await fs.exists('Big/n.md')).toBe(false)
    expect(sync.dirty).toBe(false)
  })

  it("takes an agent's edit of the open note at once, so the next save keeps it", async () => {
    const { fs, sync, ed, conflicts } = await setup({ 'A.md': 'one\n' })
    await sync.load('A.md', ed as never)
    // Not an append: a save over it would be a real conflict
    await fs.writeText('A.md', 'ONE, rewritten by the agent\n')
    await sync.fromDisk('A.md')
    expect(ed.getMarkdown()).toBe('ONE, rewritten by the agent\n')
    expect(sync.dirty).toBe(false)
    ed.type('typed after\n')
    await sync.flush()
    expect(await fs.readText('A.md')).toBe('ONE, rewritten by the agent\ntyped after\n')
    expect(conflicts).toEqual([])
  })

  it('keeps both when the agent edits the open note under unsaved typing', async () => {
    const { fs, sync, ed, conflicts } = await setup({ 'A.md': 'one\n' })
    await sync.load('A.md', ed as never)
    ed.type('mine\n')
    await fs.writeText('A.md', 'theirs\n')
    await sync.fromDisk('A.md')
    // Nothing is lost: the typing is saved, and the agent's text sits next to it
    expect(await fs.readText('A.md')).toBe('one\nmine\n')
    expect(conflicts.length).toBe(1)
    expect(await fs.readText(conflicts[0]!)).toBe('theirs\n')
    await sync.fromDisk('B.md')
  })
})

describe('NoteSync with a read from hovering', () => {
  it('opens from the early read instead of reading again', async () => {
    const { fs, vault, sync, ed } = await setup({ 'A.md': 'a\n', 'B.md': 'b\n' })
    await warmRead(vault, 'B.md')
    let reads = 0
    const real = fs.readText.bind(fs)
    fs.readText = (p) => (reads++, real(p))
    await sync.load('B.md', ed as never)
    expect(ed.getMarkdown()).toBe('b\n')
    expect(reads).toBe(0)
  })

  it('reads again when the note changed after the early read', async () => {
    const { vault, sync, ed } = await setup({ 'A.md': 'a\n', 'B.md': 'b\n' })
    await warmRead(vault, 'B.md')
    await vault.write('B.md', 'newer\n')
    await sync.load('B.md', ed as never)
    expect(ed.getMarkdown()).toBe('newer\n')
  })
})
