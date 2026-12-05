import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { listSources, peekCwd, readSource, resumeCommand } from './node/sources.ts'

/** An OpenCode database with the tables Hatch reads, plus one it must never read */
function world() {
  const dir = mkdtempSync(join(tmpdir(), 'hatch-opencode-'))
  const path = join(dir, 'opencode.db')
  const db = new DatabaseSync(path)
  db.exec(`
    CREATE TABLE session (id TEXT PRIMARY KEY, project_id TEXT, parent_id TEXT, directory TEXT, title TEXT, version TEXT, time_created INTEGER, time_updated INTEGER);
    CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT);
    CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT);
    CREATE TABLE credential (id TEXT, value TEXT);
  `)
  const t = 1_767_000_000_000
  db.prepare('INSERT INTO session VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run('ses_a', 'p', null, '/dev/shop', 'Fix the login limiter', '1.0.220', t, t + 60_000)
  db.prepare('INSERT INTO session VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run('ses_b', 'p', 'ses_a', '/dev/shop', 'Subagent', '1.0.220', t, t + 1000)
  const msg = (id: string, at: number, data: object) => db.prepare('INSERT INTO message VALUES (?, ?, ?, ?, ?)').run(id, 'ses_a', at, at, JSON.stringify(data))
  const part = (id: string, m: string, data: object) => db.prepare('INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)').run(id, m, 'ses_a', t, t, JSON.stringify(data))
  msg('msg_1', t, { role: 'user', time: { created: t } })
  part('prt_1', 'msg_1', { type: 'text', text: 'Use pnpm, not npm. Add a limit of 5 tries a minute' })
  msg('msg_2', t + 1000, {
    role: 'assistant',
    modelID: 'big-model',
    time: { created: t + 1000, completed: t + 50_000 },
    tokens: { input: 100, output: 40, reasoning: 10, cache: { read: 900, write: 0 } },
  })
  part('prt_2', 'msg_2', { type: 'step-start' })
  part('prt_3', 'msg_2', {
    type: 'tool',
    tool: 'bash',
    callID: 'c1',
    state: { status: 'completed', input: { command: 'pnpm test', description: 'Run tests' }, output: 'ok', title: 'Run tests', time: { start: t + 2000, end: t + 9000 } },
  })
  part('prt_4', 'msg_2', {
    type: 'tool',
    tool: 'edit',
    callID: 'c2',
    state: {
      status: 'completed',
      input: { filePath: '/dev/shop/api/login.ts', oldString: 'a', newString: 'b' },
      metadata: { diff: '--- a\n+++ b\n-a\n+b\n+c' },
      time: { start: t + 10_000, end: t + 11_000 },
    },
  })
  part('prt_5', 'msg_2', {
    type: 'tool',
    tool: 'bash',
    callID: 'c3',
    state: { status: 'error', input: { command: 'npm i' }, error: 'npm: command not found', time: { start: t + 12_000, end: t + 13_000 } },
  })
  part('prt_6', 'msg_2', { type: 'text', text: 'Added the limit. Tests pass. sk-ant-api03-' + 'x'.repeat(90) })
  part('prt_7', 'msg_2', { type: 'text', text: 'Summary written by OpenCode', synthetic: true })
  part('prt_8', 'msg_2', { type: 'step-finish', reason: 'stop' })
  db.prepare('INSERT INTO credential VALUES (?, ?)').run('c', 'secret')
  db.close()
  return { dir, path, t }
}

describe('OpenCode', () => {
  it('lists each session in its database, and reads one into the shared shape', async () => {
    const w = world()
    const files = (await listSources({ claude: [], codex: join(w.dir, 'none'), grok: join(w.dir, 'none'), opencode: w.path })).filter((f) => f.tool === 'opencode')
    expect(files.map((f) => f.path).toSorted()).toEqual([`${w.path}#ses_a`, `${w.path}#ses_b`])
    const a = files.find((f) => f.path.endsWith('#ses_a'))!
    expect(a.mtime).toBe(w.t + 60_000)
    expect(await peekCwd(a)).toEqual({ cwd: '/dev/shop', sub: false })
    expect((await peekCwd(files.find((f) => f.path.endsWith('#ses_b'))!)).sub).toBe(true)
    const s = (await readSource(a))!
    expect(s.id).toBe('opencode:ses_a')
    expect(s.title).toBe('Fix the login limiter')
    expect(s.cwd).toBe('/dev/shop')
    expect(s.model).toBe('big-model')
    expect(s.turns.filter((x) => x.kind === 'user').map((x) => x.text)).toEqual(['Use pnpm, not npm. Add a limit of 5 tries a minute'])
    const agent = s.turns.filter((x) => x.kind === 'agent').map((x) => x.text)
    expect(agent).toHaveLength(1)
    expect(agent[0]).toMatch(/^Added the limit\. Tests pass\./)
    expect(agent[0]).not.toContain('x'.repeat(40))
    expect(s.commands).toEqual(['pnpm test', 'npm i'])
    expect(s.files).toEqual([{ path: '/dev/shop/api/login.ts', added: 2, removed: 1 }])
    expect(s.usage).toMatchObject({ input: 1000, output: 50, cached: 900 })
    const failed = s.turns.find((x) => x.kind === 'step' && x.command === 'npm i')
    expect(failed).toMatchObject({ status: 'error', error: 'npm: command not found' })
    expect(resumeCommand(s)).toBe("cd '/dev/shop' && opencode --session ses_a")
  })

  it('counts a turn still streaming as recent, and leaves out ids that could pass as options', async () => {
    const w = world()
    const db = new DatabaseSync(w.path)
    db.prepare('UPDATE part SET time_updated = ? WHERE id = ?').run(w.t + 90_000, 'prt_8')
    db.prepare('INSERT INTO session VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run('-x', 'p', null, '/dev/shop', 'Odd', '1.0.220', w.t, w.t)
    db.close()
    const files = (await listSources({ claude: [], codex: join(w.dir, 'none'), grok: join(w.dir, 'none'), opencode: w.path })).filter((f) => f.tool === 'opencode')
    expect(files.map((f) => f.path).toSorted()).toEqual([`${w.path}#ses_a`, `${w.path}#ses_b`])
    expect(files.find((f) => f.path.endsWith('#ses_a'))!.mtime).toBe(w.t + 90_000)
  })

  it('has no sessions when there is no database', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hatch-opencode-none-'))
    expect((await listSources({ claude: [], codex: dir, grok: dir, opencode: join(dir, 'opencode.db') })).length).toBe(0)
  })
})
