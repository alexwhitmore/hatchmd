import type { Vault } from '@hatch/vault'
import type { HatchPlugin, PluginLocal, PluginManifest } from './types.ts'

/** One plugin found in the vault. */
export interface LoadedPlugin {
  /** The runnable plugin, or null if its manifest was invalid */
  plugin: HatchPlugin | null
  /** The manifest that was read */
  manifest: PluginManifest
  /** What went wrong, or null */
  error: string | null
}

const VALID_PERMS = new Set(['vault:read', 'vault:write', 'editor', 'ui', 'network', 'site', 'live', 'agent', 'data', 'local'])

/**
 * The plugin API this app speaks. A manifest's `api` says which one a plugin was written for:
 * a plugin for a newer API doesn't load, rather than run half working. Raise it when a change
 * would break plugins written for the old one, and say what changed in docs/plugins.md.
 */
export const PLUGIN_API = 1

/**
 * Community plugins live in `.hatch/plugins/<id>/` with a manifest.json and a
 * main.js ES module whose default export is a plugin. Only the manifest is
 * read when the vault opens. The code loads the first time the user turns the
 * plugin on, after seeing the permissions it asks for.
 *
 * The code runs in sandboxed iframes (see sandbox.ts): permissions decide
 * which requests the app carries out for it.
 *
 * @param vault The vault to look in
 * @param listing A file listing to use instead of asking the vault, if you already have one
 */
export async function loadVaultPlugins(vault: Vault, listing?: { path: string }[]): Promise<LoadedPlugin[]> {
  const out: LoadedPlugin[] = []
  const entries = listing ?? (await vault.fs.list().catch(() => []))
  const manifests = entries.filter((e) => /^\.hatch\/plugins\/[^/]+\/manifest\.json$/.test(e.path))
  // The sandbox loads only for a vault that has plugins, while their files are read
  const sandbox = manifests.length ? import('./sandbox.ts') : null
  sandbox?.catch(() => {})
  for (const m of manifests) {
    const dir = m.path.slice(0, -'manifest.json'.length)
    let manifest: PluginManifest
    try {
      const raw = JSON.parse(await vault.fs.readText(m.path)) as Record<string, unknown>
      const text = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
      const api = raw.api === undefined ? 1 : Number(raw.api)
      const asked = Array.isArray(raw.permissions) ? (raw.permissions as unknown[]) : []
      const unknown = asked.filter((p) => typeof p !== 'string' || !VALID_PERMS.has(p))
      manifest = {
        id: text(raw.id),
        name: text(raw.name) || text(raw.id),
        version: text(raw.version) || '0.0.0',
        description: text(raw.description) || undefined,
        author: text(raw.author) || undefined,
        icon: typeof raw.icon === 'string' && raw.icon.length <= 32 ? raw.icon : undefined,
        permissions: asked.filter((p): p is PluginManifest['permissions'][number] => typeof p === 'string' && VALID_PERMS.has(p)),
        api,
        builtin: false,
      }
      // What it may run on this computer: kept as written, for the person to see and for the desktop to check against the file
      if (manifest.permissions.includes('local') && raw.local && typeof raw.local === 'object' && !Array.isArray(raw.local)) manifest.local = JSON.parse(JSON.stringify(raw.local)) as PluginLocal
      if (!Number.isInteger(api) || api < 1) throw new Error('"api" must be a whole number, such as 1')
      // Written for a newer Hatch: what it needs may be missing here, so it doesn't load at all
      if (api > PLUGIN_API) {
        out.push({ plugin: null, manifest, error: `This plugin needs a newer version of Hatch (plugin API ${api}, this one speaks ${PLUGIN_API})` })
        continue
      }
      if (unknown.length) {
        out.push({ plugin: null, manifest, error: `This plugin asks for permissions this version of Hatch doesn't have: ${unknown.map((p) => String(p)).join(', ')}. It may need a newer version.` })
        continue
      }
      if (!/^[a-z0-9][a-z0-9-]*$/.test(manifest.id)) throw new Error('Plugin id must be lowercase letters, numbers and dashes')
      if (`.hatch/plugins/${manifest.id}/` !== dir) throw new Error(`The plugin's folder must be named "${manifest.id}"`)
    } catch (e) {
      out.push({ plugin: null, manifest: { id: dir, name: dir, version: '?', permissions: [] }, error: `Bad manifest: ${String(e)}` })
      continue
    }
    // main.js is read (never run) so consent can be tied to this exact code.
    // It is imported only when the user turns the plugin on.
    let code: string
    try {
      code = await vault.fs.readText(dir + 'main.js')
    } catch {
      out.push({ plugin: null, manifest, error: 'main.js is missing' })
      continue
    }
    manifest.fingerprint = await fingerprint(code, manifest)
    // The code runs in a sandboxed frame, never in the app itself
    let make: Awaited<NonNullable<typeof sandbox>>['createSandboxedPlugin']
    try {
      make = (await sandbox!).createSandboxedPlugin
    } catch {
      out.push({ plugin: null, manifest, error: "Plugins couldn't load without a connection. Reopen the vault once you're online." })
      continue
    }
    out.push({ manifest, error: null, plugin: make({ ...manifest }, code) })
  }
  return out
}

async function fingerprint(code: string, m: PluginManifest): Promise<string> {
  // The commands and keys it lists are part of what the person agreed to: a change asks again
  const data = new TextEncoder().encode(JSON.stringify([m.id, m.name, m.version, [...m.permissions].sort(), ...(m.local ? [m.local] : [])]) + '\n' + code)
  const buf = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
