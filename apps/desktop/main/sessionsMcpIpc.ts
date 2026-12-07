import type { IpcMainInvokeEvent } from 'electron'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { lstat, mkdir, rename, writeFile } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import { findBin, findClaude, searchPath } from './claudeCheck.ts'
import type { Handle } from './sessions.ts'

/**
 * The switch for the sessions search MCP server. Turning it on adds it to
 * every Claude Code account with Claude Code's own `claude mcp add --scope
 * user`, so Hatch never reads or writes `~/.claude.json` itself, and to Codex
 * with `codex mcp add`. Hatch keeps where it added it in `mcp.json`.
 */

const NAME = 'hatch-sessions'
const quote = (p: string) => `'${p.replace(/'/g, `'\\''`)}'`

/** Runs Claude Code's own CLI for one account, or Codex's (account null), giving its exit code */
function cli(bin: string, home: string, account: string | null, args: string[]): Promise<number | null> {
  return new Promise((resolve) => {
    const env: NodeJS.ProcessEnv = { ...process.env, PATH: searchPath(home).join(delimiter) }
    // The default account is the one with no CLAUDE_CONFIG_DIR
    if (account === null || account === join(home, '.claude')) delete env.CLAUDE_CONFIG_DIR
    else env.CLAUDE_CONFIG_DIR = account
    const child = spawn(bin, args, { env, stdio: 'ignore' })
    const timer = setTimeout(() => child.kill('SIGKILL'), 30_000)
    child.on('error', () => {
      clearTimeout(timer)
      resolve(null)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve(code)
    })
  })
}

interface McpUse {
  /** Searches and reads in the last 7 days, and searches that found something */
  searches: number
  found: number
  reads: number
}

function mcpUse(log: string, now: number): McpUse {
  const out = { searches: 0, found: 0, reads: 0 }
  for (const line of log.split('\n')) {
    try {
      const e = JSON.parse(line) as { at?: number; tool?: string; results?: number }
      if (typeof e.at !== 'number' || now - e.at > 7 * 86_400_000) continue
      if (e.tool === 'search') {
        out.searches++
        if ((e.results ?? 0) > 0) out.found++
      } else if (e.tool === 'read') out.reads++
    } catch {
      // A torn last line
    }
  }
  return out
}

export function registerSessionsMcp(ctx: {
  handle: Handle
  from: (e: IpcMainInvokeEvent) => void
  dir: string
  home: string
  claudeHere: () => Promise<string[]>
  confirm: (message: string, detail: string, ok: string) => Promise<boolean>
  changed: () => void
  readOr: (path: string) => Promise<string | null>
  writeAtomic: (path: string, text: string) => Promise<void>
}) {
  const { handle, from, dir, home, claudeHere, confirm, changed, readOr, writeAtomic } = ctx
  const record = join(dir, 'mcp.json')
  const wrapper = join(dir, 'hatch-sessions-mcp.sh')
  const bundle = join(__dirname, 'mcp.cjs').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')
  /** Where Hatch added it: Claude Code accounts, and whether Codex and Antigravity */
  const added = async (): Promise<{ accounts: string[]; codex: boolean; agy: boolean }> => {
    try {
      const v = JSON.parse((await readOr(record)) ?? '{}') as { accounts?: unknown; codex?: unknown; agy?: unknown }
      return { accounts: Array.isArray(v.accounts) ? v.accounts.filter((a): a is string => typeof a === 'string') : [], codex: v.codex === true, agy: v.agy === true }
    } catch {
      return { accounts: [], codex: false, agy: false }
    }
  }
  /** Codex's CLI, when Codex is set up on this computer */
  const codexBin = async () => ((await lstat(process.env.CODEX_HOME || join(home, '.codex')).catch(() => null))?.isDirectory() ? findBin(home, 'codex') : null)
  /** The Antigravity CLI (`agy`), when it has run on this computer */
  const agyBin = async () => ((await lstat(join(home, '.gemini', 'antigravity-cli')).catch(() => null))?.isDirectory() ? findBin(home, 'agy') : null)
  /**
   * The script Claude Code runs: Hatch's Node and the bundle, wherever Hatch
   * is now, rewritten each time Hatch starts. If Hatch is gone it ends at
   * once, and Claude Code shows the server as failed. A Linux AppImage
   * mounts somewhere new each launch, so there it works while Hatch is open.
   */
  const writeWrapper = async () => {
    const tmp = `${wrapper}.${process.pid}.tmp`
    await writeFile(
      tmp,
      `#!/bin/sh
# Written by Hatch. Lets your agents search your past agent sessions in the repo they work in, read-only.
if [ -x ${quote(process.execPath)} ] && [ -f ${quote(bundle)} ]; then
  ELECTRON_RUN_AS_NODE=1 exec ${quote(process.execPath)} ${quote(bundle)} --sessions ${quote(dir)}
fi
exit 0
`,
      { mode: 0o755 },
    )
    await rename(tmp, wrapper)
  }
  void added().then((on) => (on.accounts.length || on.codex || on.agy ? writeWrapper() : undefined)).catch(() => {})

  handle('sessions:mcp', async () => {
    if (process.platform === 'win32') return { state: 'unsupported' as const, missing: false, searches: 0, found: 0, reads: 0 }
    // Without Claude Code's CLI its accounts can't be changed, so they aren't counted as missing
    const accounts = (await findClaude(home)) ? await claudeHere() : []
    const codex = !!(await codexBin())
    const agy = !!(await agyBin())
    const on = await added()
    const any = on.accounts.length > 0 || on.codex || on.agy
    const state = !accounts.length && !codex && !agy ? ('none' as const) : any ? ('on' as const) : ('off' as const)
    return { state, missing: any && (accounts.some((a) => !on.accounts.includes(a)) || (codex && !on.codex) || (agy && !on.agy)), ...mcpUse((await readOr(join(dir, 'mcp.jsonl'))) ?? '', Date.now()) }
  })

  handle(
    'sessions:mcp:set',
    async (on: unknown) => {
      if (process.platform === 'win32') throw new Error('This needs a Unix shell, so it isn’t available on Windows yet.')
      if (typeof on !== 'boolean') throw new Error('Unknown setting')
      if (!existsSync(bundle)) throw new Error('This build of Hatch doesn’t include the sessions search.')
      const bin = await findClaude(home)
      const codex = await codexBin()
      const agy = await agyBin()
      if (!bin && !codex && !agy) throw new Error('Hatch can’t find Claude Code, Codex or Antigravity.')
      const accounts = bin ? await claudeHere() : []
      const had = await added()
      if (on === true) {
        const where = [...(accounts.length ? [accounts.length === 1 ? 'Claude Code' : `each of your ${accounts.length} Claude Code accounts`] : []), ...(codex ? ['Codex'] : []), ...(agy ? ['Antigravity'] : [])].join(', ').replace(/, ([^,]*)$/, ' and $1')
        const ok = await confirm(
          'Let your agents search your past sessions?',
          `Hatch adds a read-only tool to ${where}, with their own “mcp add” commands. In a repo, an agent can then search the sessions that ran there (Claude Code, Codex, Antigravity and Grok) and read what each did. Only folders you included in Hatch, the last 180 days, secrets left out. It runs on this computer and sends nothing anywhere, but what it finds goes into that agent’s conversation.`,
          'Turn on',
        )
        if (!ok) return false
        await mkdir(dir, { recursive: true })
        await writeWrapper()
        const done = new Set(had.accounts)
        for (const a of bin ? accounts : []) {
          if (done.has(a)) continue
          // Already there from an earlier Hatch: take it out first, so it points at this one
          await cli(bin!, home, a, ['mcp', 'remove', NAME, '--scope', 'user'])
          // The account is named, not left to whatever Claude Code passes on to the server. The name goes before -e, which takes several values
          if ((await cli(bin!, home, a, ['mcp', 'add', '--scope', 'user', NAME, '-e', `HATCH_ACCOUNT=${a}`, '--', 'sh', wrapper])) === 0) done.add(a)
        }
        let inCodex = had.codex
        if (codex && !inCodex) {
          await cli(codex, home, null, ['mcp', 'remove', NAME])
          // Codex has one account: it sees the default Claude Code account's sessions, with its own and Grok's
          inCodex = (await cli(codex, home, null, ['mcp', 'add', NAME, '--env', `HATCH_ACCOUNT=${join(home, '.claude')}`, '--', 'sh', wrapper])) === 0
        }
        let inAgy = had.agy
        if (agy && !inAgy) {
          await cli(agy, home, null, ['mcp', 'remove', NAME])
          // agy takes its flags before the server's name. Like Codex, it sees the default Claude Code account's sessions
          inAgy = (await cli(agy, home, null, ['mcp', 'add', '--env', `HATCH_ACCOUNT=${join(home, '.claude')}`, NAME, 'sh', wrapper])) === 0
        }
        await writeAtomic(record, JSON.stringify({ accounts: [...done], codex: inCodex, agy: inAgy }))
        changed()
        if (!done.size && !inCodex && !inAgy) throw new Error(`None of your agents added it. Check that \`${bin ? 'claude' : codex ? 'codex' : 'agy'} mcp add\` works in a terminal.`)
        return true
      }
      const left: string[] = []
      for (const a of had.accounts) if (!bin || ((await cli(bin, home, a, ['mcp', 'remove', NAME, '--scope', 'user'])) !== 0 && accounts.includes(a))) left.push(a)
      // Codex gone from this computer took the server with it
      const codexLeft = had.codex && !!codex && (await cli(codex, home, null, ['mcp', 'remove', NAME])) !== 0
      const agyLeft = had.agy && !!agy && (await cli(agy, home, null, ['mcp', 'remove', NAME])) !== 0
      await writeAtomic(record, JSON.stringify({ accounts: left, codex: codexLeft, agy: agyLeft }))
      changed()
      if (left.length) throw new Error('Claude Code couldn’t take it out of every account. Run `claude mcp remove hatch-sessions -s user` there.')
      if (codexLeft) throw new Error('Codex couldn’t take it out. Run `codex mcp remove hatch-sessions` in a terminal.')
      if (agyLeft) throw new Error('Antigravity couldn’t take it out. Run `agy mcp remove hatch-sessions` in a terminal.')
      return true
    },
    from,
  )
}
