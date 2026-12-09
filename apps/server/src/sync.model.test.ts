/*
Sync, model checked: three devices edit, append to, delete and rename notes in
random orders, syncing whenever they like, against the real server. Like a
theorem about a state machine, the laws hold for every order, not just the
orders the hand-written tests in sync.test.ts walk through. A failure prints
the shortest list of steps that breaks one.

1. Settles: once everyone stops editing, a few rounds of sync go quiet.
2. Converges: then every device holds the same files.
3. Loses nothing: every line typed on any device is still in some note,
   unless a device that had that line removed it (by deleting the note or
   writing over it). Conflict copies count: they are how sync keeps both.

Every line typed is unique, so "is it still there" has a plain answer.

Run more orders: HATCH_FUZZ_RUNS=500 npx vitest run apps/server/src/sync.model.test.ts
*/
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { createAccountClient } from '@hatch/account'
import { httpSyncAccount, httpSyncApi, memoryBaseStore, memoryStateStore, SyncEngine } from '../../../packages/sync/src/index.ts'
import { mergeText } from '../../../packages/text/src/index.ts'
import { MemoryFileSystem } from '../../../packages/vault/src/index.ts'
import { createSyncStore } from './sync.ts'
import { API, testApp } from './testing.ts'

const PATHS = ['A.md', 'B.md', 'F/C.md', 'F/D.md', 'G/E.md', 'H/C.md'] as const
/** One note nobody touches, so a vault never looks wiped out (that holds deletes back on purpose) */
const SEED = { 'Home.md': 'home\n', 'A.md': 'a-seed\n', 'F/C.md': 'c-seed\n' }

type Step =
  | { kind: 'sync'; d: number }
  | { kind: 'write'; d: number; path: string }
  | { kind: 'append'; d: number; path: string }
  | { kind: 'delete'; d: number; path: string }
  | { kind: 'rename'; d: number; path: string; to: string }
  | { kind: 'folder'; d: number; path: string; to: string }
  /** Two devices sync at the same moment, and the first types a line into a note while its sync runs */
  | { kind: 'race'; d: number; e: number; path: string; at: number; via: 'api' | 'read' }

const device = fc.integer({ min: 0, max: 2 })
const path = fc.constantFrom(...PATHS)
const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 4, arbitrary: device.map((d) => ({ kind: 'sync' as const, d })) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('write' as const), d: device, path }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant('append' as const), d: device, path }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('delete' as const), d: device, path }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('rename' as const), d: device, path, to: path }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('folder' as const), d: device, path: fc.constantFrom('F', 'G'), to: fc.constantFrom('F', 'G', 'H') }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('race' as const), d: device, e: device, path, at: fc.nat(6), via: fc.constantFrom('api' as const, 'read' as const) }) },
)

const RUNS = Number(process.env.HATCH_FUZZ_RUNS ?? 60)
/** The same runs every time, so the check that races were met can't miss by luck. HATCH_FUZZ_SEED=random explores new ones */
const FUZZ_SEED = process.env.HATCH_FUZZ_SEED === 'random' ? undefined : Number(process.env.HATCH_FUZZ_SEED ?? 20261209)
const NAMES = ['Laptop', 'Phone', 'Tablet']

async function world() {
  const { fetch } = await testApp(({ db, blobs }) => ({ sync: createSyncStore(db, blobs) }), { origin: 'http://localhost:5173' })
  let token: string | null = null
  const client = createAccountClient({ baseUrl: API, fetch, tokens: { get: () => token, set: (v: string | null) => void (token = v) } })
  await client.signUpEmail('', 'model@example.com', 'password-1234')
  const vault = await httpSyncAccount(client.request).create('Notes')
  return NAMES.map((name, i) => {
    const fs = new MemoryFileSystem(i === 0 ? SEED : {})
    /**
     * Runs `typing` in the middle of a sync: while the engine waits on its `at`-th call to the
     * server (a slow download), or just before its `at`-th read of a file (a save landing
     * while it hashes the one before). A save is an event of its own: it lands between
     * tasks, never inside one step of the engine's.
     */
    const typist = { at: -1, via: 'api' as 'api' | 'read', typing: null as null | (() => void) }
    const land = async (via: 'api' | 'read') => {
      if (!typist.typing || typist.via !== via || typist.at-- > 0) return
      const t = typist.typing
      typist.typing = null
      await new Promise<void>((done) => {
        setTimeout(() => {
          t()
          done()
        }, 0)
      })
    }
    const wrap = <T extends object>(target: T, via: 'api' | 'read', only?: string) =>
      new Proxy(target, {
        get(t, key, receiver) {
          const v: unknown = Reflect.get(t, key, receiver)
          if (typeof v !== 'function' || (only && key !== only)) return v
          return async (...args: unknown[]) => {
            if (via === 'read') await land(via)
            const answer: unknown = await (v as (...a: unknown[]) => unknown).apply(t, args)
            if (via === 'api') await land(via)
            return answer
          }
        },
      })
    const engine = new SyncEngine({
      fs: wrap(fs, 'read', 'readBinary'),
      api: wrap(httpSyncApi(client.request, vault.id), 'api'),
      state: memoryStateStore(),
      device: name,
      merge: { bases: memoryBaseStore(), text: mergeText },
    })
    return { fs, engine, typist }
  })
}

/** Every note outside the trash, by path */
async function notes(fs: MemoryFileSystem) {
  const out: Record<string, string> = {}
  for (const e of await fs.list()) if (e.kind === 'file' && !e.path.startsWith('.trash/')) out[e.path] = await fs.readText(e.path)
  return out
}

/** Appends a line in one step, the way an app's save lands all at once */
function typeNow(fs: MemoryFileSystem, path: string, line: string) {
  const files = (fs as unknown as { files: Map<string, { data: Uint8Array }> }).files
  const was = files.get(path)
  void fs.writeText(path, `${was ? new TextDecoder().decode(was.data) : ''}${line}\n`)
}

const linesOf = (text: string) => text.split('\n').filter(Boolean)

describe('sync model', () => {
  it('settles, converges and loses nothing, in any order of edits and syncs', async () => {
    /** Saves that landed in the middle of a sync, so the laws met the races they are about */
    let midway = 0
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 30 }), async (steps) => {
        const devs = await world()
        // Every device starts from the seed, so all three edit the same notes
        for (const d of devs) await d.engine.run()
        let typed = 0
        /** Lines typed, and the ones a device that had them took out on purpose */
        const live = new Set<string>()
        const removed = (text: string) => linesOf(text).forEach((l) => live.delete(l))
        for (const s of steps) {
          const { fs, engine } = devs[s.d]!
          const has = s.kind !== 'sync' && (await fs.exists(s.path))
          if (s.kind === 'sync') await engine.run()
          else if (s.kind === 'race') {
            const line = `L${typed++}`
            live.add(line)
            const type = () => typeNow(fs, s.path, line)
            const t = devs[s.d]!.typist
            t.at = s.at
            t.via = s.via
            t.typing = type
            await Promise.all([engine.run(), s.e === s.d ? null : devs[s.e]!.engine.run()])
            if (!t.typing) midway++
            // The sync finished before reaching that call: type now
            if (t.typing) {
              t.typing = null
              type()
            }
          } else if (s.kind === 'write') {
            if (has) removed(await fs.readText(s.path))
            const line = `L${typed++}`
            live.add(line)
            await fs.writeText(s.path, `${line}\n`)
          } else if (s.kind === 'append') {
            const line = `L${typed++}`
            live.add(line)
            await fs.writeText(s.path, `${has ? await fs.readText(s.path) : ''}${line}\n`)
          } else if (s.kind === 'delete' && has) {
            removed(await fs.readText(s.path))
            await fs.remove(s.path)
          } else if (s.kind === 'folder' && has && s.to !== s.path && !(await fs.exists(s.to))) await fs.rename(s.path, s.to)
          else if (s.kind === 'rename' && has && s.to !== s.path && !(await fs.exists(s.to))) await fs.rename(s.path, s.to)
        }

        // 1. Settles: rounds of sync on every device until one round moves nothing
        let quiet = false
        for (let round = 0; round < 6 && !quiet; round++) {
          quiet = true
          for (const { engine } of devs) {
            const r = await engine.run()
            if (r.pulled.length || r.pushed.length || r.conflicts.length || r.again) quiet = false
          }
        }
        expect(quiet, 'sync never went quiet').toBe(true)

        // 2. Converges
        const vaults = await Promise.all(devs.map((d) => notes(d.fs)))
        expect(vaults[1]).toEqual(vaults[0])
        expect(vaults[2]).toEqual(vaults[0])

        // 3. Loses nothing
        const kept = new Set(Object.values(vaults[0]!).flatMap(linesOf))
        const lost = [...live].filter((l) => !kept.has(l))
        expect(lost, 'lines typed and never removed are gone').toEqual([])
      }),
      { numRuns: RUNS, ...(FUZZ_SEED === undefined ? {} : { seed: FUZZ_SEED }) },
    )
    expect(midway).toBeGreaterThan(RUNS / 10)
  }, 600_000)
})
