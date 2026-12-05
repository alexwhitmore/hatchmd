import { describe, expect, it } from 'vitest'
import { followMoves, MemoryFileSystem, mergeMoveLogs, MOVE_LOG_FILE, type MoveRecord, moveWithLinks, parseMoveLog, serializeMoveLog, Vault } from './index.ts'

const rec = (at: number, from: string, to: string): MoveRecord => ({ at: new Date(Date.UTC(2026, 11, 2, 0, at)).toISOString(), from, to })

describe('following moves', () => {
  it('follows a rename, then every later move', () => {
    const log = [rec(1, 'Projects/Cabin.md', 'Projects/Lake cabin.md'), rec(2, 'Projects', 'Work/Projects')]
    expect(followMoves(log, 'Projects/Cabin.md')).toBe('Work/Projects/Lake cabin.md')
    expect(followMoves(log, 'Projects/Other.md')).toBe('Work/Projects/Other.md')
    expect(followMoves(log, 'Elsewhere.md')).toBeNull()
  })
  it('reads paths the way addresses write them, keeping the spelling of parts that did not move', () => {
    const log = [rec(1, 'Reading/Red Rising.md', 'Reading/Golden Son.md'), rec(2, 'Reading', 'Books')]
    expect(followMoves(log, 'reading/red-rising')).toBe('Books/Golden Son.md')
    expect(followMoves(log, 'Reading/Some-Note')).toBe('Books/Some-Note')
  })
  it('takes the newest note that had a name used twice', () => {
    const log = [rec(1, 'Cabin.md', 'Old cabin.md'), rec(2, 'Cabin.md', 'New cabin.md')]
    expect(followMoves(log, 'Cabin.md')).toBe('New cabin.md')
  })
  it('takes the newest note that had a name even when a folder move took it', () => {
    const log = [rec(1, 'Projects/Cabin.md', 'Projects/Old cabin.md'), rec(2, 'Projects/Lake.md', 'Projects/Cabin.md'), rec(3, 'Projects', 'Archive')]
    expect(followMoves(log, 'Projects/Cabin.md')).toBe('Archive/Cabin.md')
    // A folder that moved in after its own note left took no note there along
    const without = [rec(1, 'P/D.md', 'P/E.md'), rec(2, 'Q/D.md', 'Elsewhere.md'), rec(3, 'P', 'Q'), rec(4, 'Q', 'R')]
    expect(followMoves(without, 'Q/D.md')).toBe('Elsewhere.md')
  })
  it('never loops: moved away and back is where it started', () => {
    const log = [rec(1, 'A.md', 'B.md'), rec(2, 'B.md', 'A.md')]
    expect(followMoves(log, 'B.md')).toBe('A.md')
    expect(followMoves(log, 'A.md')).toBeNull()
  })
  it('with exists, tries an older start when the newest chain ends nowhere', () => {
    const log = [rec(1, 'P/x.md', 'R/x.md'), rec(2, 'P', 'Q')]
    expect(followMoves(log, 'P/x.md')).toBe('R/x.md')
    expect(followMoves(log, 'P/x.md', (p) => p === 'Q/x.md')).toBe('Q/x.md')
    expect(followMoves(log, 'P/x.md', () => false)).toBeNull()
  })
  it('stamps each move after the last one logged, so a slow clock or one millisecond keeps the order', async () => {
    const fs = new MemoryFileSystem({})
    await fs.writeText(MOVE_LOG_FILE, serializeMoveLog([rec(50, 'A.md', 'B.md')]))
    const v = await Vault.open(fs)
    const early = new Date(Date.UTC(2026, 11, 2, 0, 1))
    await v.moveLog.record(
      [
        ['B.md', 'C.md'],
        ['C.md', 'D.md'],
      ],
      early,
    )
    expect(v.moveLog.follow('A.md')).toBe('D.md')
    const merged = mergeMoveLogs(await fs.readText(MOVE_LOG_FILE), '')
    expect(parseMoveLog(merged).map((r) => r.from)).toEqual(['A.md', 'B.md', 'C.md'])
  })
  it('only matches whole parts', () => {
    expect(followMoves([rec(1, 'Pro', 'X')], 'Projects/Cabin.md')).toBeNull()
  })
})

describe('the log file', () => {
  it('skips lines it cannot read and sorts by date', () => {
    const text = `${JSON.stringify(rec(2, 'B.md', 'C.md'))}\nnot json\n{"at":"x","from":"../etc","to":"a"}\n${JSON.stringify(rec(1, 'A.md', 'B.md'))}\n`
    expect(parseMoveLog(text).map((r) => r.from)).toEqual(['A.md', 'B.md'])
  })
  it('merges two devices by keeping every line once, oldest first', () => {
    const base = serializeMoveLog([rec(1, 'A.md', 'B.md')])
    const ours = base + serializeMoveLog([rec(3, 'C.md', 'D.md')])
    const theirs = base + serializeMoveLog([rec(2, 'E.md', 'F.md')]) + '{"at":"2026-12-02T00:04:00.000Z","from":"G.md","to":"H.md","by":"newer"}\n'
    const merged = mergeMoveLogs(ours, theirs)
    expect(parseMoveLog(merged).map((r) => r.from)).toEqual(['A.md', 'E.md', 'C.md', 'G.md'])
    expect(merged).toContain('"by":"newer"')
    expect(mergeMoveLogs(merged, merged)).toBe(merged)
  })
})

describe('moving records where things went', () => {
  it('logs a rename and a folder move, and old paths follow them', async () => {
    const fs = new MemoryFileSystem({ 'Projects/Cabin.md': '# Cabin\n', 'Projects/Deck.md': 'See [[Cabin]]\n' })
    const v = await Vault.open(fs)
    await moveWithLinks(v, 'Projects/Cabin.md', 'Projects/Lake cabin.md')
    await moveWithLinks(v, 'Projects', 'Work')
    await v.moveLog.settled()
    const text = await fs.readText(MOVE_LOG_FILE)
    expect(text.trim().split('\n')).toHaveLength(2)
    expect(v.moveLog.follow('Projects/Cabin.md')).toBe('Work/Lake cabin.md')
    expect(v.moveLog.follow('Projects/Deck.md')).toBe('Work/Deck.md')
    // Another copy of the vault reads the same log
    const again = await Vault.open(fs)
    await again.moveLog.ready()
    expect(again.moveLog.follow('projects/cabin')).toBe('Work/Lake cabin.md')
  })
  it('never writes over a log it cannot read', async () => {
    const fs = new MemoryFileSystem({ 'A.md': 'a' })
    await fs.writeText(MOVE_LOG_FILE, 'kept\n')
    const read = fs.readText.bind(fs)
    fs.readText = (p: string) => (p === MOVE_LOG_FILE ? Promise.reject(new Error('locked')) : read(p))
    const v = await Vault.open(fs)
    await moveWithLinks(v, 'A.md', 'B.md')
    await v.moveLog.settled()
    fs.readText = read
    expect(await fs.readText(MOVE_LOG_FILE)).toBe('kept\n')
  })
})
