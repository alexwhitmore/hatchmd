import { app, BrowserWindow, dialog, safeStorage } from 'electron'
import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import type { NodeFileSystem } from '@hatch/vault/node'
import { approvalLines, buildArgs, checkKeyed, commandEnv, FETCH_HEADERS, findProgram, hashOf, keyScope, type Local, readLocal } from './localRules.ts'

/*
 * A vault plugin's `local` commands and keys (`ctx.local`, docs/plans/data-sources.md).
 * The window names a plugin, a command and values. Everything else comes from here:
 * the manifest is read from the vault on every call, the person approves the exact
 * command lines in main's own dialog, programs run without a shell, and keys never
 * leave this process.
 */

/** Output kept from each stream, and how long a run may take */
const OUTPUT = 1024 * 1024
const RUN_TIMEOUT = 20_000
const FETCH_TIMEOUT = 20_000
/** Runs at once and a minute, for one plugin (fetches count too) */
const AT_ONCE = 4
const PER_MINUTE = 120

type Handle = <A extends unknown[], R>(name: string, fn: (...a: A) => Promise<R> | R) => void
interface Vault {
  path: string
  fs: NodeFileSystem
}
interface Store {
  /** hash(vault, plugin) -> hash of what was approved */
  approved: Record<string, string>
  /** hash(vault, plugin, key) -> the key, sealed, and what it was given for */
  keys: Record<string, { sealed: string; scope: string }>
}

export function registerLocal(handle: Handle, current: () => Vault | null) {
  const file = () => join(app.getPath('userData'), 'plugin-local.json')
  const read = (): Store => {
    try {
      const s = JSON.parse(readFileSync(file(), 'utf8')) as Partial<Store>
      return { approved: s.approved ?? {}, keys: s.keys ?? {} }
    } catch {
      return { approved: {}, keys: {} }
    }
  }
  const write = (s: Store) => writeFileSync(file(), JSON.stringify(s, null, 2), { mode: 0o600 })
  /** Linux without a keychain: a sealed key could be read by anything, so keys stay in memory */
  const weak = () => process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text'
  const session = new Map<string, { value: string; scope: string }>()
  const busy = new Map<string, number>()
  const recent = new Map<string, number[]>()
  /** One approval dialog at a time, and declines remembered until the app restarts */
  let asking: Promise<boolean> | null = null

  /** The plugin's manifest, read from the vault now: the window's word is never taken for what it may run */
  async function plugin(raw: unknown) {
    const id = typeof raw === 'string' ? raw : ''
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) throw new Error("That isn't a plugin id")
    const v = current()
    if (!v) throw new Error('No vault is open')
    let m: Record<string, unknown>
    try {
      // Through the vault's file system, which refuses links that lead out of the vault
      m = JSON.parse(await v.fs.readText(`.hatch/plugins/${id}/manifest.json`)) as Record<string, unknown>
    } catch {
      throw new Error(`The plugin "${id}" has no manifest in this vault`)
    }
    if (m.id !== id) throw new Error(`The manifest in "${id}" names another plugin`)
    const perms = Array.isArray(m.permissions) ? m.permissions : []
    if (!perms.includes('local')) throw new Error(`The plugin "${id}" doesn't ask to run anything on this computer`)
    const local = readLocal(m.local)
    const root = await realpath(v.path).catch(() => v.path)
    const programs: Record<string, string> = {}
    for (const [name, c] of Object.entries(local.commands)) programs[name] = await findProgram(c.run[0]!, homedir(), root).catch(() => c.run[0]!)
    const lines = approvalLines(local, programs, perms.includes('network'))
    return { id, name: typeof m.name === 'string' ? m.name.slice(0, 60) : id, local, programs, lines, slot: hashOf(root, id), approval: hashOf(...lines), root }
  }
  type Plugin = Awaited<ReturnType<typeof plugin>>

  const approved = (p: Plugin) => read().approved[p.slot] === p.approval
  const mustBeApproved = (p: Plugin) => {
    if (!approved(p)) throw new Error(`Turn ${p.name} off and on in Settings, Plugins to allow what it runs on this computer`)
  }
  /** Take one run from the plugin's allowance, and give it back when done */
  async function limited<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const now = Date.now()
    const times = (recent.get(id) ?? []).filter((t) => now - t < 60_000)
    if (times.length >= PER_MINUTE) throw new Error('This plugin ran too much in the last minute. It can run again shortly')
    if ((busy.get(id) ?? 0) >= AT_ONCE) throw new Error('This plugin is already running four things. It can run again when one finishes')
    times.push(now)
    recent.set(id, times)
    busy.set(id, (busy.get(id) ?? 0) + 1)
    try {
      return await fn()
    } finally {
      busy.set(id, (busy.get(id) ?? 1) - 1)
    }
  }

  // Asked when the person turns the plugin on in Settings, never by a note or the plugin itself
  handle('local:approve', async (raw: unknown) => {
    const p = await plugin(raw)
    if (approved(p)) return true
    // One dialog at a time. A decline isn't remembered: the next turn-on in Settings asks again
    if (asking) return false
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const opts: Electron.MessageBoxOptions = {
      type: 'warning',
      buttons: ['Allow', "Don't allow"],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
      message: `Allow ${p.name} to run these on this computer?`,
      detail: `${p.lines.join('\n\n')}\n\nIt runs them as you, without a shell, from the vault "${p.root.split(/[\\/]/).at(-1)}". Hatch asks again if any of this changes.`,
    }
    asking = (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts)).then((r) => r.response === 0)
    try {
      const ok = await asking
      if (!ok) return false
      const s = read()
      s.approved[p.slot] = p.approval
      // A key given for other hosts, methods or paths than these is forgotten
      for (const [name, sec] of Object.entries(p.local.secrets)) {
        const k = hashOf(p.root, p.id, name)
        if (s.keys[k] && s.keys[k].scope !== keyScope(sec)) delete s.keys[k]
      }
      write(s)
      return true
    } finally {
      asking = null
    }
  })

  handle('local:run', async (rawId: unknown, rawName: unknown, rawArgs: unknown) => {
    const p = await plugin(rawId)
    mustBeApproved(p)
    const name = typeof rawName === 'string' ? rawName : ''
    const c = Object.hasOwn(p.local.commands, name) ? p.local.commands[name] : undefined
    if (!c) throw new Error(`${p.name} has no command named "${name.slice(0, 40)}"`)
    const args = buildArgs(c, rawArgs && typeof rawArgs === 'object' ? (rawArgs as Record<string, unknown>) : {})
    const program = await findProgram(c.run[0]!, homedir(), p.root)
    // The program found must be the one approved
    if (program !== p.programs[name]) throw new Error(`Turn ${p.name} off and on in Settings, Plugins: "${c.run[0]}" is now a different program`)
    return limited(p.id, () => run(program, args))
  })

  handle('local:fetch', async (rawId: unknown, rawUrl: unknown, rawOpts: unknown) => {
    const p = await plugin(rawId)
    mustBeApproved(p)
    const o = (rawOpts && typeof rawOpts === 'object' ? rawOpts : {}) as Record<string, unknown>
    const name = typeof o.secret === 'string' ? o.secret : ''
    const sec = Object.hasOwn(p.local.secrets, name) ? p.local.secrets[name] : undefined
    if (!sec) throw new Error(`${p.name} has no key named "${name.slice(0, 40)}"`)
    const method = typeof o.method === 'string' ? o.method.toUpperCase() : 'GET'
    const url = checkKeyed(sec, typeof rawUrl === 'string' ? rawUrl : '', method)
    const token = await keyOf(p, name, sec)
    if (!token) throw new Error(`Add the ${sec.label} in Settings, Plugins, ${p.name}`)
    const headers: Record<string, string> = { 'user-agent': 'Hatch', accept: 'application/json' }
    if (o.headers && typeof o.headers === 'object')
      for (const [k, v] of Object.entries(o.headers as Record<string, unknown>)) if (FETCH_HEADERS.has(k.toLowerCase()) && typeof v === 'string' && v.length <= 200) headers[k.toLowerCase()] = v
    headers.authorization = `Bearer ${token}`
    const body = typeof o.body === 'string' && method !== 'GET' && method !== 'HEAD' ? o.body.slice(0, 64 * 1024) : undefined
    return limited(p.id, async () => {
      // No redirects: a key goes to the address checked, nowhere else. Node's fetch keeps no cookies
      const res = await fetch(url, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(FETCH_TIMEOUT) })
      return { status: res.status, type: (res.headers.get('content-type') ?? '').slice(0, 100), text: await capped(res) }
    })
  })

  async function keyOf(p: Plugin, name: string, sec: Local['secrets'][string]): Promise<string | null> {
    const k = hashOf(p.root, p.id, name)
    if (weak()) {
      const s = session.get(k)
      return s && s.scope === keyScope(sec) ? s.value : null
    }
    const stored = read().keys[k]
    if (!stored || stored.scope !== keyScope(sec) || !(await safeStorage.isAsyncEncryptionAvailable())) return null
    try {
      return (await safeStorage.decryptStringAsync(Buffer.from(stored.sealed, 'base64'))).result
    } catch {
      return null
    }
  }

  // What Settings shows for a plugin: whether it's allowed, and each key with where it goes and whether it's there. Never the key
  handle('local:status', async (rawId: unknown) => {
    const p = await plugin(rawId)
    const keys = await Promise.all(
      Object.entries(p.local.secrets).map(async ([name, s]) => ({ name, label: s.label, hosts: s.hosts, methods: s.methods, paths: s.paths, set: !!(await keyOf(p, name, s)) })),
    )
    return { approved: approved(p), lines: p.lines, keys, where: weak() ? 'session' : 'keychain' }
  })
  handle('local:secret:has', async (rawId: unknown, rawName: unknown) => {
    const p = await plugin(rawId)
    const name = typeof rawName === 'string' ? rawName : ''
    const sec = Object.hasOwn(p.local.secrets, name) ? p.local.secrets[name] : undefined
    return !!sec && !!(await keyOf(p, name, sec))
  })
  // The key comes from Settings in the app's own window (trusted for the moment it's typed), and is never sent back
  handle('local:secret:set', async (rawId: unknown, rawName: unknown, value: unknown) => {
    const p = await plugin(rawId)
    mustBeApproved(p)
    const name = typeof rawName === 'string' ? rawName : ''
    const sec = Object.hasOwn(p.local.secrets, name) ? p.local.secrets[name] : undefined
    if (!sec || typeof value !== 'string' || !value.trim() || value.length > 4000 || !/^[\x21-\x7e]+$/.test(value.trim())) throw new Error('That key cannot be saved')
    const k = hashOf(p.root, p.id, name)
    if (weak()) return void session.set(k, { value: value.trim(), scope: keyScope(sec) })
    if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error('This computer has no keychain Hatch can use, so the key was not saved')
    const s = read()
    s.keys[k] = { sealed: (await safeStorage.encryptStringAsync(value.trim())).toString('base64'), scope: keyScope(sec) }
    write(s)
  })
  handle('local:secret:remove', async (rawId: unknown, rawName: unknown) => {
    const p = await plugin(rawId)
    const name = typeof rawName === 'string' ? rawName : ''
    if (!Object.hasOwn(p.local.secrets, name)) throw new Error('That plugin has no such key')
    const k = hashOf(p.root, p.id, name)
    session.delete(k)
    const s = read()
    delete s.keys[k]
    write(s)
  })
}

/** Run a program with its arguments, no shell, in an empty folder, stopped after 20 seconds */
async function run(program: string, args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const cwd = await mkdtemp(join(tmpdir(), 'hatch-local-'))
  const path = [dirname(program), ...(process.env.PATH ?? '').split(delimiter), '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean).join(delimiter)
  try {
    return await new Promise((resolve, reject) => {
      // Its own process group (not on Windows), so stopping it stops what it started too
      const group = process.platform !== 'win32'
      const child = spawn(program, args, { cwd, env: commandEnv(process.env, path), stdio: ['ignore', 'pipe', 'pipe'], shell: false, windowsHide: true, detached: group })
      // Bytes kept as they come and decoded once, so a character split between two chunks stays whole
      const parts = { stdout: [] as Buffer[], stderr: [] as Buffer[] }
      const size = { stdout: 0, stderr: 0 }
      let over = false
      const take = (which: 'stdout' | 'stderr') => (b: Buffer) => {
        if (size[which] + b.length > OUTPUT) {
          over = true
          stop()
        } else {
          size[which] += b.length
          parts[which].push(b)
        }
      }
      child.stdout.on('data', take('stdout'))
      child.stderr.on('data', take('stderr'))
      let killer: ReturnType<typeof setTimeout> | undefined
      const signal = (sig: NodeJS.Signals) => {
        try {
          if (group && child.pid) process.kill(-child.pid, sig)
          else child.kill(sig)
        } catch {}
      }
      const stop = () => {
        signal('SIGTERM')
        // Some programs (an ssh waiting on a host) don't stop when asked
        killer ??= setTimeout(() => signal('SIGKILL'), 2000)
      }
      let done = false
      const finish = (code: number | null) => {
        if (done) return
        done = true
        clearTimeout(timer)
        clearTimeout(killer)
        clearTimeout(grace)
        child.stdout.destroy()
        child.stderr.destroy()
        const out = { stdout: Buffer.concat(parts.stdout).toString('utf8'), stderr: Buffer.concat(parts.stderr).toString('utf8') }
        if (over) out.stderr += '\n(Hatch stopped it: more than 1 MB of output)'
        resolve({ code, ...out })
      }
      let grace: ReturnType<typeof setTimeout> | undefined
      const timer = setTimeout(stop, RUN_TIMEOUT)
      child.on('error', (e) => {
        clearTimeout(timer)
        reject(new Error(`"${program}" could not start: ${e.message}`))
      })
      child.on('close', finish)
      // Something it started may hold its output open after it exits: wait a moment, then stop waiting
      child.on('exit', (code) => {
        grace = setTimeout(() => {
          signal('SIGKILL')
          finish(code)
        }, 1000)
      })
    })
  } finally {
    void rm(cwd, { recursive: true, force: true })
  }
}

/** A response's text, 1 MB at most */
async function capped(res: Response): Promise<string> {
  if (!res.body) return ''
  const reader = res.body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (let r = await reader.read(); !r.done; r = await reader.read()) {
    size += r.value.byteLength
    if (size > OUTPUT) {
      void reader.cancel()
      throw new Error('The answer is bigger than 1 MB')
    }
    parts.push(r.value)
  }
  return Buffer.concat(parts).toString('utf8')
}
