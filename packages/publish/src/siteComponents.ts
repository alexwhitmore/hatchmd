import { type BlockDef, componentFile, customBlocks, customVersion, readComponents, setCustomBlocks, withPluginComponents } from '@hatch/blocks'
import { resolveLang } from '@hatch/highlight'
import type { Vault } from '@hatch/vault'

/** Builds running now, the components installed before them, and the version the last one installed */
let building = 0
let saved: readonly BlockDef[] = []
let ours = -1
/** What the installed components are made from, for build caches: pages drawn with other components differ */
let made = ''
/** Null when something else installed components since (the app, mid-build): pages drawn now aren't worth keeping */
export const componentsKey = (): string | null => (customVersion === ours ? made : null)

/**
 * Runs a build with this vault's own components (and those plugins bring) installed,
 * whatever else is loaded, then puts back what was there. Builds can overlap (the Site
 * panel and the Look preview), so the last one to finish restores, and never over
 * components the app installed while they ran
 */
export async function withSiteComponents<T>(vault: Vault, fromPlugins: readonly { name: string; source: string }[] | undefined, run: () => Promise<T>): Promise<T> {
  const paths = vault
    .entries()
    .map((e) => e.path)
    .filter((p) => componentFile(p) !== null)
  const files = await Promise.all(paths.map(async (path) => ({ path, text: await vault.fs.readText(path).catch(() => null) })))
  const reserved = (n: string) => resolveLang(n) !== null
  if (building++ === 0 || customVersion !== ours) saved = customBlocks()
  setCustomBlocks(withPluginComponents(readComponents(files, { reserved }), fromPlugins, { reserved }))
  ours = customVersion
  made = JSON.stringify([files, fromPlugins ?? []])
  try {
    return await run()
  } finally {
    if (--building === 0 && customVersion === ours) setCustomBlocks([...saved])
  }
}
