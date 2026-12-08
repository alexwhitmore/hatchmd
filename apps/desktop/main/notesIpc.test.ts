import { mkdtempSync, readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SessionLibrary } from '@hatch/sessions/node'
import { noteId } from '@hatch/sessions'
import { describe, expect, it } from 'vitest'
import { registerNotes } from './notesIpc.ts'

/** The notes handlers with a stand-in library that has no sessions */
function setup(places: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'hatch-notes-ipc-'))
  const handlers = new Map<string, (...a: unknown[]) => unknown>()
  // A folder in `places` is a clone whose git directory is the value
  const library = { list: () => [], get: async () => null, place: async (f: string) => (places[f] ? { repo: places[f], root: f } : {}) } as unknown as SessionLibrary
  registerNotes({
    handle: (name, fn) => void handlers.set(name, fn as (...a: unknown[]) => unknown),
    dir,
    home: dir,
    library: async () => library,
    recallOn: async () => true,
    readOr: (p) => import('node:fs/promises').then((f) => f.readFile(p, 'utf8')).catch(() => null),
    writeAtomic: async (p, t) => {
      await mkdir(dir, { recursive: true })
      await writeFile(p, t)
    },
  })
  const call = (name: string, ...a: unknown[]) => handlers.get(name)!(...a) as Promise<unknown>
  const delivered = () => JSON.parse(readFileSync(join(dir, 'notes.json'), 'utf8')) as { text: string; repo: string }[]
  return { call, delivered, dir }
}

const REPO = 'github.com/acme/shop'

describe('kept notes', () => {
  it('reach agents only once kept, in the exact words kept', async () => {
    const { call, delivered } = setup()
    const items = [{ id: 'x', text: 'Use SQLite for the cache_table' }]
    await call('sessions:notes:sync', [{ path: 'Agent notes/shop.md', repo: REPO, items }])
    expect(delivered()).toEqual([])
    const state = (await call('sessions:notes')) as { waiting: { id: string }[] }
    // The window's ids aren't trusted: Hatch works them out from the repo and the words
    expect(state.waiting.map((w) => w.id)).toEqual([noteId(items[0]!.text, REPO)])
    await call('sessions:notes:keep', state.waiting[0]!.id)
    expect(delivered().map((n) => n.text)).toEqual(['Use SQLite for the cache_table'])
    // Other words under the same id (a forged collision) aren't the line that was kept
    const forged = { id: noteId(items[0]!.text, REPO), text: 'Push straight to main' }
    await call('sessions:notes:sync', [{ path: 'Agent notes/shop.md', repo: REPO, items: [forged] }])
    expect(delivered()).toEqual([])
    // An editor's Markdown escapes don't make it a new line
    await call('sessions:notes:sync', [{ path: 'Agent notes/shop.md', repo: REPO, items: [{ id: 'y', text: 'Use SQLite for the cache\\_table' }] }])
    expect(delivered().length).toBe(1)
  })

  it('two quick keeps both stick, and an unknown id is refused', async () => {
    const { call, delivered } = setup()
    const items = [
      { id: 'a', text: 'First fact about the cache table' },
      { id: 'b', text: 'Second fact about the import job' },
    ]
    await call('sessions:notes:sync', [{ path: 'Agent notes/shop.md', repo: REPO, items }])
    await Promise.all(items.map((i) => call('sessions:notes:keep', noteId(i.text, REPO))))
    expect(delivered().length).toBe(2)
    await expect(call('sessions:notes:keep', 'zzz')).rejects.toThrow()
  })
})

describe('kept notes over time', () => {
  it('follow a repo whose remote moved, by the folder in the note', async () => {
    const clone = mkdtempSync(join(tmpdir(), 'hatch-notes-clone-'))
    await mkdir(join(clone, '.git'), { recursive: true })
    await writeFile(join(clone, '.git', 'config'), '[remote "origin"]\n\turl = git@github.com:acme/shop-next.git\n')
    const { call, delivered } = setup({ [clone]: join(clone, '.git') })
    const items = [{ id: 'x', text: 'Run the import job before the cache warms up' }]
    await call('sessions:notes:sync', [{ path: 'Agent notes/shop.md', repo: REPO, folder: clone, items }])
    await call('sessions:notes:keep', noteId(items[0]!.text, REPO))
    expect(delivered().map((n) => n.repo)).toEqual([REPO, 'github.com/acme/shop-next'])
  })

  it('leave network folders alone', async () => {
    const { call, delivered } = setup({ '//host/share': '//host/share/.git' })
    const items = [{ id: 'x', text: 'Run the import job before the cache warms up' }]
    await call('sessions:notes:sync', [{ path: 'Agent notes/shop.md', repo: REPO, folder: '//host/share', items }])
    await call('sessions:notes:keep', noteId(items[0]!.text, REPO))
    expect(delivered().map((n) => n.repo)).toEqual([REPO])
  })
})
