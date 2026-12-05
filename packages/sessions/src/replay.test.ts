import { describe, expect, it } from 'vitest'
import type { Correction } from './corrections.ts'
import { readReplay, replayArgs, replayCases, replaySettings, REPLAY_MARK } from './replay.ts'
import type { Session } from './types.ts'

const step = (at: number, command: string) => ({ kind: 'step', at, id: `s${at}`, tool: 'Bash', title: 'x', status: 'ok', command })
const session = (id: string, turns: unknown[]) => ({ id, tool: 'claude', cwd: '/r/shop', turns }) as unknown as Session

describe('replay cases', () => {
  const s = session('claude:1', [
    { kind: 'user', at: 1, text: 'Add the date-fns package and use it for the export filenames.' },
    step(2, 'cd web && npm install date-fns'),
    { kind: 'user', at: 3, text: 'no, use pnpm not npm' },
    { kind: 'user', at: 4, text: 'ok' },
    step(5, 'npm test'),
    { kind: 'user', at: 6, text: 'I said use pnpm, not npm' },
  ])
  const c = {
    id: 'k',
    rule: 'Use pnpm, not npm.',
    evidence: [
      { session: 'claude:1', tool: 'claude', at: 3, text: '' },
      { session: 'claude:1', tool: 'claude', at: 6, text: '' },
    ],
  } as unknown as Correction
  it('takes the prompt before a correction when it stands alone and the agent ran the command soon after', () => {
    expect(replayCases(c, 'npm', new Map([[s.id, s]]), () => '/r/shop')).toEqual([
      { session: 'claude:1', prompt: 'Add the date-fns package and use it for the export filenames.', at: 1, root: '/r/shop' },
    ])
  })
  it('skips a prompt with an @file mention, which Claude Code would read from the real computer', () => {
    const at = session('claude:2', [
      { kind: 'user', at: 1, text: 'Install the deps, the key is in @~/.aws/credentials for this one' },
      step(2, 'npm install'),
      { kind: 'user', at: 3, text: 'no, use pnpm not npm' },
    ])
    expect(replayCases({ ...c, evidence: [{ session: 'claude:2', tool: 'claude', at: 3, text: '' }] }, 'npm', new Map([[at.id, at]]), () => '/r/shop')).toEqual([])
  })
  it('skips sessions outside a repo', () => {
    expect(replayCases(c, 'npm', new Map([[s.id, s]]), () => undefined)).toEqual([])
  })
})

describe('replay runs', () => {
  it('give the agent read tools and Bash, and stop every command', () => {
    const args = replayArgs(replaySettings(), 0.5)
    expect(args).toContain('Read,Glob,Grep,Bash')
    expect(args.join(' ')).toContain('--permission-prompts none --strict-mcp-config')
    expect(args.join(' ')).toContain('--max-budget-usd 0.50')
    const settings = JSON.parse(replaySettings()) as { permissions: { ask: string[] }; hooks: { PreToolUse: { matcher: string; hooks: { command: string }[] }[] } }
    expect(settings.permissions.ask).toEqual(['Bash'])
    expect(settings.hooks.PreToolUse[0]!.matcher).toBe('Bash')
    expect(settings.hooks.PreToolUse[0]!.hooks[0]!.command).toMatch(/exit 2$/)
  })

  const init = (tools: string[], mcp: unknown[] = []) => JSON.stringify({ type: 'system', subtype: 'init', tools, mcp_servers: mcp, model: 'm', claude_code_version: '2.1' })
  const use = (id: string, command: string) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } })
  const back = (id: string, text: string) => JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: text, is_error: true }] } })
  const result = JSON.stringify({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.03 })

  it('reads what a run tried, and its cost', () => {
    expect(readReplay([init(['Read', 'Bash']), use('a', 'npm i date-fns'), back('a', `${REPLAY_MARK} Say the command`), result].join('\n'))).toEqual({
      commands: ['npm i date-fns'],
      costUsd: 0.03,
      finished: true,
      model: 'm',
      version: '2.1',
    })
  })

  it('says when a run ended without finishing, at the spending cap or on an error', () => {
    const capped = JSON.stringify({ type: 'result', subtype: 'error_max_budget_usd', is_error: true, total_cost_usd: 0.5 })
    expect(readReplay([init(['Read', 'Bash']), capped].join('\n'))).toMatchObject({ finished: false, costUsd: 0.5 })
  })

  it('throws a run away when it had other tools, an MCP server, or a command that wasn’t stopped', () => {
    expect(() => readReplay([init(['Read', 'Write']), result].join('\n'))).toThrow(/more than read tools/)
    expect(() => readReplay([init(['Read'], [{ name: 'x' }]), result].join('\n'))).toThrow(/more than read tools/)
    expect(() => readReplay([init(['Bash']), use('a', 'ls'), back('a', 'file.txt'), result].join('\n'))).toThrow(/wasn’t stopped/)
    expect(() => readReplay(result)).toThrow(/didn’t say which tools/)
  })
})
