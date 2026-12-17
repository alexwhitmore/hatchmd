import { describe, expect, it } from 'vitest'
import { AGENT_LOG_FILE, mergeAgentLogs, newestAgentWrites, parseAgentLog, readAgentLog, recordAgentWrites, sha256Hex } from './agentLog.ts'
import { MemoryFileSystem } from './index.ts'

describe('agent log', () => {
  it('adds a line per note an agent wrote, and skips what is not a note', async () => {
    const fs = new MemoryFileSystem({})
    await recordAgentWrites(fs, ['Work/Plan.md', 'Work/Plan.md', '../etc.md', 'pic.png'], 'claude-code', new Date('2026-12-10T10:00:00Z'))
    await recordAgentWrites(fs, ['Home.md'], 'Hatch chat', new Date('2026-12-10T11:00:00Z'))
    expect(await readAgentLog(fs)).toEqual([
      { at: '2026-12-10T10:00:00.000Z', path: 'Work/Plan.md', agent: 'claude-code' },
      { at: '2026-12-10T11:00:00.000Z', path: 'Home.md', agent: 'Hatch chat' },
    ])
  })

  it('never writes over a log it cannot read, and skips lines it does not understand', async () => {
    const fs = new MemoryFileSystem({})
    await fs.writeText(AGENT_LOG_FILE, 'not json\n{"at":"2026-12-01T00:00:00Z","path":"A.md"}\n')
    expect(parseAgentLog(await fs.readText(AGENT_LOG_FILE))).toEqual([{ at: '2026-12-01T00:00:00Z', path: 'A.md', agent: '' }])
  })

  it('merges two devices’ logs in date order, each line once', () => {
    const a = '{"at":"2026-12-01T00:00:00Z","path":"A.md","agent":""}\n{"at":"2026-12-03T00:00:00Z","path":"C.md","agent":""}\n'
    const b = '{"at":"2026-12-02T00:00:00Z","path":"B.md","agent":""}\n{"at":"2026-12-03T00:00:00Z","path":"C.md","agent":""}\n'
    expect(parseAgentLog(mergeAgentLogs(a, b)).map((w) => w.path)).toEqual(['A.md', 'B.md', 'C.md'])
  })

  it('keeps the hash of each note as the agent left it, and knows each note’s newest write', async () => {
    const fs = new MemoryFileSystem({ 'A.md': 'one\n', 'B.md': 'two\n' })
    await recordAgentWrites(fs, ['A.md', 'B.md'], 'codex', new Date('2026-12-10T10:00:00Z'))
    await fs.writeText('A.md', 'one, changed\n')
    await recordAgentWrites(fs, ['A.md'], 'claude-code', new Date('2026-12-10T11:00:00Z'))
    const log = await readAgentLog(fs)
    expect(log.map((w) => w.hash)).toEqual([
      await sha256Hex(new TextEncoder().encode('one\n')),
      await sha256Hex(new TextEncoder().encode('two\n')),
      await sha256Hex(new TextEncoder().encode('one, changed\n')),
    ])
    const newest = newestAgentWrites(log)
    expect([newest.get('A.md')?.agent, newest.get('B.md')?.agent]).toEqual(['claude-code', 'codex'])
    // A newer line with no hash (an older Hatch) means the hash before it no longer says what the note holds
    expect(newestAgentWrites([...log, { at: '2026-12-10T12:00:00Z', path: 'B.md', agent: 'x' }]).has('B.md')).toBe(false)
    // A hash that isn't one is dropped
    expect(parseAgentLog('{"at":"2026-12-01T00:00:00Z","path":"A.md","agent":"","hash":"nope"}\n')).toEqual([{ at: '2026-12-01T00:00:00Z', path: 'A.md', agent: '' }])
  })
})
