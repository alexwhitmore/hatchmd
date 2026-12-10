import { describe, expect, it } from 'vitest'
import { AGENT_LOG_FILE, mergeAgentLogs, parseAgentLog, readAgentLog, recordAgentWrites } from './agentLog.ts'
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
})
