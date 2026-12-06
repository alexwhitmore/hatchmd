/**
 * The runner's own config, `runner.json`, kept outside the vault. It says
 * which vault to run, where the runner keeps its state, and which keys exist
 * and which hosts each may go to. A routine only names a key, so nothing
 * that syncs with the vault can send a key somewhere new.
 *
 *   {
 *     "vault": "/srv/vault",
 *     "keys": { "github": { "env": "HATCH_KEY_GITHUB", "hosts": ["api.github.com"] } }
 *   }
 */
import { readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'

export interface KeySpec {
  /** Environment variable holding the key */
  env?: string
  /** Or a file holding it (a mounted Docker secret), read when used */
  file?: string
  /** Hosts the key may be sent to, exactly (no wildcards) */
  hosts: string[]
  /** Header it goes in, Authorization by default */
  header?: string
  /** Put before the key in the header, "Bearer " by default for Authorization, nothing otherwise */
  prefix?: string
}

export interface RunnerConfig {
  vault: string
  /** Where the runner keeps approvals, seen items and last runs. Beside runner.json by default. */
  data: string
  keys: Record<string, KeySpec>
}

const KEY_NAME = /^[a-z][a-z0-9_]{0,31}$/
const HOST = /^(?=.{1,253}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/

/** Reads and checks runner.json. Throws with every problem in plain words. */
export function readConfig(path: string): RunnerConfig {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'))
  } catch (e) {
    throw new Error(`Couldn't read ${path}: ${e instanceof Error ? e.message : String(e)}`, { cause: e })
  }
  return checkConfig(raw, dirname(resolve(path)))
}

export function checkConfig(raw: unknown, base: string): RunnerConfig {
  const problems: string[] = []
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  for (const k of Object.keys(o)) if (!['vault', 'data', 'keys'].includes(k)) problems.push(`"${k}" isn't a runner setting. It takes vault, data and keys.`)
  if (typeof o.vault !== 'string' || !o.vault.trim()) problems.push('Say which vault to run, like "vault": "/srv/vault".')
  if (o.data !== undefined && (typeof o.data !== 'string' || !o.data.trim())) problems.push('"data" is a folder path for the runner\'s own state.')
  const at = (p: string) => (isAbsolute(p) ? p : join(base, p))
  const vault = typeof o.vault === 'string' && o.vault.trim() ? at(o.vault) : null
  // Approvals and keys must never sync with the vault
  const inVault = (p: string) => {
    if (!vault) return false
    const r = relative(vault, p)
    return r === '' || (!r.startsWith('..') && !isAbsolute(r))
  }
  const keys: Record<string, KeySpec> = {}
  const rawKeys = o.keys ?? {}
  if (!rawKeys || typeof rawKeys !== 'object' || Array.isArray(rawKeys)) problems.push('"keys" is a map of key names to { env, hosts }.')
  else
    for (const [name, spec] of Object.entries(rawKeys as Record<string, unknown>)) {
      const s = spec && typeof spec === 'object' && !Array.isArray(spec) ? (spec as Record<string, unknown>) : {}
      for (const k of Object.keys(s))
        if (!['env', 'file', 'hosts', 'header', 'prefix'].includes(k)) problems.push(`Key "${name}" has "${k}", which isn't a key setting. It takes env, file, hosts, header and prefix.`)
      if (!KEY_NAME.test(name)) problems.push(`The key name "${name}" should be short lowercase letters, numbers and _, like github.`)
      const env = typeof s.env === 'string' && s.env.trim() ? s.env.trim() : null
      const file = typeof s.file === 'string' && s.file.trim() ? at(s.file.trim()) : null
      if ((s.env !== undefined && !env) || (s.file !== undefined && !file) || !!env === !!file) problems.push(`Key "${name}" needs exactly one of env (a variable name) or file (a path).`)
      if (file && inVault(file)) problems.push(`Key "${name}" is in a file inside the vault, which syncs. Keep it outside.`)
      const rawHosts = Array.isArray(s.hosts) ? s.hosts : []
      const hosts = rawHosts.filter((h): h is string => typeof h === 'string').map((h) => h.toLowerCase())
      if (!hosts.length || hosts.length !== rawHosts.length || hosts.some((h) => !HOST.test(h)))
        problems.push(`Key "${name}" needs "hosts", the exact host names it may go to, like ["api.github.com"].`)
      if (s.header !== undefined && (typeof s.header !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(s.header))) problems.push(`Key "${name}" has a header name that isn't one.`)
      if (s.prefix !== undefined && (typeof s.prefix !== 'string' || /[\r\n]/.test(s.prefix))) problems.push(`Key "${name}" has a prefix that isn't text on one line.`)
      keys[name] = {
        ...(env ? { env } : {}),
        ...(file ? { file } : {}),
        hosts,
        ...(typeof s.header === 'string' ? { header: s.header } : {}),
        ...(typeof s.prefix === 'string' ? { prefix: s.prefix } : {}),
      }
    }
  const data = at(typeof o.data === 'string' && o.data.trim() ? o.data.trim() : '.hatch-runner')
  if (inVault(data)) problems.push(`The runner's data folder (${data}) is inside the vault, which syncs. Put runner.json, or "data", outside it.`)
  if (problems.length) throw new Error(problems.join('\n'))
  return { vault: vault!, data, keys }
}
