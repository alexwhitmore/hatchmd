import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import { agyMeta, agyPlace } from './agy.ts'
import { listSources, peekCwd, readSource, resumeCommand, roots } from './sources.ts'

const fixture = readFileSync(join(__dirname, '..', 'fixtures', 'agy-transcript.jsonl'), 'utf8')
const folder = (p: string) => new URL(`file://${p}`).href
/** The conversation id of a transcript path, whatever the separator */
const idOf = (p: string) => basename(dirname(dirname(dirname(p))))

function home() {
  const h = mkdtempSync(join(tmpdir(), 'hatch-agy-'))
  const root = join(h, '.gemini', 'antigravity-cli')
  for (const id of ['c1', 'c2', 'c3', 'c4']) {
    const logs = join(root, 'brain', id, '.system_generated', 'logs')
    mkdirSync(logs, { recursive: true })
    writeFileSync(join(logs, 'transcript_full.jsonl'), fixture)
    // The short copy is skipped when the full one is there
    writeFileSync(join(logs, 'transcript.jsonl'), fixture)
  }
  const db = new DatabaseSync(join(root, 'conversation_summaries.db'))
  // No preview column: Hatch doesn't need it
  db.exec('CREATE TABLE conversation_summaries (conversation_id TEXT, title TEXT, workspace_uris TEXT, parent_conversation_id TEXT, raw_summary BLOB)')
  const put = db.prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, NULL)')
  put.run('c1', '', JSON.stringify([folder('/Users/dev/cabin')]), '')
  put.run('c2', 'Research the porch', JSON.stringify([folder('/Users/dev/cabin')]), 'c1')
  put.run('c3', '', JSON.stringify([folder('/Users/dev/cabin'), folder('/Users/dev/work/x')]), '')
  put.run('c4', '', JSON.stringify([folder('/Users/dev/a'), folder('/Users/dev/b'), folder('/Users/dev/c')]), '')
  db.close()
  return { h, db: join(root, 'conversation_summaries.db') }
}

describe('Antigravity sessions on disk', () => {
  it('lists each conversation once, with its folder, title and parent from the summaries', async () => {
    const r = roots(home().h)
    const list = (await listSources(r)).filter((f) => f.tool === 'agy')
    expect(list.map((f) => idOf(f.path)).sort()).toEqual(['c1', 'c2', 'c3', 'c4'])
    expect(list.every((f) => basename(f.path) === 'transcript_full.jsonl')).toBe(true)
    const by = (id: string) => list.find((f) => idOf(f.path) === id)!
    expect(await peekCwd(by('c1'))).toEqual({ cwd: '/Users/dev/cabin', sub: false })
    expect(await peekCwd(by('c2'))).toEqual({ cwd: '/Users/dev/cabin', sub: true })
    const s1 = (await readSource(by('c1')))!
    expect(s1).toMatchObject({ id: 'agy:c1', cwd: '/Users/dev/cabin', title: 'Add a porch section to the cabin plan' })
    expect(await readSource(by('c2'))).toMatchObject({ id: 'agy:c2', title: 'Research the porch', parent: 'agy:c1' })
    expect(resumeCommand(s1)).toBe("cd '/Users/dev/cabin' && agy --resume c1")
  })

  it("leaves out a conversation across several folders, so one that isn't included is never read", async () => {
    const r = roots(home().h)
    const list = (await listSources(r)).filter((f) => f.tool === 'agy')
    const by = (id: string) => list.find((f) => idOf(f.path) === id)!
    for (const id of ['c3', 'c4']) {
      expect((await peekCwd(by(id))).cwd).toBeUndefined()
      expect((await readSource(by(id)))!.cwd).toBeUndefined()
    }
    expect(agyPlace(undefined)).toEqual({})
  })

  it('sees no Antigravity when only Gemini CLI uses ~/.gemini', () => {
    const h = mkdtempSync(join(tmpdir(), 'hatch-gemini-'))
    mkdirSync(join(h, '.gemini'))
    expect(roots(h).agy).toBeUndefined()
  })

  it('keeps what it read before when the summaries are locked or unreadable', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { db } = home()
    expect((await agyMeta(db)).get('c1')?.folders).toEqual(['/Users/dev/cabin'])
    // agy rewrites the file as something that isn't a database for a moment
    writeFileSync(db, 'not a database, longer than before so it counts as changed')
    expect((await agyMeta(db)).get('c1')?.folders).toEqual(['/Users/dev/cabin'])
    vi.advanceTimersByTime(6000)
    expect((await agyMeta(db)).get('c1')?.folders).toEqual(['/Users/dev/cabin'])
    vi.useRealTimers()
  })

  it('has no conversations when agy never ran', async () => {
    const r = roots(mkdtempSync(join(tmpdir(), 'hatch-agy-none-')))
    expect((await listSources(r)).filter((f) => f.tool === 'agy')).toEqual([])
  })
})
