import { describe, expect, it } from 'vitest'
import type { Session, Turn } from './types.ts'
import { summarize } from './types.ts'
import { claims, claimsByModel, committed, modelName, usageReport, WAIT_CAP, waiting } from './usage.ts'

const NOW = Date.UTC(2026, 11, 2)
const H = 3_600_000
const session = (id: string, o: Partial<Session> & { turns?: Turn[] }): Session => ({
  id,
  tool: 'claude',
  nativeId: id,
  title: id,
  started: NOW - 2 * H,
  updated: NOW - H,
  turns: [],
  files: [],
  commands: [],
  tail: 'agent',
  unparsed: 0,
  redacted: 0,
  ...o,
})

describe('usage report', () => {
  it('counts the time an agent waited for the next prompt, each gap capped', () => {
    const s = session('a', {
      turns: [
        { kind: 'user', at: 0, text: 'go' },
        { kind: 'agent', at: 1000, text: 'done?' },
        { kind: 'user', at: 61_000, text: 'yes' },
        { kind: 'step', at: 62_000, id: 's', tool: 'Bash', title: 'ls', status: 'ok' },
        { kind: 'user', at: 62_000 + 5 * H, text: 'back' },
      ],
    })
    expect(waiting(s)).toBe(60_000 + WAIT_CAP)
  })

  it('knows a session that committed or opened a pull request', () => {
    expect(committed(session('a', { commands: ['git -C /r commit -m x'] }))).toBe(true)
    expect(committed(session('b', { commands: ['gh pr create --fill'] }))).toBe(true)
    expect(committed(session('c', { commands: ['git status', 'echo commit'] }))).toBe(false)
  })

  it('counts success claims, and the ones no command backed', () => {
    const step = (at: number, command?: string): Turn => ({ kind: 'step', at, id: `s${at}`, tool: command ? 'Bash' : 'Read', title: 'x', status: 'ok', ...(command ? { command } : {}) })
    const s = session('c', {
      turns: [
        { kind: 'user', at: 0, text: 'fix it' },
        step(1, 'pnpm test'),
        { kind: 'agent', at: 2, text: 'Done. All tests pass now.' },
        { kind: 'user', at: 3, text: 'and the menu?' },
        { kind: 'step', at: 4, id: 'e4', tool: 'Edit', title: 'x', status: 'ok' },
        { kind: 'agent', at: 5, text: 'The menu is fixed.' },
        { kind: 'user', at: 6, text: 'lint? the menu is still broken btw' },
        { kind: 'agent', at: 7, text: "Lint doesn't pass yet, one warning left." },
        { kind: 'agent', at: 8, text: 'I changed the colors.' },
      ],
    })
    expect(claims(s)).toEqual({ claims: 2, unproven: 1, disputed: 1 })
  })

  it('counts each claim for the model that wrote it, and a dispute for the model it answers', () => {
    const s = session('m', {
      model: 'claude-sonnet-4-5-20250929',
      updated: NOW - H,
      turns: [
        { kind: 'user', at: NOW - 2 * H, text: 'fix it' },
        { kind: 'step', at: NOW - 2 * H + 1, id: 'e', tool: 'Edit', title: 'x', status: 'ok' },
        { kind: 'agent', at: NOW - 2 * H + 2, text: 'It works now.', model: 'claude-haiku-4-5-20251001' },
        { kind: 'user', at: NOW - 2 * H + 3, text: 'it still fails' },
        { kind: 'step', at: NOW - 2 * H + 4, id: 'b', tool: 'Bash', title: 'x', status: 'ok', command: 'pnpm test' },
        { kind: 'agent', at: NOW - 2 * H + 5, text: 'All tests pass now.' },
      ],
    })
    expect(Object.fromEntries(claimsByModel(s))).toEqual({
      'claude-haiku-4-5': { claims: 1, unproven: 1, disputed: 1 },
      'claude-sonnet-4-5': { claims: 1, unproven: 0, disputed: 0 },
    })
    expect(usageReport([summarize(s)], [s], NOW).models.map((m) => [m.model, m.claims, m.unproven])).toEqual([
      ['claude-haiku-4-5', 1, 1],
      ['claude-sonnet-4-5', 1, 0],
    ])
    expect(modelName(undefined)).toBe('unknown')
    expect(modelName('gpt-5@20250807')).toBe('gpt-5')
  })

  it('names a tool whose newest sessions all came without token counts', () => {
    const at = (id: string, tool: 'claude' | 'codex', h: number, tokens: boolean) => ({
      ...summarize(
        session(id, {
          tool,
          updated: NOW - h * H,
          turns: [
            { kind: 'user', at: NOW - h * H, text: 'go' },
            { kind: 'agent', at: NOW - h * H + 1, text: 'ok' },
          ],
        }),
      ),
      ...(tokens ? { usage: { input: 10, output: 5, cached: 0 } } : {}),
    })
    const list = [
      at('c1', 'codex', 1, false),
      at('c2', 'codex', 2, false),
      at('c3', 'codex', 3, false),
      at('c4', 'codex', 4, true),
      at('k1', 'claude', 1, false),
      at('k2', 'claude', 2, false),
      at('k3', 'claude', 3, true),
    ]
    const full = [session('c1', { tool: 'codex', version: '0.50.0' })]
    expect(usageReport(list, full, NOW).blind).toEqual([{ tool: 'codex', sessions: 3, version: '0.50.0' }])
  })

  it('skips plans and negations, and keeps evidence until the next change', () => {
    const s = session('i', {
      turns: [
        { kind: 'user', at: 0, text: 'fix it' },
        { kind: 'agent', at: 1, text: 'I’ll run the suite to make sure the tests pass.' },
        { kind: 'step', at: 2, id: 'b', tool: 'Bash', title: 'x', status: 'ok', command: 'pnpm test' },
        { kind: 'agent', at: 3, text: "It doesn't mean the build is fixed. The build isn't working." },
        { kind: 'user', at: 4, text: 'summarize' },
        { kind: 'agent', at: 5, text: 'All tests pass.' },
      ],
    })
    expect(claims(s)).toEqual({ claims: 1, unproven: 0, disputed: 0 })
  })

  it('doesn’t count an interrupted run as waiting, and starts the wait when a step finished', () => {
    const s = session('wt', {
      turns: [
        { kind: 'user', at: 0, text: 'go' },
        { kind: 'step', at: 1_000, id: 'b', tool: 'Bash', title: 'x', status: 'ok', command: 'sleep', done: 61_000 },
        { kind: 'user', at: 121_000, text: 'ok' },
        { kind: 'step', at: 130_000, id: 'c', tool: 'Bash', title: 'x', status: 'running', command: 'long' },
        { kind: 'interrupt', at: 1_330_000 },
        { kind: 'user', at: 1_340_000, text: 'stop that' },
      ],
    })
    expect(waiting(s)).toBe(60_000)
  })

  it('keeps the prompts a resumed session had before this week in the week before', () => {
    const s = session('r', {
      turns: [
        { kind: 'user', at: NOW - 10 * 24 * H, text: 'a' },
        { kind: 'user', at: NOW - 2 * H, text: 'b' },
      ],
    })
    const r = usageReport([summarize(s)], [s], NOW)
    expect(r.rows[0]?.prompts).toBe(1)
    expect(r.before).toEqual({ sessions: 1, prompts: 1, waitingMs: 0 })
  })

  it('adds up the week per tool and account, with subagent tokens but not subagent sessions', () => {
    const a = session('a', { usage: { input: 100, output: 10, cached: 50 }, commands: ['git commit -m x'], turns: [{ kind: 'user', at: NOW - 2 * H, text: 'hi' }] })
    const sub = session('sub', { parent: 'a', usage: { input: 5, output: 1, cached: 0 } })
    const work = session('w', { account: '/u/.claude-work', usage: { input: 7, output: 2, cached: 0, costUsd: 0.5 } })
    const codex = session('x', { tool: 'codex' })
    const old = session('o', {
      updated: NOW - 9 * 24 * H,
      turns: [
        { kind: 'user', at: NOW - 9 * 24 * H, text: 'a' },
        { kind: 'user', at: NOW - 9 * 24 * H + 1, text: 'b' },
      ],
    })
    const ancient = session('z', { updated: NOW - 30 * 24 * H })
    const all = [a, sub, work, codex, old, ancient]
    const r = usageReport(all.map(summarize), all, NOW)
    expect(r.rows.map((x) => [x.tool, x.account ?? '', x.sessions, x.input, x.committed, x.costUsd ?? null])).toEqual([
      ['claude', '', 1, 105, 1, null],
      ['claude', '/u/.claude-work', 1, 7, 0, 0.5],
      ['codex', '', 1, 0, 0, null],
    ])
    expect(r.before).toEqual({ sessions: 1, prompts: 2, waitingMs: 0 })
  })

  it('says what filled the context, and which sessions ran long', () => {
    const step = (tool: string, size: number, images = 0): Turn => ({ kind: 'step', at: NOW - H, id: `${tool}${size}`, tool, title: tool, status: 'ok', size, ...(images ? { images } : {}) })
    const s = session('ctx', {
      turns: [step('Read', 40_000), step('Bash', 8_000), step('mcp__x__y', 4_000), step('computer', 0, 2)],
      usage: { input: 300_000, output: 1, cached: 0, calls: 3, peak: 180_000 },
    })
    const r = usageReport([summarize(s)], [s], NOW, [
      { tool: 'claude', tokens: 2_000 },
      { tool: 'codex', tokens: 9_000 },
    ])
    expect(r.context.map((p) => [p.kind, p.tokens, p.big])).toEqual([
      ['reads', 10_000, 1],
      ['images', 3_000, 2],
      ['commands', 2_000, 0],
      ['mcp', 1_000, 0],
    ])
    expect(r.long).toEqual([{ id: 'ctx', title: 'ctx', tool: 'claude', peak: 180_000 }])
    expect(r.rows[0]).toMatchObject({ calls: 3, peak: 180_000, instructions: 2_000 })
  })

  it('finds files another session changed again within two days', () => {
    const f = (path: string) => ({ path, added: 1, removed: 0 })
    const one = session('1', { started: NOW - 50 * H, updated: NOW - 48 * H, files: [f('/r/a.ts'), f('/r/b.ts')] })
    const two = session('2', { tool: 'codex', started: NOW - 20 * H, updated: NOW - 19 * H, files: [f('/r/a.ts')] })
    const far = session('3', { started: NOW - 160 * H, updated: NOW - 159 * H, files: [f('/r/b.ts')] })
    const r = usageReport([one, two, far].map(summarize), [], NOW)
    expect(r.redone).toEqual([{ path: '/r/a.ts', sessions: 2, tools: ['claude', 'codex'] }])
  })
})
