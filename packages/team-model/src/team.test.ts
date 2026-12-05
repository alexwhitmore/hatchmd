import { MemoryFileSystem, moveWithLinks, Vault } from '@hatch/vault'
import { describe, expect, it } from 'vitest'
import { appendMessage, formatMessage, mentions, parseMessages, replaceMessage } from './chat.ts'
import { setProps, splitNote } from './note.ts'
import { starterWorkspace } from './seed.ts'
import { columns, keyFor } from './tasks.ts'
import { Team } from './team.ts'

const NOW = new Date(2026, 11, 4, 14, 2)
async function team(files = starterWorkspace(NOW)) {
  const vault = await Vault.open(new MemoryFileSystem(files), 'Test')
  return new Team(vault, () => NOW)
}

describe('tasks', () => {
  it('reads projects and tasks from notes', async () => {
    const t = await team()
    expect(t.projects().map((p) => [p.name, p.key])).toEqual([
      ['Mobile app', 'MA'],
      ['Website', 'WEB'],
    ])
    const web = t.project('Projects/Website')!
    const tasks = t.tasks(web.folder)
    expect(tasks).toHaveLength(5)
    const pricing = tasks.find((x) => x.id === 'WEB-1')!
    expect(pricing).toMatchObject({ title: 'Pricing page', status: 'In progress', priority: 'High', assignee: 'Priya', labels: ['design'] })
    expect(t.subtasks(pricing).map((s) => s.id)).toEqual(['WEB-4'])
  })

  it('two quick label removes each take one off, from what the note says now', async () => {
    const t = await team()
    const path = t.tasks().find((x) => x.id === 'WEB-1')!.path
    await t.updateTask(path, { labels: ['a', 'b', 'c'] })
    await Promise.all([t.editLabels(path, (l) => l.filter((x) => x !== 'a')), t.editLabels(path, (l) => l.filter((x) => x !== 'b'))])
    expect(t.task(path)!.labels).toEqual(['c'])
    await t.editLabels(path, () => [])
    expect(t.task(path)!.labels).toEqual([])
  })

  it('new tasks wait until the index has caught up with the disk', async () => {
    const t = await team()
    const web = t.project('Projects/Website')!
    // A file written outside after the index was saved: not in the index yet
    await t.vault.fs.writeText('Projects/Website/Outside.md', 'from an agent\n')
    let done!: () => void
    t.synced = new Promise<void>((r) => {
      done = r
    }).then(() => t.vault.syncFromDisk())
    const made = t.createTask(web, { title: 'Outside' })
    let settled = false
    void made.then(() => (settled = true))
    await new Promise((r) => {
      setTimeout(r, 10)
    })
    expect(settled).toBe(false)
    done()
    const task = await made
    expect(task.path).toBe('Projects/Website/Outside 1.md')
    expect(await t.vault.fs.readText('Projects/Website/Outside.md')).toBe('from an agent\n')
  })

  it('when catching up with the disk fails, creates and renames refuse instead of guessing, and edits go ahead', async () => {
    const t = await team()
    const web = t.project('Projects/Website')!
    t.synced = Promise.reject(new Error('disk gone'))
    t.synced.catch(() => {})
    await expect(t.createTask(web, { title: 'New' })).rejects.toThrow('disk gone')
    await expect(t.createDoc(null, 'Page')).rejects.toThrow('disk gone')
    expect(t.vault.has('Projects/Website/New.md')).toBe(false)
    const pricing = t.tasks().find((x) => x.id === 'WEB-1')!.path
    await expect(t.rename(pricing, 'Prices')).rejects.toThrow('disk gone')
    expect(t.vault.has(pricing)).toBe(true)
    // Edits to a note that's there read it from disk first, so they go ahead
    await t.updateTask(pricing, { status: 'Done' })
    await t.editLabels(pricing, (l) => [...l, 'late'])
    expect(t.task(pricing)).toMatchObject({ status: 'Done', labels: ['design', 'late'] })
    // A later sync that works lets creates through again
    t.synced = Promise.resolve()
    expect((await t.createTask(web, { title: 'New' })).path).toBe('Projects/Website/New.md')
  })

  it('numbers new tasks one past the highest id', async () => {
    const t = await team()
    const web = t.project('Projects/Website')!
    const task = await t.createTask(web, { title: 'Status page', priority: 'High' })
    expect(task).toMatchObject({ id: 'WEB-6', status: 'Backlog', priority: 'High', path: 'Projects/Website/Status page.md' })
    const again = await t.createTask(web, { title: 'Status page' })
    expect(again.path).not.toBe(task.path)
    expect(again.id).toBe('WEB-7')
  })

  it('changes a property without touching the rest of the note', async () => {
    const t = await team({ ...starterWorkspace(NOW), 'Projects/Website/Odd.md': '---\nid: WEB-9\n# kept comment\nstatus: Todo\ncustom: [a, b]\n---\n\nBody stays.\n' })
    await t.updateTask('Projects/Website/Odd.md', { status: 'Done', assignee: 'Sam' })
    const text = await t.vault.read('Projects/Website/Odd.md')
    expect(text).toContain('# kept comment')
    expect(text).toContain('custom: [a, b]')
    expect(text).toContain('status: Done')
    expect(text).toContain('assignee: Sam')
    expect(splitNote(text).body).toBe('Body stays.\n')
  })

  it('keeps links working when a task is renamed, and follows old paths', async () => {
    const t = await team()
    const to = await t.rename('Projects/Website/Pricing page.md', 'Pricing and plans')
    expect(to).toBe('Projects/Website/Pricing and plans.md')
    expect(await t.vault.read('Docs/Launch plan.md')).toContain('[[Pricing and plans]]')
    expect(t.subtasks(t.task(to)!).map((s) => s.id)).toEqual(['WEB-4'])
    expect(await t.follow('Projects/Website/Pricing page.md')).toBe(to)
  })

  it('puts unknown statuses in their own column at the end', async () => {
    const t = await team({ ...starterWorkspace(NOW), 'Projects/Website/Parked.md': '---\nid: WEB-20\nstatus: Parked\n---\n' })
    const web = t.project('Projects/Website')!
    const cols = columns(web, t.tasks(web.folder))
    expect(cols.map((c) => c.status)).toEqual(['Backlog', 'Todo', 'In progress', 'In review', 'Done', 'Parked'])
    expect(cols.find((c) => c.status === 'Todo')!.tasks.map((x) => x.id)).toEqual(['WEB-2'])
  })

  it('makes short keys and new projects', async () => {
    expect(keyFor('Website redesign')).toBe('WR')
    expect(keyFor('Mobile')).toBe('MOB')
    const t = await team()
    const p = await t.createProject('Website')
    expect(p.folder).toBe('Projects/Website 1')
    expect(p.key).not.toBe('WEB')
  })
})

describe('chat', () => {
  it('reads messages, ids and multi-line bodies', () => {
    const text = '###### Alex · 10:04 ^m-a1\n\nHello\n\nsecond paragraph\n\n###### Sam · 10:05\n\nHand written, no id\n'
    const ms = parseMessages(text, '2026-12-04')
    expect(ms.map((m) => [m.author, m.time, m.body])).toEqual([
      ['Alex', '10:04', 'Hello\n\nsecond paragraph'],
      ['Sam', '10:05', 'Hand written, no id'],
    ])
    expect(ms[0]!.id).toBe('m-a1')
    expect(ms[1]!.id).toBe('m-202612041')
  })

  it('round-trips a body that looks like a header', () => {
    const body = '###### Fake · 10:00 ^m-zz\nstill the body'
    const text = appendMessage('', { id: 'm-x', author: 'Alex', time: '10:00', body })
    expect(parseMessages(text, '2026-12-04')).toEqual([{ id: 'm-x', author: 'Alex', time: '10:00', day: '2026-12-04', body }])
  })

  it('edits and deletes one message, leaving the rest as written', () => {
    const a = formatMessage({ id: 'm-1', author: 'A', time: '09:00', body: 'one' })
    const text = appendMessage(appendMessage(a, { id: 'm-2', author: 'B', time: '09:01', body: 'two' }), { id: 'm-3', author: 'C', time: '09:02', body: 'three' })
    const edited = replaceMessage(text, 'd', 'm-2', 'TWO')!
    expect(parseMessages(edited, 'd').map((m) => m.body)).toEqual(['one', 'TWO', 'three'])
    const removed = replaceMessage(text, 'd', 'm-2', null)!
    expect(parseMessages(removed, 'd').map((m) => m.id)).toEqual(['m-1', 'm-3'])
    expect(replaceMessage(text, 'd', 'nope', 'x')).toBeNull()
  })

  it('posts to today, and replies to a thread note', async () => {
    const t = await team()
    const m = await t.post('general', 'Alex', 'Ship it [[Pricing page]]')
    expect(m.day).toBe('2026-12-04')
    const msgs = await t.messages('general')
    expect(msgs.at(-1)).toMatchObject({ author: 'Alex', time: '14:02', body: 'Ship it [[Pricing page]]' })
    expect(t.mentionedIn('Projects/Website/Pricing page.md').map((n) => n.path)).toContain('Chat/general/2026-12-04.md')
    await t.post('general', 'Sam', 'Agreed', { id: m.id, day: m.day })
    expect(t.threadCounts('general').get(m.id)).toBe(1)
    const thread = await t.thread('general', m.id)
    expect(thread.map((x) => x.body)).toEqual(['Agreed'])
  })

  it('lists channels and finds mentions', async () => {
    const t = await team()
    await t.createChannel('Design Reviews')
    expect(t.channels()).toEqual(['general', 'design-reviews', 'releases'])
    expect(mentions('ping @Priya and @sam, not @Priyanka', ['Priya', 'Sam'])).toEqual(['Priya', 'Sam'])
  })
})

describe('docs', () => {
  it('builds the page tree from folders next to pages', async () => {
    const t = await team()
    const tree = t.docs()
    expect(tree.map((d) => [d.title, d.children.map((c) => c.title)])).toEqual([
      ['Engineering', ['Release process']],
      ['Launch plan', ['Pricing notes']],
    ])
    const sub = await t.createDoc('Docs/Launch plan.md', 'Press kit')
    expect(sub).toBe('Docs/Launch plan/Press kit.md')
  })

  it('saves a body under its properties', async () => {
    expect(setProps('Body\n', { status: 'Todo' })).toBe('---\nstatus: Todo\n---\n\nBody\n')
  })
})

describe('writes that race', () => {
  it('editing a message keeps every other line as written, CRLF and spacing too', () => {
    const text = '###### A · 09:00 ^m-1\r\n\r\none\r\n\r\n\r\n\r\n###### B · 09:01 ^m-2\r\n\r\ntwo\r\n\r\n###### C · 09:02 ^m-3\r\n\r\nthree\r\n'
    const edited = replaceMessage(text, 'd', 'm-2', 'TWO')!
    expect(edited).toBe(text.replace('two', 'TWO'))
    const removed = replaceMessage(text, 'd', 'm-2', null)!
    expect(removed).toBe('###### A · 09:00 ^m-1\r\n\r\none\r\n\r\n\r\n\r\n###### C · 09:02 ^m-3\r\n\r\nthree\r\n')
    expect(replaceMessage(text, 'd', 'm-3', null)).toBe('###### A · 09:00 ^m-1\r\n\r\none\r\n\r\n\r\n\r\n###### B · 09:01 ^m-2\r\n\r\ntwo\r\n')
    expect(replaceMessage(text, 'd', 'm-3', 'THREE')).toBe(text.replace('three', 'THREE'))
  })

  it("merges an outside change into the editor's save, and keeps a copy when they clash", async () => {
    const t = await team()
    const path = 'Docs/Engineering.md'
    const base = '# Engineering\n\nHow we build and ship. Start with [[Release process]].\n'
    // An agent adds a line while the person types at the top
    await t.vault.write(path, base + '\nAdded by the agent.\n')
    const mine = '# Engineering\n\nHow we build, test and ship. Start with [[Release process]].\n'
    const { text: saved } = await t.saveBody(path, mine, base)
    expect(saved).toBe('# Engineering\n\nHow we build, test and ship. Start with [[Release process]].\n\nAdded by the agent.\n')
    expect(await t.vault.read(path)).toBe(saved)
    // Both changed the same line: mine is saved, theirs kept next to it
    await t.vault.write(path, saved.replace('test and ship', 'and deploy'))
    const clash = await t.saveBody(path, saved.replace('test and ship', 'test, ship'), saved)
    expect(await t.vault.read(path)).toContain('test, ship')
    expect(clash.conflict).toBe('.hatch/conflicts/Docs/Engineering 2026-12-04 14.02.md')
    expect(await t.vault.fs.readText(clash.conflict!)).toContain('and deploy')
    // Hidden and not indexed: never a page, a task, a link target or a backlink
    expect(t.vault.get(clash.conflict!)).toBeUndefined()
    expect(t.vault.backlinks('Docs/Engineering/Release process.md').map((b) => b.note.path)).not.toContain(clash.conflict)
    // A second clash in the same minute gets its own copy
    const again = await t.saveBody(path, 'x\n', 'y\n')
    expect(again.conflict).toBe('.hatch/conflicts/Docs/Engineering 2026-12-04 14.02 2.md')
  })

  it('merges a note with Windows line endings too, and keeps them', async () => {
    const t = await team()
    const path = 'Projects/Website/Blog index.md'
    const base = 'one\r\ntwo\r\nthree\r\n'
    await t.vault.write(path, '---\r\nid: WEB-3\r\nstatus: Backlog\r\n---\r\n\r\none\r\ntwo\r\nthree\r\nfour\r\n')
    const r = await t.saveBody(path, 'ONE\ntwo\nthree\n', base)
    expect(r.conflict).toBeNull()
    expect(r.text).toBe('ONE\r\ntwo\r\nthree\r\nfour\r\n')
    expect(t.tasks('Projects/Website').filter((x) => x.id === 'WEB-3')).toHaveLength(1)
  })

  it('saves to where a note moved, and gives up on one that is gone', async () => {
    const t = await team()
    await moveWithLinks(t.vault, 'Docs/Engineering.md', 'Docs/Eng.md')
    expect((await t.saveBody('Docs/Engineering.md', 'Moved text\n')).path).toBe('Docs/Eng.md')
    expect(await t.vault.read('Docs/Eng.md')).toBe('Moved text\n')
    await t.vault.remove('Docs/Eng.md')
    let told = 0
    t.onRecovered(() => told++)
    await expect(t.saveBody('Docs/Eng.md', 'Typed before it went')).rejects.toThrow("isn't in the workspace")
    // What was typed isn't lost: it's kept, and the page that says it's gone can say where
    const kept = t.recovered('Docs/Eng.md')!
    expect(await t.vault.fs.readText(kept)).toBe('Typed before it went')
    expect(told).toBe(1)
  })

  it('never writes over a note it could not read', async () => {
    const t = await team()
    const fs = t.vault.fs
    const read = fs.readText.bind(fs)
    fs.readText = (p: string) => (p === 'Team.md' || p.startsWith('Chat/') ? Promise.reject(new Error('busy')) : read(p))
    await expect(t.addMember('Jo')).rejects.toThrow('busy')
    await expect(t.post('general', 'Alex', 'Hi')).rejects.toThrow('busy')
    fs.readText = read
    expect(await t.vault.read('Team.md')).toContain('Priya')
  })

  it('adds a member to the team, once', async () => {
    const t = await team()
    expect(await t.addMember('  Jo  ')).toBe('Jo')
    expect(await t.addMember('jo')).toBe('Jo')
    expect(t.info().members).toContain('Jo')
    expect((await t.vault.read('Team.md')).match(/Jo/g)).toHaveLength(1)
    const empty = await team({})
    expect(await empty.addMember('Kim')).toBe('Kim')
    expect(empty.info().members).toEqual(['Kim'])
  })

  it('a chat day that fails to read is read again next time, not kept as empty', async () => {
    const t = await team()
    const n = (await t.messages('general')).length
    expect(n).toBeGreaterThan(0)
    const t2 = new Team(t.vault, () => NOW)
    const read = t.vault.read.bind(t.vault)
    t.vault.read = () => Promise.reject(new Error('busy'))
    expect(await t2.messages('general')).toEqual([])
    t.vault.read = read
    expect(await t2.messages('general')).toHaveLength(n)
  })

  it('a chat post leaves the task index alone, and re-reads only the day it changed', async () => {
    const t = await team()
    const tasks = t.tasks()
    const before = await t.messages('general')
    await t.post('general', 'Alex', 'Quick one')
    expect(t.tasks()).toBe(tasks)
    const after = await t.messages('general')
    expect(after.at(-1)?.body).toBe('Quick one')
    expect(after.slice(0, -1).map((m) => m.body)).toEqual(before.map((m) => m.body))
    await t.updateTask(tasks[0]!.path, { priority: 'Low' })
    expect(t.tasks()).not.toBe(tasks)
  })

  it('replies to an existing thread without its first message', async () => {
    const t = await team()
    const root = await t.post('general', 'Alex', 'Root')
    await t.post('general', 'Sam', 'First reply', { id: root.id, day: root.day })
    await t.post('general', 'Priya', 'Second reply', { id: root.id, day: null })
    expect((await t.thread('general', root.id)).map((m) => m.body)).toEqual(['First reply', 'Second reply'])
    expect(await t.vault.read(`Chat/general/Threads/${root.id}.md`)).toContain('reply-to')
  })

  it('a rename saves what is waiting in the editor first', async () => {
    const t = await team()
    const path = 'Docs/Engineering.md'
    t.onFlush(path, () => t.saveBody(path, 'Typed just now\n').then(() => {}))
    const to = await t.rename(path, 'Eng')
    expect(await t.vault.read(to)).toBe('Typed just now\n')
  })

  it('a rename stops when that save fails, so nothing moves out from under it', async () => {
    const t = await team()
    const path = 'Docs/Engineering.md'
    t.onFlush(path, () => Promise.reject(new Error('disk full')))
    await expect(t.rename(path, 'Eng')).rejects.toThrow('disk full')
    expect(t.vault.has(path)).toBe(true)
    expect(t.vault.has('Docs/Eng.md')).toBe(false)
  })

  it('posts and new tasks started together all land, with their own ids', async () => {
    const t = await team()
    await Promise.all(['a', 'b', 'c', 'd'].map((x) => t.post('general', 'Alex', `msg ${x}`)))
    expect(
      (await t.messages('general'))
        .slice(-4)
        .map((m) => m.body)
        .sort(),
    ).toEqual(['msg a', 'msg b', 'msg c', 'msg d'])
    const web = t.project('Projects/Website')!
    const made = await Promise.all(['One', 'Two', 'Three'].map((title) => t.createTask(web, { title })))
    expect(new Set(made.map((m) => m.id)).size).toBe(3)
  })
})

describe('search', () => {
  it('finds tasks by id first, exact before prefix, then notes by their text', async () => {
    const t = await team()
    expect(t.search('web-2')[0]!.title).toBe(t.tasks().find((x) => x.id === 'WEB-2')!.title)
    expect(t.search('  ')).toEqual([])
    const hits = t.search('launch')
    expect(hits.some((h) => h.path === 'Docs/Launch plan.md')).toBe(true)
    expect(hits.some((h) => h.path === 'Team.md')).toBe(false)
  })

  it('finds a project by its name or its folder', async () => {
    const t = await team()
    expect(t.projectNamed('Website')?.key).toBe('WEB')
    expect(t.projectNamed('Projects/Website')?.key).toBe('WEB')
    expect(t.projectNamed('Nope')).toBeNull()
  })
})

describe('onChange', () => {
  it('tells listeners after its own reads are fresh', async () => {
    const vault = await Vault.open(new MemoryFileSystem(starterWorkspace(NOW)), 'Test')
    const t = new Team(vault, () => NOW)
    const seen: number[] = []
    t.onChange(() => seen.push(t.tasks().length))
    const before = t.tasks().length
    await t.createTask(t.project('Projects/Website')!, { title: 'Fresh' })
    expect(seen.at(-1)).toBe(before + 1)
  })
})

describe('people', () => {
  it("a synced vault's people join Team.md's list, once each, and leave when sync does", async () => {
    const t = await team()
    const before = t.info().members
    t.setPeople(['Olive', 'alex'])
    expect(t.info().members).toEqual([...before, 'Olive'].toSorted((a, b) => a.localeCompare(b)))
    t.setPeople(null)
    expect(t.info().members).toEqual(before)
  })
})
