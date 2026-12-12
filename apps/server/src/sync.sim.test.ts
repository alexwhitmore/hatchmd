/*
Sync, deterministically simulated (the FoundationDB way): three devices sync
at the same time against the real server, and one seed decides everything
else. Which device's call goes next, which answer comes back first, when a
save lands, when the network drops a request or loses the answer to one the
server already applied, when a device crashes in the middle of a sync and
starts over from what it had saved, and how far the clock moves (sometimes
not at all), on disks that keep modified times to the millisecond or, like
HFS+, to the second.

Nothing runs on its own: every server call, every answer and every file read
or write waits at a gate until the simulator picks it, so a failing seed
replays the same way every time. HATCH_SIM_SEED=<seed> reruns one, with its
trace.

Two of the devices belong to editors of a team vault (the owner and a member)
and the third to a viewer, who may read but never change it.

The laws, checked once the faults stop and every device has synced until
nothing moves:
1. Settles: a few rounds of sync go quiet.
2. Converges: the editors hold the same files, and so does the viewer, for
   every note it never typed in.
3. Loses nothing: every line an editor typed is still in some note, unless an
   editor who had that line removed it. Conflict copies count.
4. Viewers change nothing: no line typed on the viewer reaches an editor,
   and every one stays on the viewer's own device (its note, a copy beside
   it, or the trash).
5. Replays: the same seed gives the same trace.
6. The server's invariants hold for the whole vault (sync.ts integrity): one
   file per revision, history counted right, every version's bytes kept.

Run more seeds: HATCH_SIM_RUNS=500 npx vitest run apps/server/src/sync.sim.test.ts
*/
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAccountClient } from '@hatch/account'
import { httpSyncAccount, httpSyncApi, memoryBaseStore, memoryStateStore, SyncEngine, SyncError } from '../../../packages/sync/src/index.ts'
import { mergeText } from '../../../packages/text/src/index.ts'
import { MemoryFileSystem, type FileEntry } from '../../../packages/vault/src/index.ts'
import { createSyncStore } from './sync.ts'
import { API, testApp } from './testing.ts'

const RUNS = Number(process.env.HATCH_SIM_RUNS ?? 40)
const ONE = process.env.HATCH_SIM_SEED === undefined ? null : Number(process.env.HATCH_SIM_SEED)
const PATHS = ['A.md', 'B.md', 'F/C.md', 'F/D.md', 'G/E.md']
const SEED_FILES = { 'Home.md': 'home\n', 'A.md': 'a-seed\n', 'F/C.md': 'c-seed\n' }
const START = Date.UTC(2026, 11, 12)

/** A small seeded random source (mulberry32): the only randomness in a run */
function random(seed: number) {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return { next, int: (n: number) => Math.floor(next() * n), chance: (p: number) => next() < p }
}

/** Lets every promise chain that can move, move: work between gates is all in-process */
const tick = () =>
  new Promise<void>((r) => {
    setImmediate(r)
  })
const settle = async (busy: () => number) => {
  do await tick()
  while (busy() > 0)
  await tick()
}

const sha = (data: Uint8Array) => Promise.resolve(createHash('sha256').update(data).digest('hex'))
const linesOf = (text: string) => text.split('\n').filter(Boolean)

type Role = 'owner' | 'editor' | 'viewer'
interface Gate {
  dev: number
  gen: number
  label: string
  go: () => void
}

async function simulate(seed: number) {
  const rng = random(seed)
  const trace: string[] = []
  const gates: Gate[] = []
  let busy = 0
  let now = START
  vi.setSystemTime(now)

  // The server, two editors and a viewer of one team vault
  let store!: ReturnType<typeof createSyncStore>
  const app = await testApp(({ db, blobs }) => ({ sync: (store = createSyncStore(db, blobs)) }), { origin: 'http://localhost:5173' })
  const account = async (email: string) => {
    let token: string | null = null
    const client = createAccountClient({ baseUrl: API, fetch: app.fetch, tokens: { get: () => token, set: (v: string | null) => void (token = v) } })
    await client.signUpEmail('', email, 'password-1234')
    app.verify(email)
    return client
  }
  const alex = await account('alex@example.com')
  const sam = await account('sam@example.com')
  const vic = await account('vic@example.com')
  const vault = await httpSyncAccount(alex.request).create('Team')
  for (const [who, email, role] of [
    [sam, 'sam@example.com', 'editor'],
    [vic, 'vic@example.com', 'viewer'],
  ] as const) {
    const call = (method: string, path: string, body?: unknown) => alex.request(path, { method, ...(body ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) })
    expect((await call('POST', `/api/sync/vaults/${vault.id}/invites`, { email, role })).status).toBe(201)
    const invites = (await (await who.request('/api/sync/invites')).json()) as { invites: { id: string }[] }
    expect((await who.request(`/api/sync/invites/${invites.invites[0]!.id}/accept`, { method: 'POST' })).status).toBe(200)
  }

  const roles: Role[] = ['owner', 'editor', 'viewer']
  const devices = [alex, sam, vic].map((client, d) => {
    const fs = new MemoryFileSystem(d === 0 ? SEED_FILES : {})
    const dev = { d, fs, state: memoryStateStore(), bases: memoryBaseStore(), gen: 0, engine: null as SyncEngine | null, running: null as Promise<unknown> | null, typed: new Set<string>() }
    /** Waits until the simulator picks this step. A crash leaves it waiting forever, like the process it belonged to */
    const gate = (label: string) =>
      new Promise<void>((go) => {
        gates.push({ dev: d, gen: dev.gen, label, go })
      })
    const api = httpSyncApi(client.request, vault.id)
    const wrapped = Object.fromEntries(
      Object.entries(api).map(([name, fn]) => [
        name,
        async (...args: unknown[]) => {
          await gate(`${name} ${typeof args[0] === 'string' ? args[0] : ''}`)
          // The request never arrives
          if (rng.chance(faults.drop)) throw new SyncError('The network dropped the request', 0)
          busy++
          let answer: unknown
          try {
            answer = await (fn as (...a: unknown[]) => Promise<unknown>)(...args)
          } finally {
            busy--
          }
          // The server did it, but the answer is lost on the way back
          if (rng.chance(faults.lose)) throw new SyncError('The network lost the answer', 0)
          await gate(`${name} answer`)
          return answer
        },
      ]),
    ) as unknown as typeof api
    const disk = new Proxy(fs, {
      get(t, key, receiver) {
        const v: unknown = Reflect.get(t, key, receiver)
        if (typeof v !== 'function') return v
        // The second device's disk keeps modified times to the second, like HFS+ (FAT and exFAT keep two)
        if (key === 'list' && d === 1)
          return async (...args: unknown[]) => (await (v as (...a: unknown[]) => Promise<FileEntry[]>).apply(t, args)).map((e) => ({ ...e, mtime: Math.floor(e.mtime / 1000) * 1000 }))
        if (!['readBinary', 'writeBinary', 'writeText', 'rename', 'remove'].includes(String(key))) return v.bind(t)
        // A read waits its turn, then reads. A write happens when it is called, and the engine waits for its
        // turn after: it checks a file is unchanged and writes in the same tick, so only a program outside
        // the app could save in between, in the moment the disk takes (no file system offers compare-and-swap)
        if (key === 'readBinary')
          return async (...args: unknown[]) => {
            await gate(`${String(key)} ${String(args[0])}`)
            return (v as (...a: unknown[]) => unknown).apply(t, args)
          }
        return async (...args: unknown[]) => {
          const done: unknown = await (v as (...a: unknown[]) => unknown).apply(t, args)
          await gate(`${String(key)} ${String(args[0])}`)
          return done
        }
      },
    })
    const start = () => {
      dev.engine = new SyncEngine({ fs: disk, api: wrapped, state: dev.state, device: `D${d}`, hash: sha, readOnly: roles[d] === 'viewer', merge: { bases: dev.bases, text: mergeText } })
    }
    start()
    return Object.assign(dev, { start })
  })
  const faults = { drop: 0.03, lose: 0.03, crash: 0.01 }

  /** Server errors met on the way: there must be none */
  const serverErrors: string[] = []
  /** Every line typed on the viewer: kept on the viewer's own device, in its note, a copy or the trash */
  const viewerLines = new Set<string>()
  /** Every line typed on an editor that is still meant to be somewhere */
  const live = new Set<string>()
  let typed = 0
  // Lines are all one length, so writing one over another keeps the file's size: a change only a hash, not the size, can see
  const editorLine = (d: number) => `L${String(typed++).padStart(3, '0')}${roles[d] === 'viewer' ? 'v' : ''}`

  const type = async (d: number) => {
    const dev = devices[d]!
    const path = PATHS[rng.int(PATHS.length)]!
    const has = await dev.fs.exists(path)
    const what = rng.int(11)
    const line = editorLine(d)
    const viewer = roles[d] === 'viewer'
    const removed = async () => {
      if (!viewer) for (const l of linesOf(await dev.fs.readText(path))) live.delete(l)
    }
    if (what < 6) {
      await dev.fs.writeText(path, `${has ? await dev.fs.readText(path) : ''}${line}\n`)
      if (viewer) {
        dev.typed.add(path)
        viewerLines.add(line)
      } else live.add(line)
      trace.push(`D${d} types ${line} into ${path}`)
    } else if (what < 7 && has && !viewer) {
      // A fix to the last line: the file keeps its size, so only its hash shows the change
      const lines = linesOf(await dev.fs.readText(path))
      const last = lines.pop()
      if (last !== undefined) live.delete(last)
      live.add(line)
      await dev.fs.writeText(path, `${[...lines, line].join('\n')}\n`)
      trace.push(`D${d} changes the last line of ${path} to ${line}`)
    } else if (what < 8 && !viewer) {
      if (has) await removed()
      await dev.fs.writeText(path, `${line}\n`)
      live.add(line)
      trace.push(`D${d} writes ${path} over with ${line}`)
    } else if (what < 9 && has && !viewer) {
      await removed()
      await dev.fs.remove(path)
      trace.push(`D${d} deletes ${path}`)
    } else if (has && !viewer) {
      const to = PATHS[rng.int(PATHS.length)]!
      if (to !== path && !(await dev.fs.exists(to))) {
        await dev.fs.rename(path, to)
        trace.push(`D${d} renames ${path} to ${to}`)
      }
    }
  }

  const runSync = (d: number) => {
    const dev = devices[d]!
    const gen = dev.gen
    trace.push(`D${d} syncs`)
    dev.running = dev
      .engine!.run()
      .then(
        () => trace.push(`D${d} synced`),
        (e: unknown) => {
          trace.push(`D${d} sync failed: ${e instanceof Error ? e.message : String(e)}`)
          // The network's faults are expected. A server error never is: an invariant broke, or a bug
          if (e instanceof SyncError && e.status >= 500) serverErrors.push(`D${d}: ${e.message}`)
        },
      )
      .finally(() => {
        if (dev.gen === gen) dev.running = null
      })
  }

  // -- the run: one random event per step --------------------------------------------
  const STEPS = 160
  for (let step = 0; step < STEPS; step++) {
    // The clock: often still (a coarse disk clock), sometimes a few ms, sometimes seconds
    const tick = rng.int(10)
    now += tick < 4 ? 0 : tick < 8 ? 1 + rng.int(5) : 1000 + rng.int(3000)
    vi.setSystemTime(now)
    const r = rng.next()
    if (r < 0.15) await type(rng.int(3))
    else if (r < 0.3) {
      const d = rng.int(3)
      if (!devices[d]!.running) runSync(d)
    } else if (r < 0.3 + faults.crash) {
      const d = rng.int(3)
      const dev = devices[d]!
      if (dev.running) {
        // The app quits mid-sync: everything it was waiting on is gone, and it starts again from its saved state
        dev.gen++
        dev.running = null
        for (let i = gates.length - 1; i >= 0; i--) if (gates[i]!.dev === d) gates.splice(i, 1)
        dev.start()
        trace.push(`D${d} crashes`)
      }
    } else if (gates.length) {
      const g = gates.splice(rng.int(gates.length), 1)[0]!
      trace.push(`D${g.dev} ${g.label}`)
      g.go()
    }
    await settle(() => busy)
  }

  // -- heal: no more faults or typing, everyone's syncs finish ----------------------
  faults.drop = 0
  faults.lose = 0
  const drain = async () => {
    while (gates.length || devices.some((d) => d.running !== null)) {
      if (gates.length) gates.shift()!.go()
      await settle(() => busy)
    }
  }
  await drain()
  // 1. Settles
  let quiet = false
  for (let round = 0; round < 8 && !quiet; round++) {
    quiet = true
    for (const dev of devices) {
      let report: Awaited<ReturnType<SyncEngine['run']>> | null = null
      let failed: unknown = null
      void dev.engine!.run().then(
        (r) => {
          report = r
        },
        (e: unknown) => {
          failed = e ?? 'failed'
        },
      )
      while (!report) {
        if (failed) throw new Error(`a sync failed after the faults stopped (seed ${seed}): ${failed instanceof Error ? failed.message : JSON.stringify(failed)}`)
        if (gates.length) gates.shift()!.go()
        await settle(() => busy)
      }
      const r = report as Awaited<ReturnType<SyncEngine['run']>>
      if (r.pulled.length || r.pushed.length || r.conflicts.length || r.again) quiet = false
    }
  }
  const vaults = await Promise.all(devices.map((d) => notes(d.fs)))
  const viewerDisk = new Set(Object.values(await notes(devices[2]!.fs, true)).flatMap(linesOf))
  return {
    serverErrors,
    viewerLost: [...viewerLines].filter((l) => !viewerDisk.has(l)),
    trace,
    quiet,
    vaults,
    live,
    viewerTyped: devices[2]!.typed,
    broken: await store.integrity(vault.id),
  }
}

/** Every note by path, outside the trash unless `trash` */
async function notes(fs: MemoryFileSystem, trash = false) {
  const out: Record<string, string> = {}
  for (const e of await fs.list()) if (e.kind === 'file' && (trash || !e.path.startsWith('.trash/'))) out[e.path] = await fs.readText(e.path)
  return out
}

function checkLaws(seed: number, r: Awaited<ReturnType<typeof simulate>>) {
  const where = `seed ${seed} (HATCH_SIM_SEED=${seed} replays it)\n${r.trace.slice(-60).join('\n')}`
  expect(r.quiet, `sync never went quiet, ${where}`).toBe(true)
  const [owner, editor, viewer] = r.vaults as [Record<string, string>, Record<string, string>, Record<string, string>]
  expect(editor, `editors differ, ${where}`).toEqual(owner)
  const untouched = (v: Record<string, string>) => Object.fromEntries(Object.entries(v).filter(([p]) => !r.viewerTyped.has(p) && !/ \(conflict [^)]* D2\)( \d+)?\.md$/.test(p)))
  expect(untouched(viewer), `the viewer differs from the editors, ${where}`).toEqual(untouched(owner))
  const kept = new Set(Object.values(owner).flatMap(linesOf))
  expect(
    [...r.live].filter((l) => !kept.has(l)),
    `lines typed and never removed are gone, ${where}`,
  ).toEqual([])
  expect(
    [...kept].filter((l) => l.endsWith('v')),
    `a viewer's lines reached the editors, ${where}`,
  ).toEqual([])
  expect(r.viewerLost, `lines typed on the viewer are gone from its own device, ${where}`).toEqual([])
  expect(r.serverErrors, `the server failed, ${where}`).toEqual([])
  // 6. The server's own invariants hold for the whole vault (invariant.ts)
  expect(r.broken, `server invariants broke, ${where}`).toEqual([])
}

describe('sync simulation', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }))
  afterEach(() => void vi.useRealTimers())

  it('settles, converges, loses nothing and keeps viewers out, under any schedule and faults', async () => {
    const seeds = ONE === null ? Array.from({ length: RUNS }, (_, i) => 20261212 + i) : [ONE]
    let crashes = 0
    let lost = 0
    for (const seed of seeds) {
      const r = await simulate(seed)
      if (ONE !== null) console.log(r.trace.join('\n'))
      checkLaws(seed, r)
      crashes += r.trace.filter((t) => t.endsWith('crashes')).length
      lost += r.trace.filter((t) => t.includes('lost the answer')).length
    }
    // A simulation that never met the faults it is about proves nothing (one replayed seed need not meet them)
    expect(ONE !== null || (crashes > 0 && lost > RUNS / 2), `${crashes} crashes and ${lost} lost answers in ${RUNS} runs`).toBe(true)
  }, 600_000)

  it('replays: the same seed gives the same trace', async () => {
    const a = await simulate(7)
    const b = await simulate(7)
    expect(b.trace).toEqual(a.trace)
  }, 120_000)
})
