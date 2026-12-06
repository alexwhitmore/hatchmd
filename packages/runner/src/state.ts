/**
 * What the runner remembers, in its own data folder, never in the vault: which
 * routine files the owner approved (by hash), when each last ran, and the items
 * each has seen. Written whole to a temp file and renamed, readable only by the
 * runner's user.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { RoutineState } from '@hatch/routines'

export interface RunnerState {
  /** Routine id to the sha256 of the file the owner approved */
  approved: Record<string, string>
  /** Routine id to when it last started, ISO */
  lastRun: Record<string, string>
  seen: Record<string, RoutineState>
}

const empty = (): RunnerState => ({ approved: {}, lastRun: {}, seen: {} })

export function stateStore(dir: string) {
  const file = join(dir, 'state.json')
  return {
    read(): RunnerState {
      let text: string
      try {
        text = readFileSync(file, 'utf8')
      } catch (e) {
        // Only a missing file means a fresh start: anything else would wipe approvals on the next write
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return empty()
        throw new Error(`Couldn't read ${file}: ${(e as Error).message}`, { cause: e })
      }
      let s: Partial<RunnerState>
      try {
        s = JSON.parse(text) as Partial<RunnerState>
      } catch (e) {
        throw new Error(`${file} isn't valid JSON. Fix it or move it aside. The runner won't overwrite it.`, { cause: e })
      }
      return { approved: s.approved ?? {}, lastRun: s.lastRun ?? {}, seen: s.seen ?? {} }
    },
    write(s: RunnerState) {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      const tmp = `${file}.${process.pid}.tmp`
      writeFileSync(tmp, JSON.stringify(s, null, 2), { mode: 0o600 })
      renameSync(tmp, file)
    },
  }
}

export type StateStore = ReturnType<typeof stateStore>
