#!/usr/bin/env -S npx tsx
/**
 * hatch-runner: runs a vault's routines with the laptop closed.
 *
 *   hatch-runner [--config runner.json]            run every minute until stopped
 *   hatch-runner once                              one pass, then exit
 *   hatch-runner list                              each routine and whether it's approved
 *   hatch-runner approve <id...> | --all           approve routines as they are now
 *
 * A routine runs only after it's approved here, and an edit to its file needs
 * approving again, so nothing that syncs into the vault runs on its own.
 */
import { getPublic } from '@hatch/net'
import { NodeFileSystem } from '@hatch/vault/node'
import { readConfig } from './config.ts'
import { keyReader } from './keys.ts'
import { createRunner, type Get } from './runner.ts'
import { stateStore } from './state.ts'

const TICK_MS = 60_000
// Routines keep their own time zones (localDate); a runner in UTC has no daylight-saving gaps to skew them
process.env.TZ = 'UTC'
const LIMIT = 1_000_000
const get: Get = (url, o) =>
  getPublic(url, { headers: o.headers, keyed: o.keyed, maxBytes: LIMIT }).then(({ status, text, cut }) => {
    if (cut) throw new Error(`${new URL(url).host} answered with more than 1 MB, the most a routine reads.`)
    return { status, text }
  })

const args = process.argv.slice(2)
const flag = args.indexOf('--config')
const configPath = flag >= 0 ? args.splice(flag, 2)[1] : (process.env.HATCH_RUNNER_CONFIG ?? 'runner.json')
const [command = 'run', ...rest] = args

const say = (line: string) => process.stdout.write(`${line}\n`)
const stamp = (line: string) => say(`${new Date().toISOString()} ${line}`)

async function main() {
  if (!configPath) throw new Error('--config needs a path to runner.json.')
  const config = readConfig(configPath)
  const runner = createRunner({ config, fs: new NodeFileSystem(config.vault), state: stateStore(config.data), now: () => new Date(), get, readKey: keyReader(config), log: stamp })

  if (command === 'list') {
    const all = await runner.list()
    if (!all.length) say('No routines yet. They live in .hatch/routines/ in the vault.')
    for (const r of all) say(`${r.id}  ${r.problems.length ? `has problems: ${r.problems[0]}` : r.approved ? 'approved' : 'waiting for approval'}  (${r.name})`)
    return
  }
  if (command === 'approve') {
    if (!rest.length) throw new Error('Say which routines to approve, or --all.')
    const done = await runner.approve(rest.includes('--all') ? 'all' : rest)
    say(done.length ? `Approved ${done.join(', ')}.` : 'Nothing to approve. Check the ids with hatch-runner list.')
    return
  }
  if (command === 'once') {
    await runner.tick()
    return
  }
  if (command !== 'run') throw new Error(`"${command}" isn't a command. Try run, once, list or approve.`)

  stamp(`running ${config.vault}`)
  let running: Promise<void> | null = null
  const pass = () => {
    running ??= runner
      .tick()
      .then(
        () => {},
        (e: unknown) => void stamp(`pass failed: ${e instanceof Error ? e.message : String(e)}`),
      )
      .finally(() => {
        running = null
      })
    return running
  }
  await pass()
  const timer = setInterval(() => void pass(), TICK_MS)
  // A pass in flight finishes first, so notes it wrote are recorded as seen before the runner stops
  const stop = () => {
    clearInterval(timer)
    void (running ?? Promise.resolve()).then(() => {
      stamp('stopped')
      process.exit(0)
    })
  }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
}

main().catch((e: unknown) => {
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`)
  process.exit(1)
})
