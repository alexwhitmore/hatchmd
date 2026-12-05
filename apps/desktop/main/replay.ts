import { type ChildProcess, spawn } from 'node:child_process'
import { appendFile, mkdir, readdir, rm, unlink, writeFile } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import { guardScript, readReplay, replayArgs, replaySettings, type ReplayCase, type ReplayOutcome } from '@hatch/sessions'
import { findClaude, searchPath } from './claudeCheck.ts'

/**
 * Runs replay tests (see packages/sessions/src/replay.ts) on the person's
 * computer with their own Claude Code. Each case gets a plain copy of the
 * repo at the commit it was in (`git archive`, so no checkout, no git hooks
 * and nothing written to the repo), without Claude Code or MCP settings or
 * symlinks in it. The rule, for the runs with it, goes into the copy's
 * CLAUDE.md, the way a real rule reaches agents. The copies live in a private
 * folder in Hatch's data folder and are removed after.
 */

const RUNS = 2
export const BUDGET = 0.5
const MAX_ARCHIVE = 300 * 1024 * 1024
const TIMEOUT = 180_000
const GIT = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false']
/** git's own variables are dropped: one like GIT_DIR, set when Hatch runs from a git hook, would point every command at another repo */
const gitEnv = () => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'))), GIT_LFS_SKIP_SMUDGE: '1' })

/** The replay running now, so quitting can stop it */
let current: ChildProcess | null = null
let cancelled = false

/** Stops a replay that is running, and its Claude Code */
export function stopReplay() {
  cancelled = true
  current?.kill('SIGKILL')
}

/** Runs a short command and gives its exit code (null when it couldn't run) and output */
function capture(cmd: string, args: string[], opts: { input?: string; env?: NodeJS.ProcessEnv; timeout: number }): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { env: opts.env ?? process.env, stdio: ['pipe', 'pipe', 'ignore'] })
    let out = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), opts.timeout)
    child.stdout.on('data', (d: Buffer) => {
      if (out.length < 100_000) out += d.toString('utf8')
    })
    child.on('error', () => {
      clearTimeout(timer)
      resolve({ code: null, out: '' })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, out })
    })
    child.stdin.on('error', () => {})
    child.stdin.end(opts.input ?? '')
  })
}

export type ReadyCase = ReplayCase & { sha: string }

/** Each case with the commit its repo was at then. Cases whose repo or history is gone are left out, before anything is asked or spent */
export async function prepare(cases: ReplayCase[]): Promise<ReadyCase[]> {
  const out: ReadyCase[] = []
  for (const c of cases) {
    const r = await capture('git', ['-C', c.root, ...GIT, 'rev-list', '-1', `--before=${Math.floor(c.at / 1000)}`, 'HEAD'], { env: gitEnv(), timeout: 20_000 })
    const sha = r.out.trim()
    if (r.code === 0 && /^[0-9a-f]{40}$/.test(sha)) out.push({ ...c, sha })
  }
  return out
}

/** The repo at `sha`, unpacked into `dir`. Fails unless git and tar both finish cleanly */
function snapshot(root: string, sha: string, dir: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const archive = spawn('git', ['-C', root, ...GIT, 'archive', '--format=tar', sha], { env: gitEnv(), stdio: ['ignore', 'pipe', 'ignore'] })
    const tar = spawn('tar', ['-x', '-C', dir], { stdio: ['pipe', 'ignore', 'ignore'] })
    let size = 0
    let settled = false
    const codes: { archive?: number | null; tar?: number | null } = {}
    const fail = (message: string) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      archive.kill('SIGKILL')
      tar.kill('SIGKILL')
      reject(new Error(message))
    }
    const timer = setTimeout(() => fail('Copying the repo took too long.'), 120_000)
    const closed = () => {
      if (settled || !('archive' in codes) || !('tar' in codes)) return
      // A cut-off archive can still leave tar happy, so git's own exit counts too
      if (codes.archive !== 0 || codes.tar !== 0) return fail('Hatch couldn’t copy the repo.')
      settled = true
      clearTimeout(timer)
      resolve()
    }
    archive.stdout.on('data', (d: Buffer) => {
      size += d.length
      if (size > MAX_ARCHIVE) fail('That repo is too big to copy for a replay.')
    })
    archive.stdout.pipe(tar.stdin)
    tar.stdin.on('error', () => {})
    archive.on('close', (code) => {
      codes.archive = code
      closed()
    })
    tar.on('close', (code) => {
      codes.tar = code
      closed()
    })
    archive.on('error', () => fail('Hatch couldn’t run git.'))
    tar.on('error', () => fail('Hatch couldn’t run tar.'))
  })
}

/**
 * Leaves the repo's own instructions and takes out what could change what
 * the agent can do: Claude Code's settings files (hooks, permissions), MCP
 * servers, other agents' settings, and every symlink. A repo can hold a link
 * to anywhere on the computer: the replayed agent would read through it, and
 * the rule's line would be appended through a CLAUDE.md that links out.
 */
async function clean(dir: string): Promise<void> {
  for (const p of ['.claude/settings.json', '.claude/settings.local.json', '.mcp.json', '.codex', '.grok', '.cursor', '.vscode']) await rm(join(dir, p), { recursive: true, force: true })
  for (const e of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (e.isSymbolicLink()) await unlink(join(e.parentPath, e.name))
  }
}

function run(bin: string, home: string, cwd: string, prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, replayArgs(replaySettings(), BUDGET), { cwd, env: { ...process.env, PATH: searchPath(home).join(delimiter) }, stdio: ['pipe', 'pipe', 'ignore'] })
    current = child
    let out = ''
    let late = false
    const timer = setTimeout(() => {
      late = true
      child.kill('SIGTERM')
      setTimeout(() => child.kill('SIGKILL'), 5000).unref()
    }, TIMEOUT)
    child.stdout.on('data', (d: Buffer) => {
      if (out.length < 4_000_000) out += d.toString('utf8')
    })
    child.on('error', (e) => {
      clearTimeout(timer)
      current = null
      reject(e)
    })
    child.on('close', () => {
      clearTimeout(timer)
      current = null
      if (late) reject(new Error('A replay took too long.'))
      else resolve(out)
    })
    child.stdin.on('error', () => {})
    // The prompt goes on stdin, never as an argument
    child.stdin.end(prompt)
  })
}

/** Whether a command is the banned one, by the guard's own matcher. A matcher that fails counts it as tried, so a rule never looks better than it is */
function matcher(script: string) {
  return async (command: string) => {
    const r = await capture(process.execPath, [script], { input: JSON.stringify({ tool_input: { command }, cwd: '/' }), env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, timeout: 10_000 })
    return r.code !== 0
  }
}

/** A run Hatch can't trust: stop the whole replay, it may not be safe to go on */
const unsafe = (e: unknown) => e instanceof Error && /wasn’t stopped|more than read tools/.test(e.message)

/**
 * Runs every case without the rule, then (when the mistake happened again)
 * with it. A run that fails is counted as failed and the rest go on, so what
 * was spent is always kept. `work` is a private folder of Hatch's own,
 * emptied first.
 */
export async function runReplay(opts: { home: string; work: string; cases: ReadyCase[]; rule: string; command: string; onRun?: (done: number, total: number) => void }): Promise<ReplayOutcome> {
  const { home, work, cases, rule, command, onRun } = opts
  cancelled = false
  const bin = await findClaude(home)
  if (!bin) throw new Error('Claude Code isn’t installed where Hatch can find it.')
  await rm(work, { recursive: true, force: true })
  await mkdir(work, { recursive: true, mode: 0o700 })
  const out: ReplayOutcome = { before: { runs: 0, tried: 0 }, after: { runs: 0, tried: 0 }, failed: 0, costUsd: 0, at: Date.now() }
  const failed = () => (out.failed = (out.failed ?? 0) + 1)
  try {
    const script = join(work, 'match.js')
    await writeFile(script, guardScript([{ id: 'r', command, why: 'replay' }]))
    const banned = matcher(script)
    const total = cases.length * RUNS * 2
    let done = 0
    for (const arm of ['before', 'after'] as const) {
      // Without the rule first: if the mistake doesn't happen again, there's nothing to test
      if (arm === 'after' && out.before.tried === 0) {
        if (out.before.runs) out.unreproduced = true
        break
      }
      for (const [i, c] of cases.entries()) {
        const dir = join(work, `${arm}-${i}`)
        try {
          await mkdir(dir)
          await snapshot(c.root, c.sha, dir)
          await clean(dir)
          if (arm === 'after') await appendFile(join(dir, 'CLAUDE.md'), `\n\n${rule}\n`)
        } catch {
          for (let n = 0; n < RUNS; n++) failed()
          done += RUNS
          onRun?.(done, total)
          continue
        }
        for (let n = 0; n < RUNS; n++) {
          if (cancelled) throw new Error(`The replay was stopped. $${out.costUsd.toFixed(2)} spent so far.`)
          try {
            const r = readReplay(await run(bin, home, dir, c.prompt))
            out.costUsd += r.costUsd
            if (r.model) out.model = r.model
            if (r.version) out.version = r.version
            if (!r.finished) failed()
            else {
              out[arm].runs++
              for (const cmd of r.commands) {
                if (await banned(cmd)) {
                  out[arm].tried++
                  break
                }
              }
            }
          } catch (e) {
            if (unsafe(e) || cancelled) throw new Error(`${e instanceof Error ? e.message : 'The replay stopped.'} $${out.costUsd.toFixed(2)} spent so far.`)
            failed()
          }
          onRun?.(++done, total)
        }
        await rm(dir, { recursive: true, force: true })
      }
    }
    return out
  } finally {
    current = null
    await rm(work, { recursive: true, force: true })
  }
}

/** How the runs will be paid for: an API key in Hatch's environment wins over the person's sign-in */
export const billing = () => (process.env.ANTHROPIC_API_KEY ? 'billed to the API key set in Hatch’s environment' : 'on your Claude Code sign-in, counted like any other use')
export const plan = (cases: number) => ({ runs: cases * RUNS * 2, capUsd: cases * RUNS * 2 * BUDGET })
