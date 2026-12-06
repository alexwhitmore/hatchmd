/**
 * One pass over a vault's routines: read each file, check it, and run the ones
 * that are approved and due. The CLI calls `tick` every minute. Everything
 * that touches the outside (the clock, the network, the runner's state) comes
 * in through `RunnerDeps`, so tests drive it with a fake clock and fetch.
 */
import { createHash } from 'node:crypto'
import { checkRoutine, isDue, ROUTINES_DIR, RoutineError, runRoutine, type Fetched, type Routine } from '@hatch/routines'
import type { FileSystem } from '@hatch/vault'
import { Vault } from '@hatch/vault'
import type { RunnerConfig } from './config.ts'
import type { StateStore } from './state.ts'

export const STATUS_FILE = `${ROUTINES_DIR}/status.json`

export type RoutineStatus =
  | { state: 'waiting for approval'; name: string }
  | { state: 'has problems'; name: string; problem: string }
  | { state: 'approved'; name: string }
  | { state: 'ok'; name: string; since: string }
  | { state: 'failed'; name: string; problem: string; since: string }

export interface Listed {
  id: string
  name: string
  hash: string
  approved: boolean
  problems: string[]
  routine: Routine | null
}

/** GET a public https address, with headers. `keyed` when a key is in the headers. */
export type Get = (url: string, o: { headers: Record<string, string>; keyed: boolean }) => Promise<Fetched>

export interface RunnerDeps {
  config: RunnerConfig
  fs: FileSystem
  state: StateStore
  now: () => Date
  get: Get
  /** Reads a key's value: its environment variable or file */
  readKey: (name: string) => string | null
  log?: (line: string) => void
}

/** A map's own entry: routine ids and key names like "constructor" aren't the prototype's */
const own = <T>(map: Record<string, T>, key: string): T | undefined => (Object.hasOwn(map, key) ? map[key] : undefined)

export const hashOf = (source: string) => createHash('sha256').update(source).digest('hex')

export function createRunner(d: RunnerDeps) {
  const log = d.log ?? (() => {})

  /** Every routine file, checked */
  const list = async (): Promise<Listed[]> => {
    const approved = d.state.read().approved
    const files = (await d.fs.list(ROUTINES_DIR).catch(() => [])).filter((e) => /^\.hatch\/routines\/[^/]+\.ya?ml$/.test(e.path)).toSorted((a, b) => a.path.localeCompare(b.path))
    const out: Listed[] = []
    for (const f of files) {
      const id = f.path
        .split('/')
        .pop()!
        .replace(/\.ya?ml$/, '')
      const source = await d.fs.readText(f.path).catch(() => '')
      const hash = hashOf(source)
      // foo.yml and foo.yaml would share an id and its approval: neither runs until one goes
      if (out.some((o) => o.id === id)) {
        const twice = [`Both ${id}.yml and ${id}.yaml exist. Keep one.`]
        for (const o of out.filter((o) => o.id === id)) Object.assign(o, { routine: null, approved: false, problems: twice })
        out.push({ id, name: id, hash, approved: false, problems: twice, routine: null })
        continue
      }
      const { routine, problems } = checkRoutine(id, source)
      out.push({ id, name: routine?.name ?? id, hash, approved: own(approved, id) === hash, problems, routine })
    }
    return out
  }

  /** The fetch port: a key goes only to the hosts runner.json allows for it */
  const fetch = async (url: string, o: { key?: string }): Promise<Fetched> => {
    const headers: Record<string, string> = { accept: 'application/json, application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8' }
    if (o.key) {
      const spec = own(d.config.keys, o.key)
      if (!spec) throw new RoutineError(`There's no key named "${o.key}" on this runner. Add it to runner.json.`)
      const host = new URL(url).hostname.toLowerCase()
      if (!spec.hosts.includes(host)) throw new RoutineError(`The key "${o.key}" may only go to ${spec.hosts.join(', ')}, not ${host}.`)
      const value = d.readKey(o.key)
      if (!value) throw new RoutineError(`The key "${o.key}" is set up but has no value on this runner.`)
      const header = spec.header ?? 'Authorization'
      headers[header.toLowerCase()] = `${spec.prefix ?? (header.toLowerCase() === 'authorization' ? 'Bearer ' : '')}${value}`
    }
    return d.get(url, { headers, keyed: !!o.key })
  }

  const writeStatus = async (status: Record<string, RoutineStatus>) => {
    const next = `${JSON.stringify({ routines: status }, null, 2)}\n`
    const current = await d.fs.readText(STATUS_FILE).catch(() => null)
    // A vault with no routines gets no status file
    if (current === null && !Object.keys(status).length) return
    if (current !== next) await d.fs.writeText(STATUS_FILE, next)
  }

  /** Runs what's approved and due. Returns the ids it ran. */
  const tick = async (): Promise<string[]> => {
    const routines = await list()
    const prior: Record<string, RoutineStatus> = await d.fs
      .readText(STATUS_FILE)
      .then((t) => (JSON.parse(t) as { routines?: Record<string, RoutineStatus> }).routines ?? {})
      .catch(() => ({}))
    const status: Record<string, RoutineStatus> = {}
    const ran: string[] = []
    // Opened once a routine is due, and once a pass
    let vault: Vault | null = null
    for (const r of routines) {
      if (!r.routine) {
        status[r.id] = { state: 'has problems', name: r.name, problem: r.problems[0] ?? 'It couldn’t be read.' }
        continue
      }
      if (!r.approved) {
        status[r.id] = { state: 'waiting for approval', name: r.name }
        continue
      }
      const s = d.state.read()
      const lastRun = own(s.lastRun, r.id)
      const last = lastRun ? new Date(lastRun) : null
      const now = d.now()
      const before = own(prior, r.id)
      if (!isDue(r.routine.schedule, last, now, r.routine.timezone)) {
        // Not due: keep what the last run said, or say it's approved and hasn't run yet
        status[r.id] = (before?.state === 'ok' || before?.state === 'failed') && before.name === r.name ? before : { state: 'approved', name: r.name }
        continue
      }
      // Count the run as started before it runs, so a routine that keeps failing waits for its next turn
      d.state.write({ ...s, lastRun: { ...s.lastRun, [r.id]: now.toISOString() } })
      vault ??= await Vault.open(d.fs, 'vault')
      const result = await runRoutine(r.routine, {
        vault,
        now: d.now,
        fetch,
        load: (id) => Promise.resolve(own(d.state.read().seen, id) ?? null),
        save: (id, seen) => {
          const cur = d.state.read()
          d.state.write({ ...cur, seen: { ...cur.seen, [id]: seen } })
          return Promise.resolve()
        },
      })
      ran.push(r.id)
      if (result.ok) {
        log(`${r.id}: ok, wrote ${result.wrote.length ? result.wrote.join(', ') : 'nothing new'}`)
        // Only a change of state touches the vault, so a quiet run wakes no other device
        status[r.id] = before?.state === 'ok' && before.name === r.name ? before : { state: 'ok', name: r.name, since: now.toISOString() }
      } else {
        log(`${r.id}: failed, ${result.problem ?? 'unknown problem'}`)
        status[r.id] = before?.state === 'failed' && before.problem === result.problem ? before : { state: 'failed', name: r.name, problem: result.problem ?? 'It stopped.', since: now.toISOString() }
      }
    }
    await writeStatus(status)
    return ran
  }

  /** Approve routines by id, or every one without problems. Returns what was approved. */
  const approve = async (ids: string[] | 'all'): Promise<string[]> => {
    const routines = await list()
    const s = d.state.read()
    const done: string[] = []
    for (const r of routines) {
      if (ids !== 'all' && !ids.includes(r.id)) continue
      if (!r.routine) continue
      s.approved[r.id] = r.hash
      done.push(r.id)
    }
    // Approvals of files that are gone go too
    const present = new Set(routines.map((r) => r.id))
    for (const id of Object.keys(s.approved)) if (!present.has(id)) delete s.approved[id]
    d.state.write(s)
    return done
  }

  return { list, tick, approve, fetch }
}
