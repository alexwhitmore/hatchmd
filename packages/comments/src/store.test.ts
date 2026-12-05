import { isHiddenPath, MemoryFileSystem, Vault } from '@hatch/vault'
import { describe, expect, it } from 'vitest'
import {
  addReply,
  addThread,
  type CommentFile,
  commentsPath,
  deletedCommentsPath,
  deleteThread,
  emptyComments,
  loadComments,
  mergeComments,
  moveComments,
  parseComments,
  pruneDeletedComments,
  purgeComments,
  relativeTime,
  removeComments,
  restoreComments,
  sameComments,
  saveComments,
  serializeComments,
  setResolved,
} from './store.ts'

const anchor = { quote: 'roof', prefix: 'needs a ', suffix: ' before' }
const at = new Date('2026-11-29T10:00:00Z')

describe('comment files', () => {
  it('names the file after the note, in a hidden folder', () => {
    expect(commentsPath('Projects/Cabin.md')).toBe('.hatch/comments/Projects/Cabin.md.json')
    expect(commentsPath('Welcome.md')).toBe('.hatch/comments/Welcome.md.json')
    expect(isHiddenPath(commentsPath('Projects/Cabin.md'))).toBe(true)
  })

  it('saves and loads threads in the documented shape', async () => {
    const fs = new MemoryFileSystem({ 'Projects/Cabin.md': '# Cabin\n' })
    const { file, id } = addThread(emptyComments(), anchor, 'Alex', '  Metal or shingle?  ', at)
    await saveComments(fs, 'Projects/Cabin.md', file)
    const raw = JSON.parse(await fs.readText('.hatch/comments/Projects/Cabin.md.json'))
    expect(raw).toEqual({
      version: 1,
      threads: [{ id, anchor, resolved: false, messages: [{ id: raw.threads[0].messages[0].id, author: 'Alex', at: '2026-11-29T10:00:00.000Z', text: 'Metal or shingle?' }] }],
    })
    const again = await loadComments(fs, 'Projects/Cabin.md')
    expect(again).toEqual({ file, broken: false })
    // The note itself is untouched
    expect(await fs.readText('Projects/Cabin.md')).toBe('# Cabin\n')
  })

  it('has no comments, and makes no file, for a note without any', async () => {
    const fs = new MemoryFileSystem({ 'A.md': 'a' })
    expect(await loadComments(fs, 'A.md')).toEqual({ file: emptyComments(), broken: false })
    await saveComments(fs, 'A.md', emptyComments())
    expect(await fs.exists(commentsPath('A.md'))).toBe(false)
  })

  it('removes the file when the last thread is deleted', async () => {
    const fs = new MemoryFileSystem()
    const { file, id } = addThread(emptyComments(), anchor, 'You', 'Hm', at)
    await saveComments(fs, 'A.md', file)
    expect(await fs.exists(commentsPath('A.md'))).toBe(true)
    await saveComments(fs, 'A.md', deleteThread(file, id))
    expect(await fs.exists(commentsPath('A.md'))).toBe(false)
  })

  it('reports a file it cannot read as broken instead of empty', async () => {
    const fs = new MemoryFileSystem({ '.hatch/comments/A.md.json': '{ not json', '.hatch/comments/B.md.json': '{"version":2,"threads":[]}' })
    expect((await loadComments(fs, 'A.md')).broken).toBe(true)
    expect((await loadComments(fs, 'B.md')).broken).toBe(true)
    expect(() => parseComments('{"version":1,"threads":[{"id":"x"}]}')).toThrow()
  })

  it('keeps fields it does not know', () => {
    const text =
      '{"version":1,"color":"blue","threads":[{"id":"t","anchor":{"quote":"q","prefix":"","suffix":""},"resolved":false,"label":"todo","messages":[{"id":"m","author":"A","at":"2026-01-01T00:00:00.000Z","text":"hi","edited":true}]}]}'
    const file = setResolved(parseComments(text), 't', true)
    const out = JSON.parse(serializeComments(file))
    expect(out.color).toBe('blue')
    expect(out.threads[0].label).toBe('todo')
    expect(out.threads[0].resolved).toBe(true)
    expect(out.threads[0].messages[0].edited).toBe(true)
  })
})

describe('comments follow their note', () => {
  const seeded = async () => {
    const fs = new MemoryFileSystem({ 'Projects/Cabin.md': '# Cabin\n', 'Other.md': 'x' })
    const { file } = addThread(emptyComments(), anchor, 'Alex', 'Metal or shingle?', at)
    await saveComments(fs, 'Projects/Cabin.md', file)
    return { fs, file }
  }

  it('moves the file when the note is renamed', async () => {
    const { fs, file } = await seeded()
    expect(await moveComments(fs, 'Projects/Cabin.md', 'Projects/Mountain house.md')).toBe(true)
    expect(await fs.exists(commentsPath('Projects/Cabin.md'))).toBe(false)
    expect((await loadComments(fs, 'Projects/Mountain house.md')).file).toEqual(file)
  })

  it('moves the file when the note goes to another folder', async () => {
    const { fs, file } = await seeded()
    expect(await moveComments(fs, 'Projects/Cabin.md', 'Archive/2026/Cabin.md')).toBe(true)
    expect((await loadComments(fs, 'Archive/2026/Cabin.md')).file).toEqual(file)
    expect((await loadComments(fs, 'Projects/Cabin.md')).file.threads).toEqual([])
  })

  it('replaces comments left behind at the new name by a note that is gone', async () => {
    const { fs, file } = await seeded()
    await fs.writeText(commentsPath('Projects/Hut.md'), serializeComments(emptyComments()))
    await moveComments(fs, 'Projects/Cabin.md', 'Projects/Hut.md')
    expect((await loadComments(fs, 'Projects/Hut.md')).file).toEqual(file)
  })

  it('keeps comments through a change of capitals only', async () => {
    const { fs, file } = await seeded()
    expect(await moveComments(fs, 'Projects/Cabin.md', 'Projects/cabin.md')).toBe(true)
    expect((await loadComments(fs, 'Projects/cabin.md')).file).toEqual(file)
  })

  it('does nothing for a note without comments', async () => {
    const { fs } = await seeded()
    expect(await moveComments(fs, 'Other.md', 'Renamed.md')).toBe(false)
    expect(await fs.exists(commentsPath('Renamed.md'))).toBe(false)
    expect(await removeComments(fs, 'Other.md')).toBe(false)
  })

  it('deletes the file with the note, and leaves other notes alone', async () => {
    const { fs } = await seeded()
    const other = addThread(emptyComments(), anchor, 'You', 'Keep me', at).file
    await saveComments(fs, 'Other.md', other)
    expect(await removeComments(fs, 'Projects/Cabin.md')).toBe(true)
    expect(await fs.exists(commentsPath('Projects/Cabin.md'))).toBe(false)
    expect((await loadComments(fs, 'Other.md')).file).toEqual(other)
  })

  it('keeps the comments of a deleted note, and brings them back with it', async () => {
    const { fs, file } = await seeded()
    await removeComments(fs, 'Projects/Cabin.md')
    expect(deletedCommentsPath('Projects/Cabin.md')).toBe('.hatch/comments/.deleted/Projects/Cabin.md.json')
    expect(parseComments(await fs.readText(deletedCommentsPath('Projects/Cabin.md')))).toEqual(file)
    // They are not the comments of any note meanwhile
    expect((await loadComments(fs, 'Projects/Cabin.md')).file.threads).toEqual([])
    expect(await restoreComments(fs, 'Projects/Cabin.md')).toBe(true)
    expect((await loadComments(fs, 'Projects/Cabin.md')).file).toEqual(file)
    expect(await fs.exists(deletedCommentsPath('Projects/Cabin.md'))).toBe(false)
    // Nothing to bring back a second time, or for a note that had none
    expect(await restoreComments(fs, 'Projects/Cabin.md')).toBe(false)
    expect(await restoreComments(fs, 'Other.md')).toBe(false)
  })

  it('keeps a file it cannot read as it is through a delete and a return', async () => {
    const fs = new MemoryFileSystem({ [commentsPath('A.md')]: '{ not json' })
    await removeComments(fs, 'A.md')
    await restoreComments(fs, 'A.md')
    expect(await fs.readText(commentsPath('A.md'))).toBe('{ not json')
  })

  it('leaves comments already at the name alone when a note comes back', async () => {
    const { fs } = await seeded()
    await removeComments(fs, 'Projects/Cabin.md')
    const newer = addThread(emptyComments(), anchor, 'You', 'On the new note', at).file
    await saveComments(fs, 'Projects/Cabin.md', newer)
    expect(await restoreComments(fs, 'Projects/Cabin.md')).toBe(false)
    expect((await loadComments(fs, 'Projects/Cabin.md')).file).toEqual(newer)
    expect(await fs.exists(deletedCommentsPath('Projects/Cabin.md'))).toBe(true)
  })

  it('drops the comments of notes deleted more than 60 days ago', async () => {
    const { fs } = await seeded()
    await removeComments(fs, 'Projects/Cabin.md')
    const day = 86_400_000
    expect(await pruneDeletedComments(fs, Date.now() + 59 * day)).toBe(0)
    expect(await fs.exists(deletedCommentsPath('Projects/Cabin.md'))).toBe(true)
    // Comments of notes that are still here are never pruned
    await saveComments(fs, 'Other.md', addThread(emptyComments(), anchor, 'You', 'Keep me', at).file)
    expect(await pruneDeletedComments(fs, Date.now() + 61 * day)).toBe(1)
    expect(await fs.exists(deletedCommentsPath('Projects/Cabin.md'))).toBe(false)
    expect(await fs.exists(commentsPath('Other.md'))).toBe(true)
  })

  it('stays out of the vault index', async () => {
    const { fs } = await seeded()
    const vault = await Vault.open(fs, 'Test')
    expect(
      vault
        .allNotes()
        .map((n) => n.path)
        .sort(),
    ).toEqual(['Other.md', 'Projects/Cabin.md'])
    expect(vault.allFiles().some((p) => p.includes('comments'))).toBe(false)
  })
})

describe('threads', () => {
  it('adds replies, resolves, reopens and deletes without changing the file it was given', () => {
    const start = addThread(emptyComments(), anchor, 'Alex', 'First', at)
    const replied = addReply(start.file, start.id, 'You', 'Second', at)
    expect(start.file.threads[0]!.messages).toHaveLength(1)
    expect(replied.threads[0]!.messages.map((m) => [m.author, m.text])).toEqual([
      ['Alex', 'First'],
      ['You', 'Second'],
    ])
    const done = setResolved(replied, start.id, true)
    expect(done.threads[0]!.resolved).toBe(true)
    expect(setResolved(done, start.id, false).threads[0]!.resolved).toBe(false)
    expect(deleteThread(done, start.id).threads).toEqual([])
    expect(deleteThread(done, 'nope').threads).toHaveLength(1)
  })

  it('says how long ago a comment was written', () => {
    const now = at.getTime()
    expect(relativeTime(at.toISOString(), now + 5_000)).toBe('just now')
    expect(relativeTime(at.toISOString(), now + 5 * 60_000)).toBe('5 min ago')
    expect(relativeTime(at.toISOString(), now + 3 * 3600_000)).toBe('3 h ago')
    expect(relativeTime(at.toISOString(), now + 2 * 86400_000)).toBe('2 d ago')
    expect(relativeTime('not a date', now)).toBe('')
  })
})

describe('merging with the file on disk', () => {
  const start = () => addThread(emptyComments(), anchor, 'Alex', 'First', at)
  const ids = (f: CommentFile) => f.threads.map((t) => t.id)
  const texts = (f: CommentFile, id: string) => f.threads.find((t) => t.id === id)!.messages.map((m) => m.text)

  it('keeps a thread that arrived from another device', () => {
    const base = start().file
    const there = addThread(base, { quote: 'stove', prefix: '', suffix: '' }, 'Sam', 'From my phone', at)
    const here = addThread(base, { quote: 'porch', prefix: '', suffix: '' }, 'Alex', 'From my laptop', at)
    const merged = mergeComments(base, here.file, there.file)
    expect(ids(merged)).toEqual([base.threads[0]!.id, there.id, here.id])
  })

  it('keeps replies from both sides of one thread', () => {
    const { file: base, id } = start()
    const there = addReply(base, id, 'Sam', 'Theirs', at)
    const here = addReply(base, id, 'Alex', 'Mine', at)
    expect(texts(mergeComments(base, here, there), id)).toEqual(['First', 'Theirs', 'Mine'])
  })

  it('changes nothing when this session changed nothing', () => {
    const { file: base, id } = start()
    const there = setResolved(addReply(base, id, 'Sam', 'Theirs', at), id, true)
    expect(mergeComments(base, base, there)).toEqual(there)
  })

  it('prefers the resolve or reopen made here, and the one on disk otherwise', () => {
    const { file: base, id } = start()
    const resolvedThere = setResolved(base, id, true)
    // Untouched here: the other device's choice stands
    expect(mergeComments(base, base, resolvedThere).threads[0]!.resolved).toBe(true)
    // Resolved here, replied to there
    const merged = mergeComments(base, setResolved(base, id, true), addReply(base, id, 'Sam', 'Wait', at))
    expect(merged.threads[0]!.resolved).toBe(true)
    expect(texts(merged, id)).toEqual(['First', 'Wait'])
    // Reopened here while it is resolved in both older copies
    expect(mergeComments(resolvedThere, setResolved(resolvedThere, id, false), resolvedThere).threads[0]!.resolved).toBe(false)
  })

  it('keeps a thread deleted here deleted, even when it got a reply elsewhere', () => {
    const { file: base, id } = start()
    const there = addReply(base, id, 'Sam', 'Too late', at)
    expect(mergeComments(base, deleteThread(base, id), there).threads).toEqual([])
  })

  it('keeps a thread deleted elsewhere deleted, and keeps what was started here', () => {
    const { file: base, id } = start()
    const here = addThread(addReply(base, id, 'Alex', 'Mine', at), { quote: 'porch', prefix: '', suffix: '' }, 'Alex', 'New', at)
    const merged = mergeComments(base, here.file, deleteThread(base, id))
    expect(ids(merged)).toEqual([here.id])
  })

  it('keeps fields it does not know, from the file on disk', () => {
    const { file: base, id } = start()
    const there = { ...base, extra: 1, threads: base.threads.map((t) => ({ ...t, color: 'red' })) } as CommentFile
    const merged = mergeComments(base, addReply(base, id, 'Alex', 'Mine', at), there) as CommentFile & { extra: number; threads: { color: string }[] }
    expect(merged.extra).toBe(1)
    expect(merged.threads[0]!.color).toBe('red')
    expect(texts(merged, id)).toEqual(['First', 'Mine'])
  })

  it('saving twice in a row adds nothing twice', () => {
    const { file: base, id } = start()
    const here = addReply(base, id, 'Alex', 'Mine', at)
    const once = mergeComments(base, here, base)
    expect(sameComments(mergeComments(once, once, once), once)).toBe(true)
    // A save that still holds the older copy
    expect(sameComments(mergeComments(base, here, once), once)).toBe(true)
  })
})

describe('deleting for good', () => {
  it('removes a note’s comments and the copy set aside when it was deleted before', async () => {
    const fs = new MemoryFileSystem({ [commentsPath('C/Pat.md')]: '{}', [deletedCommentsPath('C/Pat.md')]: '{}', [commentsPath('C/Other.md')]: '{}' })
    expect(await purgeComments(fs, 'C/Pat.md')).toEqual([commentsPath('C/Pat.md'), deletedCommentsPath('C/Pat.md')])
    expect(await fs.exists(commentsPath('C/Other.md'))).toBe(true)
    expect(await purgeComments(fs, 'C/Pat.md')).toEqual([])
  })
})
