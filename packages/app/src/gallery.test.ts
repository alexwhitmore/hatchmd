import { parseBase, runView, vaultFiles, views, viewTemplate } from '@hatch/bases'
import { claims, parseBlock } from '@hatch/blocks'
import { MemoryFileSystem, Vault } from '@hatch/vault'
import { describe, expect, it } from 'vitest'
import { addsList, GALLERY, plan } from './gallery.ts'
import { fillTemplate, splitTemplate } from './templates.ts'

describe('template gallery', () => {
  it('every item adds working files', async () => {
    for (const item of GALLERY) {
      const v = await Vault.open(new MemoryFileSystem({ '.obsidian/templates.json': '{"folder":"Meta/Templates"}' }))
      const { files, open } = await plan(v, item)
      expect(
        files.map(([p]) => p),
        item.id,
      ).toContain(open)
      for (const [p, text] of files) await v.write(p, text)
      await v.syncFromDisk()
      const paths = files.map(([f]) => f)
      for (const [p, text] of files.filter(([f]) => f.startsWith('Meta/Templates/'))) {
        const filled = fillTemplate(text, { title: 'X', now: new Date(2026, 10, 28) })
        expect(filled, p).not.toMatch(/\{\{/)
        expect(splitTemplate(filled).frontmatter ?? '---\n---\n', p).toMatch(/^---\n[\s\S]*---\n$/)
      }
      const ctx = { files: vaultFiles(v), self: null, resolve: () => null, backlinks: () => [], now: new Date(2026, 10, 28).getTime() }
      for (const [p, text] of files.filter(([f]) => f.endsWith('.base'))) {
        expect(text, p).not.toMatch(/\{\{/)
        const doc = parseBase(text)
        const templates = views(doc).flatMap((_, i) => viewTemplate(doc, i) || [])
        for (const t of templates) expect(paths, `${p} template`).toContain(t)
        views(doc).forEach((_, i) => {
          const r = runView(doc, i, ctx)
          expect(r.errors, `${item.id} view ${i}`).toEqual([])
          expect(r.rows.length, `${item.id} view ${i} shows its notes`).toBeGreaterThan(0)
          expect(
            r.rows.every((row) => row.file.ext === 'md'),
            `${item.id} shows only notes`,
          ).toBe(true)
        })
      }
      for (const [p, text] of files) {
        const blocks = [...text.matchAll(/```(\w+)\n([\s\S]*?)```/g)].filter((m) => claims(m[1]!, m[2]!))
        for (const m of blocks) expect(parseBlock(m[1]!, m[2]!).diagnostics, `${p} ${m[1]}`).toEqual([])
      }
    }
  })

  it('never writes over a file, and gives collections their own folder', async () => {
    const v = await Vault.open(new MemoryFileSystem({ 'Templates/Meeting.md': 'mine', 'Project board/x.md': 'x' }))
    const meeting = await plan(
      v,
      GALLERY.find((g) => g.id === 'meeting')!,
    )
    expect(meeting.files.map(([p]) => p)).toEqual(['Templates/Meeting 2.md'])
    const projects = await plan(
      v,
      GALLERY.find((g) => g.id === 'projects')!,
    )
    expect(projects.open).toBe('Project board 2/Projects.base')
    expect(projects.files.find(([p]) => p.endsWith('.base'))![1]).toContain('file.inFolder("Project board 2")')
    const goals = await plan(
      v,
      GALLERY.find((g) => g.id === 'goals')!,
    )
    expect(goals.open).toBe('Goals.md')
  })
  it('setups link up: every link finds its note, and collections inside notes show their notes', async () => {
    for (const item of GALLERY.filter((g) => g.kind === 'Setup')) {
      // A vault that already has a folder with the setup's name, so it lands in "<name> 2"
      const v = await Vault.open(new MemoryFileSystem({ [`${item.title}/old.md`]: 'x' }))
      const { files } = await plan(v, item)
      for (const [p, text] of files) await v.write(p, text)
      await v.syncFromDisk()
      const all = vaultFiles(v)
      const notes = files.filter(([p]) => p.endsWith('.md') && !p.startsWith('Templates/'))
      for (const [p, text] of notes) {
        expect(text, p).not.toMatch(/\{\{/)
        for (const m of text.matchAll(/!?\[\[([^\]|#]+)/g)) expect(v.resolveLink(m[1]!, p), `${item.id}: ${p} links to ${m[1]}`).toBeTruthy()
        const self = all.find((f) => f.path === p)!
        const ctx = { files: all, self, resolve: (t: string, from: string) => v.resolveLink(t, from), backlinks: () => [], now: new Date(2026, 11, 6).getTime() }
        for (const m of text.matchAll(/```base\n([\s\S]*?)```/g)) {
          expect(m[1]!.match(/^\w+:/gm), `${p} has each key once`).toEqual([...new Set(m[1]!.match(/^\w+:/gm))])
          const doc = parseBase(m[1]!)
          const r = runView(doc, 0, ctx)
          expect(r.errors, `${item.id}: ${p}`).toEqual([])
          // A someday goal has no sessions yet. The rest show their notes
          expect(r.rows.length > 0 || /Learn to cook/.test(p), `${item.id}: ${p} shows notes`).toBe(true)
        }
      }
      expect(addsList(item).length, item.id).toBeLessThan(14)
    }
  })

  it('dates examples around the day they are added, and adds up what links to a note', async () => {
    const now = new Date(2026, 11, 8)
    const v = await Vault.open(new MemoryFileSystem({}))
    const habits = await plan(
      v,
      GALLERY.find((g) => g.id === 'habits')!,
      now,
    )
    expect(habits.files.map(([p]) => p)).toContain('Habit tracker/Days/2026-12-08.md')
    expect(habits.files.find(([p]) => p.endsWith('2026-11-25.md'))![1]).toContain('# Wednesday, November 25')
    const budget = await plan(
      v,
      GALLERY.find((g) => g.id === 'budget')!,
      now,
    )
    for (const [p, text] of budget.files) await v.write(p, text)
    await v.syncFromDisk()
    const all = vaultFiles(v)
    const ctx = { files: all, self: null, resolve: (t: string, from: string) => v.resolveLink(t, from), backlinks: (p: string) => v.backlinks(p).map((b) => b.note.path), now: now.getTime() }
    const doc = parseBase(budget.files.find(([p]) => p.endsWith('Monthly plan.base'))![1])
    const groceries = runView(doc, 0, ctx).rows.find((r) => r.file.basename === 'Groceries')!
    expect([groceries.get('formula.spent'), groceries.get('formula.left')]).toEqual([217.45, 282.55])
    // Next month starts from nothing
    const later = runView(doc, 0, { ...ctx, now: new Date(2027, 0, 3).getTime() }).rows.find((r) => r.file.basename === 'Groceries')!
    expect(later.get('formula.spent')).toBe(0)
  })

  it('habit streaks count back from today, and ask not to miss twice', async () => {
    const now = new Date(2026, 11, 12)
    const v = await Vault.open(new MemoryFileSystem({}))
    const { files } = await plan(
      v,
      GALLERY.find((g) => g.id === 'habit-system')!,
      now,
    )
    for (const [p, text] of files) await v.write(p, text)
    await v.syncFromDisk()
    const ctx = { files: vaultFiles(v), self: null, resolve: (t: string, from: string) => v.resolveLink(t, from), backlinks: (p: string) => v.backlinks(p).map((b) => b.note.path), now: now.getTime() }
    const doc = parseBase(files.find(([p]) => p.endsWith('My habits.base'))![1])
    const rows = Object.fromEntries(runView(doc, 0, ctx).rows.map((r) => [r.file.basename, ['status', 'streak', 'best'].map((k) => r.get(`formula.${k}`))]))
    expect(rows).toEqual({
      Walk: ['Done today', 6, 7],
      Read: ['Not yet today', 9, 9],
      Write: ["Don't miss twice", 0, 8],
      Stretch: ['Done today', 4, 4],
    })
    // Three days on with nothing ticked, the streaks are gone
    const later = runView(doc, 0, { ...ctx, now: new Date(2026, 11, 15).getTime() }).rows.map((r) => [r.get('formula.status'), r.get('formula.streak')])
    expect(later).toContainEqual(['Missed 2 days', 0])
    // Done adds up every ticked box, so a habit added later counts too
    const checkins = parseBase(files.find(([p]) => p.endsWith('Check-ins.base'))![1])
    expect(
      runView(checkins, 0, ctx)
        .rows.map((r) => r.get('formula.done'))
        .slice(0, 3),
    ).toEqual([2, 3, 4])
  })
})
