import { mkdtemp, mkdir, readFile, readdir, writeFile, appendFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SessionLibrary, type Sealer } from './index.ts'
import { claudeDirs, resumeCommand, roots } from './sources.ts'

const fixtures = join(__dirname, '..', 'fixtures')
/** Stands in for the keychain: reversible, so the test can see the file isn't plain text */
const sealer: Sealer = { seal: async (b) => Buffer.from(b.toString('base64')), open: async (b) => Buffer.from(b.toString(), 'base64') }

async function home() {
  const h = await mkdtemp(join(tmpdir(), 'hatch-sessions-'))
  const claude = join(h, '.claude/projects/-Users-dev-cabin')
  await mkdir(claude, { recursive: true })
  await writeFile(join(claude, '0b6f4c1e-claude-fixture.jsonl'), await readFile(join(fixtures, 'claude.jsonl')))
  const codex = join(h, '.codex/sessions/2026/11/30')
  await mkdir(codex, { recursive: true })
  await writeFile(join(codex, 'rollout-2026-11-30T11-00-00-019a2b3c-4d5e-7f60-8a9b-codexfixture1.jsonl'), await readFile(join(fixtures, 'codex.jsonl')))
  const grok = join(h, '.grok/sessions', encodeURIComponent('/Users/dev/cabin'), '5f1c2d3e-grok-fixture')
  await mkdir(grok, { recursive: true })
  await writeFile(join(grok, 'updates.jsonl'), await readFile(join(fixtures, 'grok-updates.jsonl')))
  await writeFile(join(grok, 'summary.json'), await readFile(join(fixtures, 'grok-summary.json')))
  return h
}

const now = () => Date.parse('2026-12-01T09:00:00Z')

describe('session library', () => {
  it('reads nothing from a folder until the person includes it, then keeps it encrypted', async () => {
    const h = await home()
    const dir = join(h, 'data')
    const lib = new SessionLibrary({ roots: roots(h), dir, sealer, now })
    await lib.start()
    expect(lib.count).toBe(0)
    expect(lib.newFolders()).toEqual([{ folder: '/Users/dev/cabin', sessions: 3 }])

    await lib.saveSettings({ folders: { '/Users/dev': 'include' } })
    expect(
      lib
        .list()
        .map((s) => s.tool)
        .sort(),
    ).toEqual(['claude', 'codex', 'grok'])
    expect(lib.newFolders()).toEqual([])
    const stored = await readdir(join(dir, 's'))
    expect(stored).toHaveLength(3)
    const raw = await readFile(join(dir, 's', stored[0]!))
    expect(raw.toString('latin1')).not.toMatch(/porch|budget|shed/i)

    // A second start reads the copy back
    const again = new SessionLibrary({ roots: roots(h), dir, sealer, now })
    await again.start()
    expect(again.count).toBe(3)
    expect((await again.get('claude:0b6f4c1e-claude-fixture'))?.title).toBe('Porch section for the cabin plan')
    expect(again.list({ query: 'porch' }).map((s) => s.id)).toEqual(['claude:0b6f4c1e-claude-fixture'])
  })

  it('forgets a session for good, and drops excluded folders', async () => {
    const h = await home()
    const lib = new SessionLibrary({ roots: roots(h), dir: join(h, 'data'), sealer, now })
    await lib.start()
    await lib.saveSettings({ folders: { '/Users/dev': 'include' } })
    await lib.forget('grok:5f1c2d3e-grok-fixture')
    await lib.scan()
    expect(
      lib
        .list()
        .map((s) => s.tool)
        .sort(),
    ).toEqual(['claude', 'codex'])
    await lib.saveSettings({ folders: { '/Users/dev': 'include', '/Users/dev/cabin': 'exclude' } })
    expect(lib.count).toBe(0)
    expect(await readdir(join(h, 'data', 's'))).toEqual([])
  })

  it('never reads a folder held apart, whatever a rule inside it says, and drops copies already made', async () => {
    const h = await home()
    let never: string[] = []
    const lib = new SessionLibrary({ roots: roots(h), dir: join(h, 'data'), sealer, now, never: () => never })
    await lib.start()
    await lib.saveSettings({ folders: { '/Users/dev': 'include' } })
    expect(lib.count).toBe(3)
    never = ['/Users/dev']
    await lib.dropWithin('/Users/dev')
    expect(lib.count).toBe(0)
    expect(await readdir(join(h, 'data', 's'))).toEqual([])
    await lib.saveSettings({ folders: { '/Users/dev': 'exclude', '/Users/dev/cabin': 'include' } })
    expect(lib.ruleFor('/Users/dev/cabin')).toBe('exclude')
    expect(lib.count).toBe(0)
    expect(lib.newFolders()).toEqual([])
  })

  it('without a keychain keeps sessions in memory only', async () => {
    const h = await home()
    const dir = join(h, 'data')
    const lib = new SessionLibrary({ roots: roots(h), dir, sealer: null, now })
    await lib.start()
    await lib.saveSettings({ folders: { '/Users/dev': 'include' } })
    expect(lib.count).toBe(3)
    expect((await lib.get('codex:019a2b3c-4d5e-7f60-8a9b-codexfixture1'))?.files).toHaveLength(2)
    expect((await readdir(dir)).sort()).toEqual(['settings.json'])
  })

  it('reads hook events into the board', async () => {
    const h = await home()
    const lib = new SessionLibrary({ roots: roots(h), dir: join(h, 'data'), sealer, now: () => Date.parse('2026-11-30T12:05:00Z') })
    await lib.start()
    await lib.saveSettings({ folders: { '/Users/dev': 'include' } })
    await appendFile(
      lib.eventsFile,
      JSON.stringify({
        tool: 'grok',
        at: Date.parse('2026-11-30T12:01:00Z') / 1000,
        grok: '1',
        event: { hookEventName: 'Notification', sessionId: '5f1c2d3e-grok-fixture', message: 'Grok needs approval to run a command' },
      }) + '\n',
    )
    await lib.scan(true)
    const { cards } = await lib.board(new Set(['grok']))
    expect(cards.find((c) => c.session.tool === 'grok')).toMatchObject({ column: 'needs', reason: 'Grok needs approval to run a command' })
  })

  it('reads every Claude Code account and labels each session with its own', async () => {
    const h = await home()
    // A second account next to ~/.claude, a copy of the same session in a backup, and a folder with no sessions
    const work = join(h, '.claude-work/projects/-Users-dev-cabin')
    await mkdir(work, { recursive: true })
    await writeFile(join(work, 'work-session.jsonl'), (await readFile(join(fixtures, 'claude.jsonl'), 'utf8')).replaceAll('0b6f4c1e-claude-fixture', 'work-session'))
    await mkdir(join(h, '.claude-empty'), { recursive: true })
    const dirs = await claudeDirs(h, {}, [join(h, 'elsewhere') + '/'])
    expect(dirs).toEqual([join(h, '.claude'), join(h, '.claude-work'), join(h, 'elsewhere')])

    const lib = new SessionLibrary({ roots: async () => ({ ...roots(h), claude: await claudeDirs(h) }), dir: join(h, 'data'), sealer, now })
    await lib.start()
    await lib.saveSettings({ folders: { '/Users/dev': 'include' } })
    const claude = lib.list({ tool: 'claude' })
    expect(claude.map((s) => [s.id, s.account])).toEqual(
      expect.arrayContaining([
        ['claude:0b6f4c1e-claude-fixture', join(h, '.claude')],
        ['claude:work-session', join(h, '.claude-work')],
      ]),
    )
    const work1 = await lib.get('claude:work-session')
    expect(resumeCommand(work1!)).toBe(`cd '/Users/dev/cabin' && CLAUDE_CONFIG_DIR='${join(h, '.claude-work')}' claude --resume work-session`)
    expect(resumeCommand((await lib.get('claude:0b6f4c1e-claude-fixture'))!)).toBe(`cd '/Users/dev/cabin' && claude --resume 0b6f4c1e-claude-fixture`)
  })

  it('looks for corrections as often as set, and keeps the last look between', async () => {
    const h = await home()
    let at = now()
    const dir = join(h, 'data')
    const lib = new SessionLibrary({ roots: roots(h), dir, sealer, now: () => at })
    await lib.start()
    await lib.saveSettings({ folders: { '/Users/dev': 'include' }, correctionsEvery: 7 })
    const first = await lib.findCorrections()
    expect(first.at).toBe(at)
    at += 3 * 86400_000
    expect((await lib.findCorrections()).at).toBe(first.at)
    // Asked for now, it looks again
    expect((await lib.findCorrections(true)).at).toBe(at)
    // Daily: a day later the next look is due
    await lib.saveSettings({ correctionsEvery: 1 })
    const looked = at
    at += 86400_000
    expect((await lib.findCorrections()).at).toBe(at)
    expect(at).toBeGreaterThan(looked)
    // The look is kept with the copy, so a restart doesn't look again early
    await lib.flush()
    const again = new SessionLibrary({ roots: roots(h), dir, sealer, now: () => at + 1000 })
    await again.start()
    expect((await again.findCorrections()).at).toBe(at)
    expect(again.settings.correctionsEvery).toBe(1)
  })

  it('deleting the copy starts over: no sessions, no hook events, no folders read', async () => {
    const h = await home()
    const lib = new SessionLibrary({ roots: roots(h), dir: join(h, 'data'), sealer, now })
    await lib.start()
    await lib.saveSettings({ folders: { '/Users/dev': 'include' } })
    await appendFile(lib.eventsFile, JSON.stringify({ tool: 'claude', at: now() / 1000, event: { hook_event_name: 'Stop', session_id: 'x' } }) + '\n')
    await lib.scan()
    expect(lib.count).toBe(3)
    await lib.clear()
    expect(lib.count).toBe(0)
    expect(lib.settings.folders).toEqual({})
    expect(lib.newFolders()).toEqual([{ folder: '/Users/dev/cabin', sessions: 3 }])
    expect((await readdir(join(h, 'data'))).filter((f) => f.startsWith('events'))).toEqual([])
  })

  it('follows added rules, stops suggesting them, and runs the check only when turned on', async () => {
    const h = await home()
    const asked: string[][] = []
    const checker = async (list: { id: string }[]) => {
      asked.push(list.map((c) => c.id))
      return new Map(list.map((c) => [c.id, { keep: false, why: 'A one-off' }]))
    }
    const lib = new SessionLibrary({ roots: roots(h), dir: join(h, 'data'), sealer, now, checker })
    await lib.start()
    await lib.saveSettings({ folders: { '/Users/dev': 'include' } })
    // A correction the fixtures don't have: the look is checked only when it has suggestions and the check is on
    const look = await lib.findCorrections(true)
    expect(look.followUps).toEqual([])
    expect(asked).toEqual([])
    await lib.track({ id: 'r1', rule: 'Keep the porch section short.', at: now() })
    const after = await lib.findCorrections()
    expect(after.followUps).toEqual([expect.objectContaining({ id: 'r1', said: 0 })])
    // Kept with the copy
    await lib.flush()
    const again = new SessionLibrary({ roots: roots(h), dir: join(h, 'data'), sealer, now })
    await again.start()
    expect((await again.findCorrections(true)).followUps.map((f) => f.id)).toEqual(['r1'])
    await again.untrack('r1')
    expect((await again.findCorrections()).followUps).toEqual([])
  })

  it('checks a look with Claude Code when turned on, and drops suggestions for rules already added', async () => {
    const h = await home()
    // Two sessions where the person says the same thing three times
    const line = (o: object) => JSON.stringify(o) + '\n'
    const transcript = (id: string, said: string[]) =>
      said
        .map((text, i) => {
          const t = new Date(now() - 3600_000 + i * 60_000).toISOString()
          return (
            line({
              type: 'assistant',
              uuid: `${id}a${i}`,
              sessionId: id,
              cwd: '/Users/dev/cabin',
              timestamp: t,
              message: { id: `${id}m${i}`, content: [{ type: 'text', text: 'I ran npm install.' }] },
            }) + line({ type: 'user', uuid: `${id}u${i}`, sessionId: id, cwd: '/Users/dev/cabin', timestamp: t, message: { content: text } })
          )
        })
        .join('')
    const folder = join(h, '.claude/projects/-Users-dev-cabin')
    await writeFile(join(folder, 'p1.jsonl'), transcript('p1', ['no, use pnpm not npm', 'stop, use pnpm instead of npm']))
    await writeFile(join(folder, 'p2.jsonl'), transcript('p2', ['I said use pnpm, not npm']))
    // The person's CLAUDE.md already says it: the suggestion says so
    await writeFile(join(h, '.claude/CLAUDE.md'), '# Mine\n\n- Always use pnpm, never npm, in every repo.\n```\nnpm run x\n```\n')
    const asked: string[][] = []
    const checker = async (list: { id: string }[]) => {
      asked.push(list.map((c) => c.id))
      return new Map(list.map((c) => [c.id, { keep: true, rule: 'Use pnpm, never npm.', why: 'Said in two sessions' }]))
    }
    const lib = new SessionLibrary({ roots: roots(h), dir: join(h, 'data'), sealer, now, checker })
    await lib.start()
    await lib.saveSettings({ folders: { '/Users/dev': 'include' } })
    const off = await lib.findCorrections(true)
    expect(off.list).toHaveLength(1)
    expect(off.list[0]!.check).toBeUndefined()
    expect(off.list[0]!.existing).toEqual({ file: join(h, '.claude/CLAUDE.md'), line: 'Always use pnpm, never npm, in every repo.' })
    expect(asked).toEqual([])

    // Turning it on checks what's shown, in the background
    await lib.saveSettings({ checkWithClaude: true })
    await lib.checked()
    expect(asked).toHaveLength(1)
    // A new look shows at once, keeps the answer, and doesn't send it again
    const on = await lib.findCorrections(true)
    expect(on.checking).toBeUndefined()
    expect(on.list[0]!.check).toEqual({ keep: true, rule: 'Use pnpm, never npm.', why: 'Said in two sessions' })
    await lib.checked()
    expect(asked).toHaveLength(1)

    // Added in another repo: still suggested here
    await lib.track({ id: 'elsewhere', rule: 'Use pnpm instead of npm.', at: now() - 7200_000, repo: '/Users/dev/other/.git' })
    expect((await lib.findCorrections(true)).list).toHaveLength(1)
    await lib.untrack('elsewhere')
    // Added, worded differently: no longer suggested, and followed instead
    await lib.track({ id: 'mine', rule: 'Use pnpm instead of npm.', at: now() - 7200_000 })
    const tracked = await lib.findCorrections(true)
    expect(tracked.list).toEqual([])
    expect(tracked.followUps).toEqual([expect.objectContaining({ id: 'mine', said: 3, sessions: 2 })])
    // Reworded so much the words no longer match: Hatch's own wording still does
    await lib.untrack('mine')
    await lib.track({ id: 'mine', rule: 'The package manager here is the fast one with a lockfile.', from: 'Use pnpm instead of npm.', at: now() - 7200_000 })
    expect((await lib.findCorrections(true)).followUps).toEqual([expect.objectContaining({ id: 'mine', said: 3 })])
  })

  it('makes one look and one check at a time, and shows the look before the check is done', async () => {
    const h = await home()
    const line = (o: object) => JSON.stringify(o) + '\n'
    const transcript = (id: string, said: string[]) =>
      said
        .map((text, i) => {
          const t = new Date(now() - 3600_000 + i * 60_000).toISOString()
          return (
            line({
              type: 'assistant',
              uuid: `${id}a${i}`,
              sessionId: id,
              cwd: '/Users/dev/cabin',
              timestamp: t,
              message: { id: `${id}m${i}`, content: [{ type: 'text', text: 'I ran npm install.' }] },
            }) + line({ type: 'user', uuid: `${id}u${i}`, sessionId: id, cwd: '/Users/dev/cabin', timestamp: t, message: { content: text } })
          )
        })
        .join('')
    const folder = join(h, '.claude/projects/-Users-dev-cabin')
    await writeFile(join(folder, 'p1.jsonl'), transcript('p1', ['no, use pnpm not npm', 'stop, use pnpm instead of npm']))
    await writeFile(join(folder, 'p2.jsonl'), transcript('p2', ['I said use pnpm, not npm']))
    let calls = 0
    let finish: (m: Map<string, { keep: boolean; why: string }>) => void = () => {}
    const checker = (list: { id: string }[]) => {
      calls++
      return new Promise<Map<string, { keep: boolean; why: string }>>((resolve) => {
        finish = resolve
      }).then((m) => (m.size ? m : new Map(list.map((c) => [c.id, { keep: false, why: 'A one-off' }]))))
    }
    let changes = 0
    const lib = new SessionLibrary({ roots: roots(h), dir: join(h, 'data'), sealer, now, checker, onChange: () => changes++ })
    await lib.start()
    await lib.saveSettings({ folders: { '/Users/dev': 'include' }, checkWithClaude: true })
    await lib.checked().catch(() => {})
    const [a, b] = await Promise.all([lib.findCorrections(true), lib.findCorrections(true)])
    expect(a).toBe(b)
    expect(a.checking).toBe(true)
    expect(a.list[0]!.check).toBeUndefined()
    await lib.findCorrections(true)
    expect(calls).toBe(1)
    const before = changes
    finish(new Map())
    await lib.checked()
    expect(changes).toBeGreaterThan(before)
    const done = await lib.findCorrections()
    expect(done.checking).toBeUndefined()
    expect(done.list[0]!.check).toEqual({ keep: false, why: 'A one-off' })
  })
})
