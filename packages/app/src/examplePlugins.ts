import { loadSandbox, type HatchPlugin, type PluginHost, type PluginManifest } from '@hatch/plugin-api'

/**
 * Hatch's example plugins (examples/plugins: Chat, Tasks), offered in every
 * vault so trying one is a switch in Settings, Plugins rather than copying a
 * folder. They run sandboxed like any community plugin, start off, and ask
 * for their permissions when turned on. Only the manifests ship in the app's
 * first load; a plugin's code loads when it's turned on. A vault's own plugin
 * with the same id takes its place.
 */

const manifests = import.meta.glob<Record<string, unknown>>('../../../examples/plugins/*/manifest.json', { import: 'default', eager: true })
const code = import.meta.glob<string>('../../../examples/plugins/*/main.js', { query: '?raw', import: 'default' })

const folder = (p: string) => p.split('/').at(-2) ?? ''
const str = (v: unknown) => (typeof v === 'string' ? v : undefined)

function examples(): HatchPlugin[] {
  const out: HatchPlugin[] = []
  for (const [path, raw] of Object.entries(manifests)) {
    const id = folder(path)
    const load = code[path.replace(/manifest\.json$/, 'main.js')]
    // One that runs things on this computer needs its manifest in the vault, where the desktop checks it: copy that one in
    if (raw.id !== id || !load || (Array.isArray(raw.permissions) && raw.permissions.includes('local'))) continue
    const manifest: PluginManifest = {
      id,
      name: str(raw.name) ?? id,
      version: str(raw.version) ?? '0.0.0',
      description: `${str(raw.description) ?? ''} An example plugin from Hatch.`.trim(),
      author: str(raw.author),
      icon: str(raw.icon),
      permissions: (Array.isArray(raw.permissions) ? raw.permissions : []) as PluginManifest['permissions'],
      builtin: false,
    }
    let inner: HatchPlugin | null = null
    out.push({
      manifest,
      async activate(ctx) {
        const [{ createSandboxedPlugin }, code] = await Promise.all([loadSandbox(), load()])
        inner = createSandboxedPlugin({ ...manifest }, code)
        await inner.activate(ctx)
      },
      deactivate() {
        inner?.deactivate?.()
        inner = null
      },
    })
  }
  return out
}

/**
 * Offer the example plugins in the vault that's opening. Call after the host
 * is scoped to the vault and before the vault's own plugins are registered,
 * so one of those with the same id wins.
 *
 * @param host The plugin host
 * @param on Example plugins to turn on when nobody has chosen plugins in this vault yet
 */
export function offerExamplePlugins(host: PluginHost, on: string[] = []) {
  host.preset(on)
  for (const p of examples()) host.register(p)
}
