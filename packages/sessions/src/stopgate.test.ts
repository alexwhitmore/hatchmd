import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GATE_MESSAGE, gateCommand, gateOutcomes, gateScript, hasGateHook, readGateLog, withGateHook } from './stopgate.ts'
import type { Session } from './types.ts'

const dir = mkdtempSync(join(tmpdir(), 'hatch-gate-'))
const log = join(dir, 'gate.log')

const user = (text: string) => ({ type: 'user', message: { role: 'user', content: text } })
const result = () => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'ok' }] } })
const tool = (name: string, input: object = {}) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'x', name, input }] } })
const say = (text: string) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } })

function gate(records: object[], extra: object = {}, folders: string[] = []) {
  const script = join(dir, 'gate.js')
  writeFileSync(script, gateScript({ folders, log }))
  const transcript = join(dir, `t${Math.random().toString(36).slice(2)}.jsonl`)
  writeFileSync(transcript, records.map((r) => JSON.stringify(r)).join('\n') + '\n')
  const input = JSON.stringify({ session_id: 's1', transcript_path: transcript, cwd: '/work/app', hook_event_name: 'Stop', stop_hook_active: false, ...extra })
  return spawnSync(process.execPath, [script], { input, encoding: 'utf8' })
}

describe('the Stop gate', () => {
  it('sends the agent back when it says tests pass after an edit with nothing run', () => {
    const r = gate([user('fix the login bug'), tool('Edit'), result(), say('Done. The tests pass now.')])
    expect(r.status).toBe(2)
    expect(r.stderr.trim()).toBe(GATE_MESSAGE)
    const blocks = readGateLog(readFileSync(log, 'utf8'))
    expect(blocks.at(-1)).toMatchObject({ session: 's1', cwd: '/work/app', said: 'The tests pass now.' })
  })

  it('lets it stop when a command ran after the last edit', () => {
    expect(gate([user('fix it'), tool('Edit'), result(), tool('Bash', { command: 'pnpm test' }), result(), say('Fixed. Tests pass.')]).status).toBe(0)
  })

  it('sends it back when the command ran before the last edit', () => {
    expect(gate([user('fix it'), tool('Bash'), result(), tool('Write'), result(), say('It is fixed.')]).status).toBe(2)
  })

  it('only looks at the turn since the last prompt', () => {
    expect(gate([user('fix it'), tool('Edit'), result(), say('Is it fixed?'), user('what does this do?'), say('That is working as designed.')]).status).toBe(0)
  })

  it('doesn’t count a plan as a claim', () => {
    expect(gate([user('fix it'), tool('Edit'), result(), say('Next I’ll run the suite to make sure the tests pass.')]).status).toBe(0)
  })

  it('never blocks twice, a negated claim, or outside its folders', () => {
    const turn = [user('fix it'), tool('Edit'), result(), say('The tests pass.')]
    expect(gate(turn, { stop_hook_active: true }).status).toBe(0)
    expect(gate([user('fix it'), tool('Edit'), result(), say("The tests don't pass yet.")]).status).toBe(0)
    expect(gate(turn, {}, ['/work/other']).status).toBe(0)
    expect(gate(turn, {}, ['/work']).status).toBe(2)
    expect(gate(turn, { cwd: '/work/apple' }, ['/work/app']).status).toBe(0)
  })

  it('passes on input it can’t read', () => {
    const script = join(dir, 'gate.js')
    writeFileSync(script, gateScript({ folders: [], log }))
    expect(spawnSync(process.execPath, [script], { input: 'not json', encoding: 'utf8' }).status).toBe(0)
    expect(spawnSync(process.execPath, [script], { input: JSON.stringify({ transcript_path: '/etc/passwd' }), encoding: 'utf8' }).status).toBe(0)
  })
})

describe('gate outcomes', () => {
  const session = (turns: Session['turns']) => ({ nativeId: 's1', turns }) as Session
  it('counts a block right when a command ran before the next prompt', () => {
    const blocks = [{ at: 10, session: 's1', cwd: '', said: '' }]
    expect(gateOutcomes(blocks, [session([{ kind: 'step', at: 11, tool: 'Bash', command: 'pnpm test' } as Session['turns'][number]])])).toEqual({ ran: 1, answered: 0, unknown: 0 })
    expect(
      gateOutcomes(blocks, [
        session([
          { kind: 'agent', at: 11, text: 'I could not run it' },
          { kind: 'user', at: 12, text: 'ok' },
        ]),
      ]),
    ).toEqual({ ran: 0, answered: 1, unknown: 0 })
    expect(gateOutcomes(blocks, [])).toEqual({ ran: 0, answered: 0, unknown: 1 })
  })
})

describe('the gate hook in settings', () => {
  it('adds one Stop entry, keeps the rest, and comes out cleanly', () => {
    const before = JSON.stringify({ model: 'x', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] } })
    const cmd = gateCommand("/Users/a/it's/hatch-gate.sh")
    const on = withGateHook(before, cmd)
    expect(hasGateHook(on)).toBe(true)
    expect(withGateHook(on, cmd)).toBe(on)
    const parsed = JSON.parse(on) as { model: string; hooks: { Stop: unknown[] } }
    expect(parsed.model).toBe('x')
    expect(parsed.hooks.Stop).toHaveLength(2)
    const off = withGateHook(on, null)
    expect(hasGateHook(off)).toBe(false)
    expect(JSON.parse(off)).toEqual(JSON.parse(before))
  })
})
