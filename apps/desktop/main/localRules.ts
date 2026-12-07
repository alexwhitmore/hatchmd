import { createHash } from 'node:crypto'
import { access, constants, realpath, stat } from 'node:fs/promises'
import { delimiter, isAbsolute, join, sep } from 'node:path'

/*
 * The checks behind a plugin's `local` commands and keys (`ctx.local`), kept free of
 * Electron so they can be tested. local.ts runs them. Plan and review:
 * docs/plans/data-sources.md.
 *
 * The window is never trusted with what to run: main reads the plugin's manifest from
 * the vault itself, and the window only names a command and passes values.
 */

/** A command as a manifest writes it */
export interface Command {
  run: string[]
  args: Record<string, ArgType>
  description: string
}
/** A key as a manifest writes it */
export interface Secret {
  label: string
  hosts: string[]
  methods: string[]
  paths: string[]
}
export interface Local {
  commands: Record<string, Command>
  secrets: Record<string, Secret>
}
type ArgType = 'host' | 'number' | 'word'

const LIMITS = { commands: 8, secrets: 4, parts: 24, part: 200, hosts: 4, paths: 8, dialog: 3000 }
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/
const ARG_TYPES: readonly ArgType[] = ['host', 'number', 'word']
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']
/** Printable characters only, so the approval dialog shows exactly what runs */
const PRINTABLE = /^[\x20-\x7e]*$/
/**
 * Programs that run whatever they're given. One of these would make the approved line
 * mean nothing, so a manifest can't name them
 */
const INTERPRETERS = new Set(
  [
    'sh',
    'bash',
    'zsh',
    'fish',
    'dash',
    'ksh',
    'csh',
    'tcsh',
    'env',
    'xargs',
    'sudo',
    'doas',
    'su',
    'node',
    'deno',
    'bun',
    'python',
    'python2',
    'python3',
    'ruby',
    'perl',
    'php',
    'lua',
    'osascript',
    'powershell',
    'pwsh',
    'cmd',
    'wscript',
    'cscript',
    'open',
    'eval',
    'nodejs',
    'ash',
    'busybox',
    'awk',
    'gawk',
    'mawk',
    'nawk',
    'sed',
    'tclsh',
    'expect',
    'nohup',
    'nice',
    'timeout',
    'time',
    'watch',
    'script',
    'pkexec',
    'runas',
    'start',
    'exec',
    'make',
    'npx',
    'pnpx',
    'npm',
    'pnpm',
    'yarn',
  ].map((x) => x.toLowerCase()),
)

/** What each argument type allows: never a leading dash, never a space or shell character */
const ARG_CHECK: Record<ArgType, RegExp> = {
  host: /^(?:[A-Za-z0-9_][A-Za-z0-9._-]{0,63}@)?[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/,
  number: /^\d{1,12}$/,
  word: /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/,
}

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '')

/** A plain host name, written out: no wildcard, port, user or address */
const plainHost = (h: string) => h.length <= 253 && /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(h) && !/^[\d.]+$/.test(h)

/** Read a manifest's `local` field. Throws with what's wrong, so a bad one runs nothing */
export function readLocal(raw: unknown): Local {
  if (!isMap(raw)) throw new Error('The plugin\'s manifest has no "local" field')
  const out: Local = { commands: {}, secrets: {} }
  const commands = raw.commands === undefined ? {} : raw.commands
  const secrets = raw.secrets === undefined ? {} : raw.secrets
  if (!isMap(commands) || !isMap(secrets)) throw new Error('"local" has "commands" and "secrets", each a list by name')
  if (Object.keys(commands).length > LIMITS.commands) throw new Error(`A plugin can list ${LIMITS.commands} commands at most`)
  if (Object.keys(secrets).length > LIMITS.secrets) throw new Error(`A plugin can list ${LIMITS.secrets} keys at most`)
  for (const [name, c] of Object.entries(commands)) {
    if (!NAME.test(name)) throw new Error(`The command name "${name}" should be lowercase letters, numbers and dashes`)
    if (!isMap(c) || !Array.isArray(c.run) || !c.run.length || c.run.length > LIMITS.parts) throw new Error(`"${name}" needs "run": the program and its arguments, up to ${LIMITS.parts}`)
    const run = c.run.map((p) => (typeof p === 'string' ? p : ''))
    if (run.some((p) => !p || p.length > LIMITS.part || !PRINTABLE.test(p))) throw new Error(`"${name}": every part of "run" is printable text of ${LIMITS.part} characters at most`)
    const args: Record<string, ArgType> = {}
    if (c.args !== undefined) {
      if (!isMap(c.args)) throw new Error(`"${name}": "args" gives each {placeholder} a type`)
      for (const [a, t] of Object.entries(c.args)) {
        if (!/^[a-z][a-z0-9]{0,31}$/.test(a) || !ARG_TYPES.includes(t as ArgType)) throw new Error(`"${name}": the argument "${a}" needs a type: ${ARG_TYPES.join(', ')}`)
        args[a] = t as ArgType
      }
    }
    // A placeholder is a whole part, never part of one, and never the program
    if (/\{/.test(run[0]!)) throw new Error(`"${name}": the program can't be a placeholder`)
    for (const p of run.slice(1)) {
      const m = /^\{([a-z][a-z0-9]{0,31})\}$/.exec(p)
      if (m && !args[m[1]!]) throw new Error(`"${name}": {${m[1]}} has no type in "args"`)
      if (!m && /[{}]/.test(p)) throw new Error(`"${name}": a placeholder fills a whole argument, like "{host}", never part of one`)
    }
    if (isInterpreter(run[0]!)) throw new Error(`"${name}" runs ${run[0]!.split(/[\\/]/).at(-1)}, which runs whatever it's given. Name the program that does the work`)
    if (!isAbsolute(run[0]!) && /[\\/]/.test(run[0]!)) throw new Error(`"${name}": the program is a name found on PATH, like "tailscale", or a full path`)
    const description = str(c.description, 200)
    if (!PRINTABLE.test(description)) throw new Error(`"${name}": the description is one line of printable text`)
    out.commands[name] = { run, args, description }
  }
  for (const [name, s] of Object.entries(secrets)) {
    if (!NAME.test(name)) throw new Error(`The key name "${name}" should be lowercase letters, numbers and dashes`)
    if (!isMap(s) || !Array.isArray(s.hosts) || !s.hosts.length || s.hosts.length > LIMITS.hosts) throw new Error(`"${name}" needs "hosts": where it's sent, up to ${LIMITS.hosts}`)
    const hosts = s.hosts.map((h) => (typeof h === 'string' ? h.toLowerCase() : ''))
    if (hosts.some((h) => !plainHost(h))) throw new Error(`"${name}": hosts are written out, like api.github.com (no wildcards, ports or addresses)`)
    const methods = Array.isArray(s.methods) ? s.methods.map((m) => (typeof m === 'string' ? m.toUpperCase() : '')) : ['GET']
    if (!methods.length || methods.some((m) => !METHODS.includes(m))) throw new Error(`"${name}": methods are some of ${METHODS.join(', ')}`)
    const paths = Array.isArray(s.paths) ? s.paths.map((p) => (typeof p === 'string' ? p : '')) : []
    if (paths.length > LIMITS.paths || paths.some((p) => !/^\/[A-Za-z0-9._~/-]{0,100}$/.test(p) || p.split('/').some((x) => x === '..' || x === '.')))
      throw new Error(`"${name}": paths start with /, like /repos/`)
    const label = str(s.label, 120)
    if (!label || !PRINTABLE.test(label)) throw new Error(`"${name}" needs a "label" saying what it is`)
    out.secrets[name] = { label, hosts, methods, paths }
  }
  // The whole approval has to fit on screen, so nothing can hide below the edge
  const shown = approvalLines(out, {}, true).join('\n\n')
  if (shown.length > LIMITS.dialog) throw new Error(`What this plugin runs is too long to show in one approval (${shown.length} characters, ${LIMITS.dialog} at most)`)
  return out
}

/** A program's bare name, lowercase, with no folder, `.exe` or version (`perl5.36` is `perl`) */
const programName = (p: string) =>
  p
    .split(/[\\/]/)
    .at(-1)!
    .toLowerCase()
    .replace(/\.exe$/, '')
    .replace(/[\d.-]+$/, '')

/** Whether a program runs whatever it's given. A courtesy check: the approval dialog is the real control */
const isInterpreter = (name: string) => INTERPRETERS.has(programName(name))

/** The arguments for one run: placeholders filled from checked values. Throws when a value doesn't fit its type */
export function buildArgs(c: Command, values: Record<string, unknown>): string[] {
  return c.run.slice(1).map((p) => {
    const m = /^\{([a-z][a-z0-9]{0,31})\}$/.exec(p)
    if (!m) return p
    const type = c.args[m[1]!]!
    const v = values[m[1]!]
    const s = typeof v === 'string' || typeof v === 'number' ? String(v) : ''
    if (!ARG_CHECK[type].test(s)) throw new Error(`"${s.slice(0, 60)}" isn't a ${type} Hatch will pass on`)
    return s
  })
}

/** Where a program is: the full path written, or its name on PATH and the usual install folders. Never inside the vault */
export async function findProgram(program: string, home: string, vaultRoot: string): Promise<string> {
  const dirs = [
    ...(process.env.PATH ?? '').split(delimiter).filter(Boolean),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    join(home, '.local', 'bin'),
    // The Mac App Store and standalone Tailscale keep its CLI inside the app
    '/Applications/Tailscale.app/Contents/MacOS',
  ]
  const names = process.platform === 'win32' ? [`${program}.exe`, program] : [program]
  const candidates = isAbsolute(program) ? [program] : dirs.flatMap((d) => names.map((n) => join(d, n)))
  const vault = await realpath(vaultRoot).catch(() => vaultRoot)
  for (const c of candidates) {
    try {
      await access(c, constants.X_OK)
      const real = await realpath(c)
      if (!(await stat(real)).isFile()) continue
      // A link named "status" that leads to sh is still sh
      if (isInterpreter(real)) throw new Error(`"${program}" is ${real}, which runs whatever it's given`)
      // A program in the vault could be changed by sync or another person after it was approved
      if (real === vault || real.startsWith(vault + sep)) continue
      // A batch file on Windows needs a shell, which would read the arguments again
      if (/\.(cmd|bat)$/i.test(real)) continue
      return real
    } catch (e) {
      if (e instanceof Error && e.message.includes('runs whatever')) throw e
    }
  }
  throw new Error(`"${program}" isn't installed, or isn't on PATH`)
}

/** The case for a key: an https address on one of its hosts, with a method and path it lists */
export function checkKeyed(s: Secret, url: string, method: string): URL {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    throw new Error("That isn't a web address")
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) throw new Error('Keys go over https only, with no user, password or port in the address')
  if (!s.hosts.includes(u.hostname.toLowerCase())) throw new Error(`This key is only sent to ${s.hosts.join(', ')}`)
  if (!s.methods.includes(method)) throw new Error(`This key is only sent with ${s.methods.join(', ')}`)
  // Compare with the path as written, so "a/../b" can't climb out of an allowed path
  const written = url.replace(/^https:\/\/[^/?#]+/i, '').split(/[?#]/)[0] || '/'
  if (written.split('/').some((x) => x === '..' || x === '.' || /^%2e/i.test(x)) || /%(2f|5c)|\\/i.test(written)) throw new Error('That address climbs out of its path')
  // On a whole part of the path: "/repos/acme/site" allows /repos/acme/site/runs, not /repos/acme/site-private
  const under = (p: string) => u.pathname === p || u.pathname.startsWith(p.endsWith('/') ? p : `${p}/`)
  if (s.paths.length && !s.paths.some(under)) throw new Error(`This key is only sent to paths under ${s.paths.join(', ')}`)
  return u
}

/** Headers a plugin may set on a keyed request. Never Authorization, Cookie or Host */
export const FETCH_HEADERS = new Set(['accept', 'content-type', 'x-github-api-version', 'if-none-match'])

/** What a key is bound to: change any of it and the key is forgotten */
export const keyScope = (s: Secret) => JSON.stringify([s.hosts.toSorted(), s.methods.toSorted(), s.paths.toSorted()])

/** What the person approves: every command line with the program found, every key and where it goes. Hashed, any change asks again */
export function approvalLines(local: Local, programs: Record<string, string>, network: boolean): string[] {
  const lines: string[] = []
  for (const [name, c] of Object.entries(local.commands)) {
    const args = c.run.slice(1).map((p) => {
      const m = /^\{([a-z0-9]+)\}$/.exec(p)
      return m ? `<${m[1]}: ${c.args[m[1]!]}>` : /[\s"']/.test(p) ? JSON.stringify(p) : p
    })
    lines.push(`${name}: ${[programs[name] ?? c.run[0], ...args].join(' ')}${c.description ? `\n    ${c.description}` : ''}`)
  }
  for (const [name, s] of Object.entries(local.secrets))
    lines.push(`Key "${name}" (${s.label}): sent to ${s.hosts.join(', ')} with ${s.methods.join(', ')}${s.paths.length ? `, paths under ${s.paths.join(', ')}` : ''}`)
  if (network) lines.push('This plugin can also reach the internet, so what these commands print could be sent anywhere.')
  return lines
}

export const hashOf = (...parts: string[]) => createHash('sha256').update(parts.join('\0')).digest('hex')

/** The few environment variables a command gets: enough for the person's own tools (ssh's agent), nothing else the app holds */
export function commandEnv(env: NodeJS.ProcessEnv, path: string): NodeJS.ProcessEnv {
  const keep = ['HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR', 'TEMP', 'TMP', 'SSH_AUTH_SOCK', 'SystemRoot', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA']
  const out: NodeJS.ProcessEnv = { PATH: path }
  for (const k of keep) if (env[k] !== undefined) out[k] = env[k]
  return out
}
