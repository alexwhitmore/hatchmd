import { spawn } from 'node:child_process'
import { access, constants, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { checkPrompt, readChecks, type Correction, type CorrectionCheck } from '@hatch/sessions'

/**
 * Runs the person's own Claude Code headless (`claude -p`) to check a look's
 * suggestions (see packages/sessions/src/check.ts). It uses their sign-in, as
 * if they had typed the prompt. Hatch never reads their sign-in files: Claude
 * Code does that itself.
 *
 * The quotes come from transcripts, so the run must be able to do nothing
 * but answer. Allow-nothing flags, not a list of tools to block, since the
 * CLI gains tools often:
 *
 * - `--tools ""`: no built-in tool at all
 * - `--strict-mcp-config`: none of the person's MCP servers start
 * - `--setting-sources ""`: no settings, so none of their hooks run
 * - `--disable-slash-commands`: no skills or commands
 * - `--no-session-persistence`: the check isn't saved as a session (Hatch would read it back)
 * - `--system-prompt`: a short prompt in place of the agent's, which is cheaper
 *
 * It reads Claude Code's start message and stops the run if any tool or MCP
 * server is there anyway. It runs in an empty temporary folder.
 */

/** Folders Claude Code is installed into. A desktop app on macOS starts with a short PATH, so these are looked in too */
const extraDirs = (home: string) => [join(home, '.claude', 'local'), join(home, '.local', 'bin'), join(home, '.npm-global', 'bin'), '/opt/homebrew/bin', '/usr/local/bin']
export const searchPath = (home: string) => [...(process.env.PATH ?? '').split(delimiter).filter(Boolean), ...extraDirs(home)]

export const findClaude = (home: string) => findBin(home, 'claude')

/** An agent's CLI on the usual paths, or null */
export async function findBin(home: string, name: string): Promise<string | null> {
  if (process.platform === 'win32') return null
  for (const dir of searchPath(home)) {
    const bin = join(dir, name)
    try {
      await access(bin, constants.X_OK)
      return bin
    } catch {}
  }
  return null
}

export const CHECK_ARGS = [
  '-p',
  '--output-format',
  'stream-json',
  '--verbose',
  '--max-turns',
  '1',
  '--tools',
  '',
  '--strict-mcp-config',
  '--setting-sources',
  '',
  '--disable-slash-commands',
  '--no-session-persistence',
  '--system-prompt',
  'You review suggested rules for coding agents and answer with JSON only.',
]

/**
 * The answer from Claude Code's stream, after checking its start message:
 * no tools and no MCP servers, or the run doesn't count. Exported for tests
 */
export function answerFrom(stream: string): string {
  let safe = false
  for (const line of stream.split('\n')) {
    let r: Record<string, unknown>
    try {
      r = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    if (r.type === 'system' && r.subtype === 'init') {
      const none = (v: unknown) => Array.isArray(v) && v.length === 0
      safe = none(r.tools) && (r.mcp_servers === undefined || none(r.mcp_servers))
      if (!safe) throw new Error('Claude Code started with tools turned on, so Hatch stopped the check.')
    }
    if (r.type === 'result') {
      if (!safe) throw new Error('Claude Code didn’t say which tools it had, so Hatch ignored its answer.')
      return JSON.stringify({ result: r.result, is_error: r.is_error })
    }
  }
  throw new Error('Claude Code didn’t answer.')
}

export async function checkWithClaude(home: string, list: Correction[]): Promise<Map<string, CorrectionCheck>> {
  const bin = await findClaude(home)
  if (!bin) throw new Error('Claude Code isn’t installed where Hatch can find it.')
  const cwd = await mkdtemp(join(tmpdir(), 'hatch-check-'))
  try {
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(bin, CHECK_ARGS, { cwd, env: { ...process.env, PATH: searchPath(home).join(delimiter) }, stdio: ['pipe', 'pipe', 'pipe'] })
      let out = ''
      let err = ''
      const stop = () => {
        child.kill('SIGTERM')
        setTimeout(() => child.kill('SIGKILL'), 5000).unref()
      }
      const timer = setTimeout(() => {
        stop()
        reject(new Error('Claude Code took too long to answer.'))
      }, 180_000)
      child.stdout.on('data', (d: Buffer) => {
        if (out.length < 2_000_000) out += d.toString('utf8')
      })
      child.stderr.on('data', (d: Buffer) => {
        if (err.length < 4000) err += d.toString('utf8')
      })
      child.on('error', (e) => {
        clearTimeout(timer)
        reject(e)
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        if (code === 0) resolve(out)
        else reject(new Error(/\b(?:log ?in|sign(?:ed)? in|not authenticated|unauthorized)\b/i.test(err) ? 'Claude Code isn’t signed in. Run claude once to sign in.' : 'Claude Code couldn’t run the check.'))
      })
      child.stdin.end(checkPrompt(list))
    })
    return readChecks(answerFrom(output), list)
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}
