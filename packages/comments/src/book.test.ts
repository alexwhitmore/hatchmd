import { MemoryFileSystem } from '@hatch/vault'
import { describe, expect, it } from 'vitest'
import { CommentBook, isPageThread, mentions } from './book.ts'
import { addReply, addThread, commentsPath } from './store.ts'

const anchor = { quote: 'tests', prefix: 'Run the ', suffix: ' first' }

describe('CommentBook', () => {
  it('two quick replies both land', async () => {
    const book = new CommentBook(new MemoryFileSystem())
    let id = ''
    await book.edit('A/Page.md', (f) => {
      const r = addThread(f, anchor, 'Alex', 'Why?')
      id = r.id
      return r.file
    })
    await Promise.all([book.edit('A/Page.md', (f) => addReply(f, id, 'Sam', 'one')), book.edit('A/Page.md', (f) => addReply(f, id, 'Priya', 'two'))])
    const { file } = await book.load('A/Page.md')
    expect(file.threads[0]!.messages.map((m) => m.text)).toEqual(['Why?', 'one', 'two'])
  })

  it('never writes over a file it cannot read', async () => {
    const fs = new MemoryFileSystem({ [commentsPath('A/Page.md')]: '<<<<<<< conflict' })
    const book = new CommentBook(fs)
    await expect(book.edit('A/Page.md', (f) => addThread(f, anchor, 'Alex', 'x').file)).rejects.toThrow()
    expect(await fs.readText(commentsPath('A/Page.md'))).toBe('<<<<<<< conflict')
  })

  it('lists every thread across notes, newest first, skipping deleted notes', async () => {
    const book = new CommentBook(new MemoryFileSystem({ '.hatch/comments/.deleted/Old.md.json': '{"version":1,"threads":[]}' }))
    await book.edit('A/One.md', (f) => addThread(f, anchor, 'Alex', 'first', new Date(2026, 0, 1)).file)
    await book.edit('B/Two.md', (f) => addThread(f, { quote: '', prefix: '', suffix: '' }, 'Sam', 'second', new Date(2026, 0, 2)).file)
    const all = await book.all()
    expect(all.map((t) => [t.note, t.thread.messages[0]!.text])).toEqual([
      ['B/Two.md', 'second'],
      ['A/One.md', 'first'],
    ])
    expect(isPageThread(all[0]!.thread)).toBe(true)
  })
})

describe('mentions', () => {
  it('finds @Name, not inside a longer word', () => {
    expect(mentions('ping @priya please', 'Priya')).toBe(true)
    expect(mentions('@Priyanka', 'Priya')).toBe(false)
    expect(mentions('mail priya@x.com', 'Priya')).toBe(false)
    expect(mentions('@Mary Ann look', 'Mary Ann')).toBe(true)
  })
})
