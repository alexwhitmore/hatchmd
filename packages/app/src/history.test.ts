import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MemoryFileSystem, Vault } from '@hatch/vault'
import { DiffView, diffIsEmpty, noteDiff } from './components/DiffView.tsx'
import { changeSummary, type HistoryLimits, isLargeChange, MemoryVersionStore, relativeTime, sizeChange, VersionHistory } from './history.ts'
import { DeviceVersionStore } from './historyDb.ts'
import { NoteSync } from './noteSync.ts'

const MIN = 60_000
const DAY = 86_400_000

function setup(limits: Partial<HistoryLimits> = {}) {
  const store = new MemoryVersionStore()
  const clock = { now: 1_000_000_000_000, scope: 'vault-a' }
  const h = new VersionHistory(
    store,
    () => clock.scope,
    limits,
    () => clock.now,
  )
  /** Save and let the recording run, the way the timer would */
  const save = async (path: string, text: string, prev?: string) => {
    h.saved(path, text, prev)
    await h.flush()
  }
  const texts = async (path: string) => Promise.all((await h.list(path)).map((v) => h.text(v.id)))
  return { store, clock, h, save, texts }
}

describe('recording versions', () => {
  it('forgets every version of a note deleted for good, and what was waiting for it', async () => {
    const { save, texts, h, clock } = setup()
    await save('a.md', 'one two three', 'one')
    await save('b.md', 'other note', '')
    h.saved('a.md', 'still typing')
    await h.forget('a.md')
    await h.flush()
    expect(await texts('a.md')).toEqual([])
    expect(await texts('b.md')).toEqual(['other note'])
    // Only this vault's copy
    clock.scope = 'vault-b'
    await save('a.md', 'b side', '')
    clock.scope = 'vault-a'
    await h.forget('a.md')
    clock.scope = 'vault-b'
    expect(await texts('a.md')).toEqual(['b side'])
  })

  it('keeps how the note was before the first save', async () => {
    const { save, texts } = setup()
    await save('a.md', 'hello there', 'hello')
    expect(await texts('a.md')).toEqual(['hello'])
  })

  it('a new note starts from its first text', async () => {
    const { save, texts } = setup()
    await save('a.md', 'first words', '')
    expect(await texts('a.md')).toEqual(['first words'])
  })

  it('typing does not make a version on every save', async () => {
    const { save, texts, clock } = setup()
    await save('a.md', 'one', '')
    for (let i = 0; i < 50; i++) {
      clock.now += 2000
      await save('a.md', `one ${'x'.repeat(i)}`)
    }
    expect((await texts('a.md')).length).toBe(1)
  })

  it('keeps a new version once the newest is five minutes old', async () => {
    const { save, texts, clock } = setup()
    await save('a.md', 'one', '')
    clock.now += 4 * MIN
    await save('a.md', 'one two')
    expect(await texts('a.md')).toEqual(['one'])
    clock.now += MIN
    await save('a.md', 'one two three')
    expect(await texts('a.md')).toEqual(['one two three', 'one'])
  })

  it('does not keep the same text twice', async () => {
    const { save, texts, clock } = setup()
    await save('a.md', 'one', '')
    clock.now += 10 * MIN
    await save('a.md', 'one')
    expect((await texts('a.md')).length).toBe(1)
  })

  it('keeps a large change right away', async () => {
    const { save, texts, clock } = setup()
    const start = 'a'.repeat(1000)
    await save('a.md', start, '')
    clock.now += 1000
    await save('a.md', start + 'b'.repeat(100))
    expect((await texts('a.md')).length).toBe(1)
    clock.now += 1000
    const pasted = start + 'b'.repeat(400)
    await save('a.md', pasted)
    expect(await texts('a.md')).toEqual([pasted, start])
    clock.now += 1000
    await save('a.md', pasted + 'c'.repeat(3000))
    expect((await texts('a.md')).length).toBe(3)
  })

  it('a large first change keeps both sides', async () => {
    const { save, texts } = setup()
    await save('a.md', '', 'x'.repeat(5000))
    // Emptied notes are not kept, the text before is
    expect(await texts('a.md')).toEqual(['x'.repeat(5000)])
    await save('b.md', 'y'.repeat(5000), 'short')
    expect(await texts('b.md')).toEqual(['y'.repeat(5000), 'short'])
  })

  it('small notes are not "large changes" on every word', () => {
    expect(isLargeChange(10, 30)).toBe(false)
    expect(isLargeChange(1000, 1150)).toBe(false)
    expect(isLargeChange(1000, 1300)).toBe(true)
    expect(isLargeChange(1000, 600)).toBe(true)
    expect(isLargeChange(100_000, 102_100)).toBe(true)
    expect(isLargeChange(100_000, 101_000)).toBe(false)
  })

  it('several saves before the timer runs count as one', async () => {
    const { h, texts } = setup()
    h.saved('a.md', 'ab', 'a')
    h.saved('a.md', 'abc')
    h.saved('a.md', 'abcd')
    await h.flush()
    expect(await texts('a.md')).toEqual(['a'])
  })

  it('a snapshot is always kept, unless nothing changed', async () => {
    const { h, save, texts, clock } = setup()
    await save('a.md', 'one', '')
    clock.now += 1000
    await h.snapshot('a.md', 'one two')
    await h.snapshot('a.md', 'one two')
    await h.snapshot('a.md', '')
    expect(await texts('a.md')).toEqual(['one two', 'one'])
  })

  it('a snapshot comes after saves that were still waiting', async () => {
    const { h, texts, clock } = setup()
    h.saved('a.md', 'draft', 'before')
    clock.now += 10
    await h.snapshot('a.md', 'draft, then more')
    expect(await texts('a.md')).toEqual(['draft, then more', 'before'])
  })

  it('only notes are recorded', async () => {
    const { h, save, store } = setup()
    await save('board.canvas', '{}', '')
    await h.snapshot('table.base', 'x')
    expect(await store.all()).toEqual([])
  })

  it('records nothing while turned off', async () => {
    const { h, save, store } = setup()
    h.enabled = false
    await save('a.md', 'one', '')
    await h.snapshot('a.md', 'two')
    expect(await store.all()).toEqual([])
  })

  it('vaults do not see each other', async () => {
    const { h, save, clock } = setup()
    await save('a.md', 'in a', '')
    clock.scope = 'vault-b'
    expect(await h.list('a.md')).toEqual([])
    await save('a.md', 'in b', '')
    expect((await h.list('a.md')).length).toBe(1)
  })

  it('tells listeners when versions change', async () => {
    const { h, save } = setup()
    let calls = 0
    const off = h.subscribe(() => calls++)
    await save('a.md', 'one', '')
    expect(calls).toBe(1)
    expect(h.getRevision()).toBe(1)
    off()
    await h.snapshot('a.md', 'two')
    expect(calls).toBe(1)
  })
})

describe('limits', () => {
  it('keeps at most the newest versions of a note', async () => {
    const { h, texts, clock } = setup({ perNote: 5 })
    for (let i = 0; i < 12; i++) {
      clock.now += MIN
      await h.snapshot('a.md', `v${i}`)
    }
    expect(await texts('a.md')).toEqual(['v11', 'v10', 'v9', 'v8', 'v7'])
  })

  it('the default is 100 for a note', async () => {
    const { h, clock } = setup()
    for (let i = 0; i < 130; i++) {
      clock.now += MIN
      await h.snapshot('a.md', `v${i}`)
    }
    expect((await h.list('a.md')).length).toBe(100)
  })

  it('drops versions older than 60 days', async () => {
    const { h, texts, clock } = setup()
    await h.snapshot('a.md', 'ancient')
    clock.now += 59 * DAY
    await h.snapshot('a.md', 'old')
    expect(await texts('a.md')).toEqual(['old', 'ancient'])
    clock.now += 2 * DAY
    await h.snapshot('a.md', 'new')
    expect(await texts('a.md')).toEqual(['new', 'old'])
  })

  it('clears old versions of other notes once per session', async () => {
    const { store, clock } = setup()
    await store.add({ scope: 'vault-a', path: 'other.md', at: clock.now - 61 * DAY, size: 3 }, 'old')
    await store.add({ scope: 'vault-a', path: 'other.md', at: clock.now - DAY, size: 4 }, 'kept')
    const h = new VersionHistory(
      store,
      () => 'vault-a',
      {},
      () => clock.now,
    )
    await h.snapshot('a.md', 'now')
    expect((await store.all()).map((v) => v.path).sort()).toEqual(['a.md', 'other.md'])
  })

  it('over the storage cap, the oldest go first across notes', async () => {
    const { h, texts, clock } = setup({ maxTotal: 250 })
    await h.snapshot('a.md', 'a'.repeat(100))
    clock.now += MIN
    await h.snapshot('b.md', 'b'.repeat(100))
    clock.now += MIN
    await h.snapshot('c.md', 'c'.repeat(100))
    expect(await texts('a.md')).toEqual([])
    expect((await texts('b.md')).length).toBe(1)
    expect((await texts('c.md')).length).toBe(1)
    // The recorder still knows what is newest after trimming
    clock.now += MIN
    await h.snapshot('a.md', 'a'.repeat(100))
    expect((await texts('a.md')).length).toBe(1)
    expect(await texts('b.md')).toEqual([])
  })
})

describe('renames and deleted notes', () => {
  it('versions follow a renamed note', async () => {
    const { h, save, texts, clock } = setup()
    await save('a.md', 'one', '')
    clock.now += 10 * MIN
    await save('a.md', 'one two')
    await h.renamed('a.md', 'Folder/b.md')
    expect(await texts('a.md')).toEqual([])
    expect(await texts('Folder/b.md')).toEqual(['one two', 'one'])
    // And the timing rules carry on from the newest version
    clock.now += MIN
    await save('Folder/b.md', 'one two three')
    expect((await texts('Folder/b.md')).length).toBe(2)
    clock.now += 5 * MIN
    await save('Folder/b.md', 'one two three four')
    expect((await texts('Folder/b.md')).length).toBe(3)
  })

  it('a save waiting when the note is renamed lands on the new name', async () => {
    const { h, texts } = setup()
    h.saved('a.md', 'after', 'before')
    await h.renamed('a.md', 'b.md')
    await h.flush()
    expect(await texts('a.md')).toEqual([])
    expect(await texts('b.md')).toEqual(['before'])
  })

  it('lists the newest version of each note, for finding deleted ones', async () => {
    const { h, clock } = setup()
    await h.snapshot('a.md', 'a1')
    clock.now += MIN
    await h.snapshot('b.md', 'b1')
    clock.now += MIN
    await h.snapshot('a.md', 'a2')
    const notes = await h.notes()
    expect(notes.map((v) => v.path)).toEqual(['a.md', 'b.md'])
    expect(await h.text(notes[0]!.id)).toBe('a2')
  })

  it('a store that fails never throws into the app', async () => {
    const broken = new MemoryVersionStore()
    broken.list = async () => {
      throw new Error('IndexedDB is gone')
    }
    const h = new VersionHistory(broken, () => 's')
    h.saved('a.md', 'x', '')
    await h.flush()
    await h.snapshot('a.md', 'y')
    await h.renamed('a.md', 'b.md')
    expect(await h.list('a.md')).toEqual([])
  })
})

describe('NoteSync tells the history', () => {
  function fakeEditor(onChange: () => void) {
    let text = ''
    return {
      getMarkdown: () => text,
      setMarkdown(md: string, opts?: { keepHistory?: boolean }) {
        text = md
        if (opts?.keepHistory) onChange()
      },
      type(more: string) {
        text += more
        onChange()
      },
      view: { dom: { setAttribute() {} }, state: { selection: { from: 0 } } },
    }
  }

  it('reports each save with the text before it, and a throwing listener cannot fail the save', async () => {
    const fs = new MemoryFileSystem({ 'a.md': 'start' })
    const vault = await Vault.open(fs)
    const saved: [string, string, string][] = []
    const ed = fakeEditor(() => sync.changed())
    const states: string[] = []
    const sync: NoteSync = new NoteSync(vault, () => ed as never, {
      onState: (s) => states.push(s),
      onConflict() {},
      onExternalReload() {},
      onSaved: (p, t, prev) => {
        saved.push([p, t, prev])
        throw new Error('history broke')
      },
    })
    await sync.load('a.md', ed as never)
    ed.type(' more')
    await sync.flush()
    ed.type(' text')
    await sync.flush()
    expect(saved).toEqual([
      ['a.md', 'start more', 'start'],
      ['a.md', 'start more text', 'start more'],
    ])
    expect(await vault.read('a.md')).toBe('start more text')
    expect(states.at(-1)).toBe('saved')
    // A rewrite from inside the app (a restore, a property change) is reported too
    sync.applyExternal('a.md', 'restored')
    expect(saved.at(-1)).toEqual(['a.md', 'restored', 'start more text'])
  })
})

describe('labels', () => {
  it('says how the size changed', () => {
    expect(sizeChange(1320, 1200)).toBe('+120 characters')
    expect(sizeChange(99, 100)).toBe('−1 character')
    expect(sizeChange(100, 100)).toBe('Same length')
    expect(sizeChange(12, null)).toBe('12 characters')
  })
  it('says how long ago', () => {
    const now = 1_700_000_000_000
    expect(relativeTime(now - 5000, now)).toBe('Just now')
    expect(relativeTime(now - 5 * MIN, now)).toBe('5 min ago')
    expect(relativeTime(now - 3 * 60 * MIN, now)).toBe('3 h ago')
  })
})

describe('DiffView', () => {
  const html = (then: string, now: string) => renderToStaticMarkup(createElement(DiffView, { diff: noteDiff(then, now), label: 'Changes' }))

  it('marks added and removed lines', () => {
    const out = html('one\ntwo\nthree', 'one\nthree\nfour')
    // The label is on an element with a role, or screen readers ignore it
    expect(out).toMatch(/<pre class="h-diff" role="group" aria-label="Changes" tabindex="0">/)
    expect(out).toMatch(/class="h-diff-del">.*Removed: <\/span>two/)
    expect(out).toMatch(/class="h-diff-add">.*Added: <\/span>four/)
  })

  it('marks only the words that changed inside one line', () => {
    const out = html('the quick brown fox', 'the quick red fox')
    expect(out).toContain('<mark class="h-diff-word">brown</mark>')
    expect(out).toContain('<mark class="h-diff-word">red</mark>')
    expect(out).not.toContain('<mark class="h-diff-word">the')
  })

  it('folds long unchanged runs', () => {
    const lines = Array.from({ length: 30 }, (_, i) => `line ${i}`)
    const out = html(lines.join('\n'), [...lines, 'new'].join('\n'))
    expect(out).toMatch(/class="h-diff-fold">\d+ unchanged lines/)
  })

  it('knows when nothing changed', () => {
    expect(diffIsEmpty(noteDiff('same\ntext', 'same\ntext'))).toBe(true)
    expect(diffIsEmpty(noteDiff('same', 'other'))).toBe(false)
  })
})

describe('the store the app uses', () => {
  it('keeps versions in memory, and says so, when IndexedDB cannot be opened', async () => {
    // No IndexedDB here, like a browser with storage turned off
    expect(typeof indexedDB).toBe('undefined')
    const store = new DeviceVersionStore()
    const history = new VersionHistory(store, () => 'vault', { delay: 0 })
    expect(history.temporary).toBe(false)
    let told = 0
    history.subscribe(() => told++)
    expect(await history.list('A.md')).toEqual([])
    expect(history.temporary).toBe(true)
    expect(told).toBe(1)
    await history.snapshot('A.md', 'kept for now')
    const [v] = await history.list('A.md')
    expect(await history.text(v!.id)).toBe('kept for now')
  })

  it('is not temporary with a store that works', async () => {
    const history = new VersionHistory(new MemoryVersionStore(), () => 'vault')
    await history.snapshot('A.md', 'text')
    expect(history.temporary).toBe(false)
  })
})

describe('changeSummary', () => {
  it('names what was added, removed or changed, in whole words', () => {
    expect(changeSummary('# Plan\n\nRan tests.\n', '# Plan\n\nRan tests. Found the real drivers.\n')).toBe('Added "Found the real drivers."')
    expect(changeSummary('A long old plan here.', 'A here.')).toBe('Removed "long old plan"')
    expect(changeSummary('Budget is 1200 now', 'Budget is 1500 now')).toBe('Changed "1500"')
    expect(changeSummary('cabin', 'cabins')).toBe('Changed "cabins"')
  })
  it('leaves out marks and spaces, and keeps it short', () => {
    expect(changeSummary('a\n', 'a\n\n## ')).toBeNull()
    expect(changeSummary('', 'one two three four five six seven eight')).toBe('Added "one two three four five six"')
  })
})

describe('labelled versions', () => {
  it('a snapshot can say what made it', async () => {
    const { h } = setup()
    await h.snapshot('a.md', 'before')
    await h.snapshot('a.md', 'after the change', 'AI edit')
    expect((await h.list('a.md')).map((v) => v.label)).toEqual(['AI edit', undefined])
  })

  it('the label lands on a version an ordinary save already kept, without keeping it twice', async () => {
    const { h, save, texts } = setup()
    await save('a.md', 'x'.repeat(5000), 'short')
    expect(await texts('a.md')).toEqual(['x'.repeat(5000), 'short'])
    await h.snapshot('a.md', 'x'.repeat(5000), 'AI edit')
    expect((await h.list('a.md')).map((v) => v.label)).toEqual(['AI edit', undefined])
    expect(await texts('a.md')).toEqual(['x'.repeat(5000), 'short'])
  })
})
