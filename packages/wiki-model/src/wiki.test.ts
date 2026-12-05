import { MemoryFileSystem, Vault } from '@hatch/vault'
import { addReply, addThread, commentsPath, emptyComments, loadComments, saveComments } from '@hatch/comments'
import { describe, expect, it } from 'vitest'
import { starterWiki } from './seed.ts'
import { Wiki } from './wiki.ts'

const NOW = new Date(2026, 11, 4, 14, 2)
async function wiki(files = starterWiki(NOW), now = () => NOW) {
  const vault = await Vault.open(new MemoryFileSystem(files), 'Test')
  return new Wiki(vault, now)
}
const titles = (nodes: { title: string }[]) => nodes.map((n) => n.title)

describe('reading', () => {
  it('lists collections in the guide note order, not templates or hidden folders', async () => {
    const w = await wiki()
    expect(w.collections().map((c) => [c.name, c.icon, c.sort])).toEqual([
      ['Handbook', '📘', 'manual'],
      ['Engineering', '🛠️', 'manual'],
      ['Product', '🧭', 'updated'],
    ])
    expect(w.collection('Handbook')!.pinned).toEqual(['Handbook/Welcome.md'])
  })

  it('builds the tree by order, leaving out archived pages and other people’s drafts', async () => {
    const w = await wiki()
    expect(titles(w.children('Handbook'))).toEqual(['Welcome', 'How we work', 'Time off'])
    const eng = w.children('Engineering', 'Priya')
    expect(titles(eng)).toEqual(['Laptop setup', 'Architecture', 'Release process'])
    expect(titles(eng[1]!.children)).toEqual(['Sync', 'Search'])
    expect(titles(w.children('Engineering', 'sam'))).toContain('On-call notes')
  })

  it('reads a page with its parents and state', async () => {
    const w = await wiki()
    expect(w.page('Engineering/Architecture/Sync.md')).toMatchObject({
      title: 'Sync',
      collection: 'Engineering',
      parents: [{ path: 'Engineering/Architecture.md', title: 'Architecture' }],
      draft: false,
      archived: null,
      createdBy: 'Priya',
    })
    expect(w.page('Handbook/Old expenses policy.md')!.archived).toBeTruthy()
    expect(w.page('Engineering.md')).toBeNull()
    expect(w.archived().map((n) => n.name)).toEqual(['Old expenses policy'])
    expect(w.drafts('Sam').map((n) => n.name)).toEqual(['On-call notes'])
    expect(w.recent('Alex').map((n) => n.name)).not.toContain('On-call notes')
  })
})

describe('writing', () => {
  it('creates collections and pages at the end of their siblings', async () => {
    const w = await wiki()
    const c = await w.createCollection('Sales', { icon: '💼' })
    expect(c).toMatchObject({ folder: 'Sales', icon: '💼' })
    const a = await w.createPage('Sales', { title: 'Playbook', by: 'Alex' })
    const b = await w.createPage('Sales', { title: 'Playbook', by: 'Alex' })
    expect([a, b]).toEqual(['Sales/Playbook.md', 'Sales/Playbook 1.md'])
    const sub = await w.createPage(a, { title: 'Calls', by: 'Sam', draft: true })
    expect(sub).toBe('Sales/Playbook/Calls.md')
    expect(w.page(sub)).toMatchObject({ draft: true, createdBy: 'Sam', created: '2026-12-04' })
    const next = await w.createPage('Engineering', { title: 'Testing', by: 'Alex' })
    expect(w.vault.get(next)!.frontmatter.order).toBe(4)
    await w.publish(sub)
    expect(w.page(sub)!.draft).toBe(false)
  })

  it('fills a template with the title, date and author', async () => {
    const w = await wiki()
    const p = await w.createPage('Product', { title: 'Kickoff', by: 'Priya', template: 'Templates/Meeting notes.md' })
    const text = await w.vault.read(p)
    expect(text).toContain('# Kickoff')
    expect(text).toContain('2026-12-04 · Priya')
    expect(text).toContain('icon: 🗓️')
    expect(text).toContain('createdBy: Priya')
  })

  it('moves a page under another and puts it where it was dropped, links following', async () => {
    const w = await wiki()
    const at = await w.move('Engineering/Release process.md', 'Engineering/Architecture.md', { before: 'Engineering/Architecture/Sync.md' })
    expect(at).toBe('Engineering/Architecture/Release process.md')
    expect(titles(w.children('Engineering/Architecture.md'))).toEqual(['Release process', 'Sync', 'Search'])
    expect(await w.vault.read('Engineering/Architecture.md')).toContain('[[Release process]]')
    await w.move('Handbook/Time off.md', 'Handbook', { before: 'Handbook/Welcome.md' })
    expect(titles(w.children('Handbook'))).toEqual(['Time off', 'Welcome', 'How we work'])
    await expect(w.move('Engineering/Architecture.md', 'Engineering/Architecture/Sync.md')).rejects.toThrow()
  })

  it('renames a page and its sub-pages go with it', async () => {
    const w = await wiki()
    const to = await w.rename('Engineering/Architecture.md', 'Design')
    expect(to).toBe('Engineering/Design.md')
    expect(titles(w.children(to))).toEqual(['Sync', 'Search'])
  })

  it('archives and brings back', async () => {
    const w = await wiki()
    await w.archive('Handbook/Time off.md')
    expect(titles(w.children('Handbook'))).not.toContain('Time off')
    await w.unarchive('Handbook/Time off.md')
    expect(titles(w.children('Handbook'))).toContain('Time off')
  })

  it('duplicates a page with its sub-pages, right after it', async () => {
    const w = await wiki()
    const copy = await w.duplicate('Engineering/Architecture.md', { by: 'Sam', children: true })
    expect(copy).toBe('Engineering/Architecture copy.md')
    expect(titles(w.children('Engineering'))).toEqual(['Laptop setup', 'Architecture', 'Architecture copy', 'Release process'])
    expect(titles(w.children(copy))).toEqual(['Sync', 'Search'])
    expect(w.page(copy)!.createdBy).toBe('Sam')
  })

  it('saves a page as a template', async () => {
    const w = await wiki()
    const t = await w.saveAsTemplate('Engineering/Laptop setup.md')
    expect(t).toBe('Templates/Laptop setup.md')
    expect(w.templates().map((n) => n.name)).toContain('Laptop setup')
    expect(w.vault.get(t)!.frontmatter.createdBy).toBeUndefined()
  })
})

describe('trash', () => {
  it('trashes a page with its sub-pages and restores it where it was', async () => {
    const w = await wiki()
    const item = await w.trash('Engineering/Architecture.md', 'Alex')
    expect(item.children).toBe(2)
    expect(w.vault.has('Engineering/Architecture.md')).toBe(false)
    expect(titles(w.children('Engineering'))).not.toContain('Architecture')
    expect(w.pages().some((n) => n.path.startsWith('.trash'))).toBe(false)
    expect((await w.trashed()).map((t) => t.title)).toEqual(['Architecture'])
    const back = await w.restore(item.id)
    expect(back).toBe('Engineering/Architecture.md')
    expect(titles(w.children(back))).toEqual(['Sync', 'Search'])
    expect(await w.trashed()).toEqual([])
  })

  it('restores to the collection when the parent page is gone', async () => {
    const w = await wiki()
    const sync = await w.trash('Engineering/Architecture/Sync.md', 'Alex')
    await w.trash('Engineering/Architecture.md', 'Alex')
    expect(await w.restore(sync.id)).toBe('Engineering/Sync.md')
  })

  it('empties what is older than 30 days', async () => {
    let now = NOW
    const w = await wiki(starterWiki(NOW), () => now)
    const item = await w.trash('Product/Roadmap.md', 'Alex')
    now = new Date(NOW.getTime() + 31 * 86400000)
    expect(await w.trashed()).toEqual([])
    expect(await w.emptyOld()).toBe(1)
    expect(await w.vault.fs.exists(`.trash/${item.id}/Roadmap.md`)).toBe(false)
  })
})

describe('stars and pins', () => {
  it('keeps stars per person and follows renames', async () => {
    const w = await wiki()
    await w.setStar('Alex', 'Product/Roadmap.md', true)
    await w.setStar('Alex', 'Handbook/Welcome.md', true)
    expect(await w.stars('Alex')).toEqual(['Product/Roadmap.md', 'Handbook/Welcome.md'])
    expect(await w.stars('Priya')).toEqual([])
    await w.rename('Product/Roadmap.md', 'Plan')
    expect(await w.stars('Alex')).toEqual(['Product/Plan.md', 'Handbook/Welcome.md'])
    await w.setStar('Alex', 'Handbook/Welcome.md', false)
    expect(await w.stars('Alex')).toEqual(['Product/Plan.md'])
  })

  it('pins a page to its collection for everyone', async () => {
    const w = await wiki()
    await w.setPinned('Handbook/Time off.md', true)
    expect(w.collection('Handbook')!.pinned).toEqual(['Handbook/Welcome.md', 'Handbook/Time off.md'])
    await w.setPinned('Handbook/Welcome.md', false)
    expect(w.collection('Handbook')!.pinned).toEqual(['Handbook/Time off.md'])
  })
})

describe('people and search', () => {
  it('lists members from the guide and page writers, and adds one', async () => {
    const w = await wiki()
    expect(w.info()).toEqual({ name: 'Northwind wiki', members: ['Agent', 'Alex', 'Priya', 'Sam'] })
    expect(await w.addMember('  Jo  ')).toBe('Jo')
    expect(await w.addMember('jo')).toBe('Jo')
    expect(w.info().members).toContain('Jo')
  })

  it('finds pages, leaving out archived ones, others’ drafts and templates unless asked', async () => {
    const w = await wiki()
    expect(w.search('laptop').map((h) => h.path)).toContain('Engineering/Laptop setup.md')
    expect(w.search('card process').map((h) => h.title)).toEqual([])
    expect(w.search('card process', { archived: true }).map((h) => h.title)).toEqual(['Old expenses policy'])
    expect(w.search('paged', { me: 'Alex' })).toEqual([])
    expect(w.search('page them', { me: 'Sam' }).map((h) => h.title)).toContain('On-call notes')
    expect(w.search('page them', { me: 'Alex' }).map((h) => h.title)).not.toContain('On-call notes')
    expect(w.search('attendees')).toEqual([])
    expect(w.search('laptop', { collection: 'Product' })).toEqual([])
  })
})

describe('what the review found', () => {
  it('a collection named like a note at the top keeps that note’s text', async () => {
    const w = await wiki()
    const before = await w.vault.read('Wiki.md')
    await w.createCollection('Wiki', { icon: '📚' })
    const after = await w.vault.read('Wiki.md')
    expect(after).toContain('members:')
    expect(after).toContain(before.split('---')[2]!.trim().slice(0, 40))
    expect(w.collection('Wiki')!.icon).toBe('📚')
  })

  it('a trash entry that names a path outside the trash is never followed', async () => {
    const w = await wiki()
    await w.vault.fs.writeText('.trash/../Engineering/item.json', JSON.stringify({ path: 'x.md', at: '2000-01-01T00:00:00Z' }))
    await w.vault.fs.writeText('.trash/item.json', JSON.stringify({ path: 'x.md', at: '2000-01-01T00:00:00Z' }))
    await w.vault.fs.writeText('.trash/Old/item.json', JSON.stringify({ path: 'x.md', at: '2000-01-01T00:00:00Z' }))
    await w.vault.fs.writeText('.trash/obsidian note.md', 'Obsidian put this here')
    expect(await w.emptyOld()).toBe(0)
    expect(await w.vault.fs.exists('Engineering/Laptop setup.md')).toBe(true)
    expect(await w.vault.fs.exists('.trash/obsidian note.md')).toBe(true)
    await expect(w.deleteForever('../Engineering')).rejects.toThrow()
  })

  it('a damaged item is left alone, and others still list', async () => {
    const w = await wiki()
    const a = await w.trash('Product/Roadmap.md', 'Alex')
    await w.vault.fs.writeText('.trash/zzzzzzzz/item.json', '<<<<<<< conflict')
    expect((await w.trashed()).map((t) => t.id)).toEqual([a.id])
    expect(await w.vault.fs.exists('.trash/zzzzzzzz/item.json')).toBe(true)
  })

  it('a page restored after a restart is back in the index with its sub-pages', async () => {
    const fs = new MemoryFileSystem(starterWiki(NOW))
    const first = new Wiki(await Vault.open(fs, 'Test'), () => NOW)
    const item = await first.trash('Engineering/Architecture.md', 'Alex')
    const w = new Wiki(await Vault.open(fs, 'Test'), () => NOW)
    const to = await w.restore(item.id)
    expect(w.page(to)).not.toBeNull()
    expect(titles(w.children(to))).toEqual(['Sync', 'Search'])
  })

  it('a star on a page that’s away for a while comes back with it', async () => {
    const w = await wiki()
    await w.setStar('Alex', 'Product/Roadmap.md', true)
    const item = await w.trash('Product/Roadmap.md', 'Alex')
    await w.setStar('Alex', 'Handbook/Welcome.md', true)
    await w.restore(item.id)
    expect(await w.stars('Alex')).toEqual(['Product/Roadmap.md', 'Handbook/Welcome.md'])
  })

  it('a stars file that can’t be read is never saved over', async () => {
    const w = await wiki()
    await w.vault.fs.writeText('.hatch/wiki/stars/alex.json', '<<<<<<< conflict')
    await expect(w.setStar('Alex', 'Product/Roadmap.md', true)).rejects.toThrow()
    expect(await w.vault.fs.readText('.hatch/wiki/stars/alex.json')).toBe('<<<<<<< conflict')
  })

  it('a move writes only the moved page, counting hidden siblings', async () => {
    const w = await wiki()
    const mtimes = () => Object.fromEntries(w.children('Handbook').map((n) => [n.title, w.vault.get(n.path)!.mtime]))
    await new Promise((r) => {
      setTimeout(r, 5)
    })
    const before = mtimes()
    await w.move('Handbook/Time off.md', 'Handbook', { before: 'Handbook/Welcome.md' })
    const after = mtimes()
    expect(titles(w.children('Handbook'))).toEqual(['Time off', 'Welcome', 'How we work'])
    expect(after.Welcome).toBe(before.Welcome)
    expect(after['How we work']).toBe(before['How we work'])
  })

  it('nudges a page up and down among the pages you see', async () => {
    const w = await wiki()
    await w.nudge('Handbook/Time off.md', -1, 'Alex')
    expect(titles(w.children('Handbook'))).toEqual(['Welcome', 'Time off', 'How we work'])
    await w.nudge('Handbook/Time off.md', 1, 'Alex')
    expect(titles(w.children('Handbook'))).toEqual(['Welcome', 'How we work', 'Time off'])
    await w.nudge('Handbook/Time off.md', 1, 'Alex')
    expect(titles(w.children('Handbook'))).toEqual(['Welcome', 'How we work', 'Time off'])
  })
})

describe('comments go where the page goes', () => {
  const anchor = { quote: 'tests', prefix: '', suffix: '' }
  it('follow a move and a rename, and wait in the trash', async () => {
    const w = await wiki()
    await addTo(w, 'Engineering/Architecture/Sync.md')
    await addTo(w, 'Engineering/Architecture.md')
    const at = await w.move('Engineering/Architecture.md', 'Product')
    expect(at).toBe('Product/Architecture.md')
    expect(await w.vault.fs.exists(commentsPath('Product/Architecture/Sync.md'))).toBe(true)
    const renamed = await w.rename(at, 'Design')
    expect(await w.vault.fs.exists(commentsPath(renamed))).toBe(true)
    const item = await w.trash(renamed, 'Alex')
    expect(await w.vault.fs.exists(commentsPath(renamed))).toBe(false)
    await w.createPage('Product', { title: 'Design', by: 'Sam' })
    const back = await w.restore(item.id)
    expect(back).toBe('Product/Design 1.md')
    expect((await loadComments(w.vault.fs, back)).file.threads).toHaveLength(1)
    expect((await loadComments(w.vault.fs, 'Product/Design 1/Sync.md')).file.threads).toHaveLength(1)
    expect((await loadComments(w.vault.fs, 'Product/Design.md')).file.threads).toHaveLength(0)
  })
  async function addTo(w: Wiki, path: string) {
    await saveComments(w.vault.fs, path, addThread(emptyComments(), anchor, 'Alex', 'hi').file)
  }
})

describe('public pages', () => {
  it('puts a page and the pages inside it on the web, never drafts or archived ones', async () => {
    const w = await wiki()
    await expect(w.setPublic('Engineering/On-call notes.md', true)).rejects.toThrow('draft')
    await w.setPublic('Engineering/Architecture.md', true, true)
    expect(
      w
        .publicPages()
        .map((p) => p.path)
        .sort(),
    ).toEqual(['Engineering/Architecture.md', 'Engineering/Architecture/Search.md', 'Engineering/Architecture/Sync.md'])
    expect(await w.vault.read('Engineering/Architecture.md')).toContain('publish: true')
    await w.archive('Engineering/Architecture/Sync.md')
    expect(w.publicPages().map((p) => p.path)).not.toContain('Engineering/Architecture/Sync.md')
    expect(await w.vault.read('Engineering/Architecture/Sync.md')).not.toContain('publish')
    await w.setPublic('Engineering/Architecture.md', false, true)
    expect(w.publicPages()).toEqual([])
  })
})

describe('following and the inbox', () => {
  const at = (h: number) => new Date(2026, 11, 4, h)
  const quote = { quote: 'hello', prefix: '', suffix: '' }
  it('follows pages and collections per person, through renames', async () => {
    const w = await wiki()
    await w.inbox.setFollow('Alex', 'Engineering/Architecture.md', true)
    await w.inbox.setFollow('Alex', 'Product', true)
    expect(await w.inbox.follows('Alex')).toEqual(['Engineering/Architecture.md', 'Product'])
    expect(await w.inbox.follows('Priya')).toEqual([])
    const follows = await w.inbox.follows('Alex')
    expect(w.inbox.followed('Engineering/Architecture/Sync.md', follows)).toBe(true)
    expect(w.inbox.followed('Product/Roadmap.md', follows)).toBe(true)
    expect(w.inbox.followed('Handbook/Welcome.md', follows)).toBe(false)
    await w.rename('Engineering/Architecture.md', 'Design')
    expect(await w.inbox.follows('Alex')).toEqual(['Engineering/Design.md', 'Product'])
    await w.inbox.setFollow('Alex', 'Engineering/Design.md', false)
    expect(await w.inbox.follows('Alex')).toEqual(['Product'])
  })

  it('lists mentions, replies, comments and changes on followed pages, newest first, with what is unread', async () => {
    const w = await wiki()
    await w.inbox.setFollow('Alex', 'Product', true)
    // A mention on a page Alex doesn't follow, a reply to Alex, a comment on a followed page, and Alex's own comment
    let f = addThread(emptyComments(), quote, 'Priya', 'Can @Alex look?', at(9))
    await saveComments(w.vault.fs, 'Handbook/Welcome.md', f.file)
    f = addThread(emptyComments(), quote, 'Alex', 'Why this order?', at(8))
    await saveComments(w.vault.fs, 'Engineering/Architecture.md', addReply(f.file, f.id, 'Sam', 'Because of sync', at(10)))
    await saveComments(w.vault.fs, 'Product/Roadmap.md', addThread(emptyComments(), quote, 'Sam', 'Ship it', at(11)).file)
    await saveComments(w.vault.fs, 'Handbook/Time off.md', addThread(emptyComments(), quote, 'Alex', 'Mine', at(12)).file)
    await w.inbox.markRead('Alex', at(9))
    const edits = async (path: string) =>
      path === 'Product/Roadmap.md'
        ? [
            { at: at(13).getTime(), by: 'Priya' },
            { at: at(7).getTime(), by: 'Alex' },
          ]
        : []
    const items = await w.inbox.items('Alex', edits)
    expect(items.map((i) => [i.kind, i.path, i.by, i.unread])).toEqual([
      ['edit', 'Product/Roadmap.md', 'Priya', true],
      ['comment', 'Product/Roadmap.md', 'Sam', true],
      ['reply', 'Engineering/Architecture.md', 'Sam', true],
      ['mention', 'Handbook/Welcome.md', 'Priya', false],
    ])
    // Without the server's history, changes aren't known: comments only
    expect((await w.inbox.items('Alex')).map((i) => i.kind)).toEqual(['comment', 'reply', 'mention'])
  })

  it("leaves out someone else's draft and an inbox file that can't be read is never saved over", async () => {
    const w = await wiki()
    await saveComments(w.vault.fs, 'Engineering/On-call notes.md', addThread(emptyComments(), quote, 'Sam', 'Hey @Alex', at(9)).file)
    expect(await w.inbox.items('Alex')).toEqual([])
    expect((await w.inbox.items('Sam')).length).toBe(0)
    await w.vault.fs.writeText('.hatch/wiki/inbox/alex.json', '<<<<<<< conflict')
    w.forget()
    await expect(w.inbox.setFollow('Alex', 'Product', true)).rejects.toThrow()
    expect(await w.vault.fs.readText('.hatch/wiki/inbox/alex.json')).toBe('<<<<<<< conflict')
  })

  it('keeps fields it does not know, never saves over a newer format, and never moves read back', async () => {
    const w = await wiki()
    const file = '.hatch/wiki/inbox/alex.json'
    await w.vault.fs.writeText(file, JSON.stringify({ version: 1, follows: [], read: null, muted: ['Product'] }))
    w.forget()
    await w.inbox.setFollow('Alex', 'Handbook', true)
    await w.inbox.markRead('Alex', at(12))
    await w.inbox.markRead('Alex', at(9))
    expect(JSON.parse(await w.vault.fs.readText(file))).toEqual({ version: 1, follows: ['Handbook'], read: at(12).toISOString(), muted: ['Product'] })
    const newer = JSON.stringify({ version: 2, follows: ['Product'], read: null })
    await w.vault.fs.writeText(file, newer)
    w.forget()
    expect(await w.inbox.follows('Alex')).toEqual(['Product'])
    await expect(w.inbox.setFollow('Alex', 'Handbook', true)).rejects.toThrow(/newer/)
    expect(await w.vault.fs.readText(file)).toBe(newer)
    // A known field it can't read: never saved over either
    const odd = JSON.stringify({ version: 1, follows: ['Product', 3], read: 'soon' })
    await w.vault.fs.writeText(file, odd)
    w.forget()
    await expect(w.inbox.markRead('Alex')).rejects.toThrow()
    expect(await w.vault.fs.readText(file)).toBe(odd)
  })

  it('counts an item read by its time, whatever the format of the stamp', async () => {
    const w = await wiki()
    await saveComments(w.vault.fs, 'Handbook/Welcome.md', addThread(emptyComments(), quote, 'Priya', 'Can @Alex look?', at(9)).file)
    const [item] = await w.inbox.items('Alex')
    await w.inbox.markRead('Alex', new Date(Date.parse(item!.at)))
    expect((await w.inbox.items('Alex')).map((i) => i.unread)).toEqual([false])
  })
})
