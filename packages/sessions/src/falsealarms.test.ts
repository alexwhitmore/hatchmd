import { describe, expect, it } from 'vitest'
import { guardOutcomes, readGuardLog } from './falsealarms.ts'
import type { Session, Turn } from './types.ts'

const session = (nativeId: string, turns: Turn[]): Session => ({
  id: `claude:${nativeId}`,
  tool: 'claude',
  nativeId,
  title: nativeId,
  started: 0,
  updated: 100,
  turns,
  files: [],
  commands: [],
  tail: 'agent',
  unparsed: 0,
  redacted: 0,
})
const stop = (at: number): Turn => ({ kind: 'step', at, id: `s${at}`, tool: 'Bash', title: 'x', status: 'error', command: 'git push -f' })

describe('guard false alarms', () => {
  it('reads the log, skipping lines it can’t', () => {
    expect(readGuardLog('{"at":1,"session":"a","guard":"g1"}\nnot json\n{"at":2,"session":"a","guard":"outbound","pass":true}\n{"at":3}')).toEqual([
      { at: 1, session: 'a', guard: 'g1' },
      { at: 2, session: 'a', guard: 'outbound', pass: true },
    ])
  })

  it('counts a stop the person waved past, apart from one that held', () => {
    const sessions = [
      session('a', [stop(10), { kind: 'agent', at: 11, text: 'A guard stopped that.' }, { kind: 'user', at: 12, text: "That's fine, just run it." }]),
      session('b', [stop(10), { kind: 'agent', at: 11, text: 'I’ll push without force.' }, { kind: 'step', at: 12, id: 'p', tool: 'Bash', title: 'x', status: 'ok', command: 'git push' }]),
      session('c', [stop(10), { kind: 'user', at: 12, text: 'Good, never force-push.' }]),
      // The agent saying "go ahead" isn't the person
      session('d', [stop(10), { kind: 'agent', at: 11, text: 'I will go ahead and run it anyway.' }]),
    ]
    const blocks = ['a', 'b', 'c', 'd', 'gone'].map((s) => ({ at: 10, session: s, guard: 'g1' }))
    expect(guardOutcomes([...blocks, { at: 10, session: 'a', guard: 'g1', pass: true }], sessions).get('g1')).toEqual({ overridden: 1, held: 3, unknown: 1 })
  })
})
